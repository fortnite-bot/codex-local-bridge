import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { chromium, webkit } from 'playwright';
import { StorageCipher } from '../src/protected-storage.mjs';
import {
  DeviceAttribution,
  canonicalDevicePayload,
  verifyDeviceAudit
} from '../src/device-attribution.mjs';
import { Journal } from '../src/journal.mjs';

// Account-free client/core integration. Only a temporary loopback fixture and
// isolated browser profiles are used; no Codex engine or real runtime is read.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-device-browser-'));
const cipher = new StorageCipher(crypto.randomBytes(32));
const { privateKey: operatorKey, publicKey: operatorPublicKey } =
  crypto.generateKeyPairSync('ed25519');
const journal = new Journal(path.join(directory, 'receipts.jsonl'), { cipher, autoCompact: false });
const modules = new Map(
  await Promise.all(
    ['device-identity.js', 'device-fingerprint.js', 'devices.js'].map(async (name) => [
      '/' + name,
      await fs.readFile(path.join(root, 'public', name))
    ])
  )
);
const session = 'synthetic-server-authenticated-shared-account-session';
let attribution,
  origin,
  browser,
  persistentContext,
  effects = 0,
  revokeRequests = 0;
const fixtureHTML = `<!doctype html><title>Synthetic device integration</title>
<button id="devices">Devices</button><dialog id="devices-dialog"><div id="device-list"></div><p id="device-summary"></p><p id="device-fingerprint-result"></p>
<button id="refresh-devices">Refresh devices</button><button id="close-devices">Close devices</button><button id="research-fingerprint">Research fingerprint</button><button id="export-device-audit">Export audit</button></dialog>
<script type="module">
import {DeviceIdentity} from '/device-identity.js';import {installDevices} from '/devices.js';
globalThis.identity=new DeviceIdentity();identity.enabled=true;globalThis.uiNotices=[];
const api=async(path,data)=>{
  const proof=data?await identity.proof(path,data):undefined;
  const response=await fetch(path,{credentials:'same-origin',...(data?{method:'POST',headers:{'Content-Type':'application/json','X-Bridge-Device-Proof':JSON.stringify(proof)},body:JSON.stringify(data)}:{})});
  const value=await response.json();if(!response.ok)throw Object.assign(Error(value.error),{status:response.status,code:value.code});
  if(path==='/api/devices'&&globalThis.holdDeviceLists)await new Promise(release=>(globalThis.heldDeviceLists??=[]).push({release}));
  if(globalThis.simulateLostOwnRevoke&&path==='/api/devices/'+identity.current?.id+'/revoke')throw Object.assign(Error('Synthetic lost acknowledgement'),{network:true});
  return value;
};
globalThis.deviceView=installDevices({identity,api,notice:(message,error=false)=>uiNotices.push({message,error})});globalThis.identityReady=true;
</script>`;
const json = (response, status, value) => {
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(value));
};
const body = async (request) => {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 16000) throw Object.assign(Error('Fixture body is too large.'), { status: 413 });
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
};
const server = http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url, origin);
    if (request.method === 'GET' && modules.has(url.pathname)) {
      response.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' });
      return response.end(modules.get(url.pathname));
    }
    if (request.method === 'GET' && url.pathname === '/') {
      response.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
      return response.end(fixtureHTML);
    }
    if (request.headers.cookie !== 'fixture-account=shared')
      return json(response, 401, { error: 'Fixture account required.' });
    if (request.method === 'POST' && request.headers.origin !== origin)
      return json(response, 403, { error: 'Fixture origin required.' });
    if (request.method === 'GET' && url.pathname === '/api/devices/challenge')
      return json(response, 200, attribution.issueEnrollment(session, origin));
    if (request.method === 'POST' && url.pathname === '/api/devices/enroll')
      return json(response, 200, attribution.enroll(session, await body(request), origin));
    if (request.method === 'GET' && url.pathname === '/api/devices/nonces')
      return json(
        response,
        200,
        attribution.issueNonces(session, url.searchParams.get('deviceId'), origin)
      );
    if (request.method === 'GET' && url.pathname === '/api/devices')
      return json(response, 200, { data: attribution.list() });
    const mutation = /^\/api\/devices\/([a-f0-9-]{36})\/(approve|revoke)$/.exec(url.pathname);
    if (request.method === 'POST' && mutation) {
      if (mutation[2] === 'revoke') revokeRequests++;
      const input = await body(request),
        proof = JSON.parse(request.headers['x-bridge-device-proof'] || 'null');
      const actor = attribution.verify(session, {
        proof,
        method: 'POST',
        path: url.pathname,
        body: input,
        origin
      });
      const result =
        mutation[2] === 'approve'
          ? attribution.approve(actor, mutation[1], input.label)
          : attribution.revoke(actor, mutation[1]);
      attribution.recordOutcome(actor, { state: 'complete' });
      return json(response, 200, result);
    }
    if (
      request.method === 'POST' &&
      ['/api/fixture/action', '/api/fixture/other'].includes(url.pathname)
    ) {
      const input = await body(request),
        proof = request.headers['x-bridge-device-proof'];
      if (!proof)
        return json(response, 403, {
          error: 'Fixture signer required.',
          code: 'device_pairing_required'
        });
      const actor = attribution.verify(session, {
        proof: JSON.parse(proof),
        method: 'POST',
        path: url.pathname,
        body: input,
        origin
      });
      const result = await journal.run(
        input.requestId,
        'fixture:' + url.pathname,
        input,
        async () => ({ effect: ++effects, actorDevice: actor.deviceId }),
        { attribution: actor }
      );
      attribution.recordOutcome(actor, { state: 'complete' });
      return json(response, 200, result);
    }
    return json(response, 404, { error: 'Unknown fixture endpoint.' });
  } catch (error) {
    json(response, error.status || 500, {
      error: 'Fixture request refused.',
      code: error.code || 'fixture_error'
    });
  }
});
server.requestTimeout = 15000;

function operator(action, deviceId, label) {
  const challenge = attribution.operatorChallenge(session, {
    action,
    deviceId,
    ...(label ? { label } : {}),
    origin
  });
  const signature = crypto
    .sign(null, Buffer.from(canonicalDevicePayload(challenge.payload)), operatorKey)
    .toString('hex');
  const actor = attribution.verifyOperatorAction(session, { nonce: challenge.nonce, signature });
  const result =
    action === 'approve'
      ? attribution.approve(actor, deviceId, label)
      : attribution.revoke(actor, deviceId);
  attribution.recordOutcome(actor, { state: 'complete' });
  return result;
}
async function ready(page) {
  await page.waitForFunction(() => globalThis.identityReady === true, null, { timeout: 10000 });
  return page.evaluate(async () => {
    const device = await identity.ensure();
    let exportRefused = false;
    try {
      await crypto.subtle.exportKey('jwk', identity.key.privateKey);
    } catch {
      exportRefused = true;
    }
    return {
      id: device.id,
      keyId: device.keyId,
      status: device.status,
      digest: device.fingerprint.digest,
      extractable: identity.key.privateKey.extractable,
      exportRefused
    };
  });
}
async function makeProof(page, path = '/api/fixture/action', requestId = crypto.randomUUID()) {
  return page.evaluate(
    async ({ path, requestId }) => {
      const input = { requestId, text: 'Synthetic account-free fixture request' };
      return { path, body: input, proof: await identity.proof(path, input) };
    },
    { path, requestId }
  );
}
async function send(page, signed, { path: changedPath, body: changedBody } = {}) {
  return page.evaluate(
    async ({ signed, changedPath, changedBody }) => {
      const response = await fetch(changedPath || signed.path, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-Bridge-Device-Proof': JSON.stringify(signed.proof)
        },
        body: JSON.stringify(changedBody || signed.body)
      });
      return { status: response.status, value: await response.json() };
    },
    { signed, changedPath, changedBody }
  );
}
async function pendingBlocked(page) {
  return page.evaluate(async () => {
    try {
      await identity.proof('/api/fixture/action', { requestId: crypto.randomUUID() });
      return { blocked: false };
    } catch (error) {
      return { blocked: true, code: error.code };
    }
  });
}

try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = 'http://127.0.0.1:' + server.address().port;
  attribution = new DeviceAttribution({
    runtime: directory,
    cipher,
    signingKey: operatorKey,
    origin
  });
  browser = process.argv.includes('--webkit')
    ? await webkit.launch()
    : await chromium.launch({ channel: 'chrome', headless: true });
  const contexts = await Promise.all(
    [0, 1].map(() =>
      browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' })
    )
  );
  for (const context of contexts) {
    await context.addCookies([{ name: 'fixture-account', value: 'shared', url: origin }]);
    await context.route('**/*', (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort()
    );
  }
  const pages = await Promise.all(contexts.map((context) => context.newPage()));
  await Promise.all(pages.map((page) => page.goto(origin)));
  const [a, b] = await Promise.all(pages.map(ready));
  assert.notEqual(a.keyId, b.keyId, 'Isolated profiles must own different signing keys.');
  assert.equal(a.extractable, false);
  assert.equal(b.extractable, false);
  assert.equal(a.exportRefused, true);
  assert.equal(b.exportRefused, true);
  assert.deepEqual(await pendingBlocked(pages[0]), {
    blocked: true,
    code: 'device_pairing_required'
  });
  assert.equal(effects, 0);
  operator('approve', a.id, 'Synthetic browser A');
  operator('approve', b.id, 'Synthetic browser B');
  assert.equal(
    (await send(pages[0], await makeProof(pages[0]))).status,
    200,
    'A cached pending browser must learn approval without a reload.'
  );
  assert.equal((await send(pages[1], await makeProof(pages[1]))).status, 200);
  await pages[0].reload();
  const reloaded = await ready(pages[0]);
  assert.equal(reloaded.keyId, a.keyId, 'Reload must retain the browser key.');
  assert.equal(reloaded.status, 'approved');
  const concurrent = await Promise.all(Array.from({ length: 8 }, () => makeProof(pages[0])));
  assert.equal(new Set(concurrent.map((value) => value.proof.nonce)).size, 8);
  const concurrentReplies = await Promise.all(concurrent.map((value) => send(pages[0], value)));
  assert.ok(concurrentReplies.every((value) => value.status === 200));
  assert.equal(effects, 10);
  const changed = await makeProof(pages[0]);
  assert.equal(
    (await send(pages[0], changed, { body: { ...changed.body, text: 'Changed after signing' } }))
      .status,
    403
  );
  assert.equal(effects, 10);
  assert.equal((await send(pages[0], changed)).status, 200);
  assert.equal(effects, 11);
  const replay = await send(pages[0], changed);
  assert.equal(replay.status, 409);
  assert.equal(replay.value.code, 'device_nonce_invalid');
  assert.equal(effects, 11);
  assert.equal(
    (await send(pages[0], await makeProof(pages[0]), { path: '/api/fixture/other' })).status,
    403
  );
  assert.equal(effects, 11);
  const duplicateId = crypto.randomUUID(),
    original = await makeProof(pages[0], '/api/fixture/action', duplicateId);
  const first = await send(pages[0], original),
    fallback = await send(pages[1], await makeProof(pages[1], '/api/fixture/action', duplicateId));
  assert.equal(first.status, 200);
  assert.equal(fallback.status, 200);
  assert.equal(effects, 12);
  assert.equal(
    fallback.value.actorDevice,
    a.id,
    'An idempotent retry must retain the first effect origin.'
  );
  operator('revoke', a.id);
  assert.equal((await send(pages[0], await makeProof(pages[0]))).status, 403);
  assert.equal(effects, 12);
  assert.equal((await send(pages[1], await makeProof(pages[1]))).status, 200);
  assert.equal(effects, 13);
  await pages[0].evaluate(
    () =>
      new Promise((resolve, reject) => {
        const request = indexedDB.deleteDatabase('codex-bridge-identity');
        request.onsuccess = resolve;
        request.onerror = request.onblocked = () => reject(Error('Fixture key reset failed.'));
      })
  );
  await pages[0].reload();
  const replacement = await ready(pages[0]);
  assert.notEqual(replacement.keyId, a.keyId);
  assert.equal(replacement.status, 'pending');
  assert.equal(
    replacement.digest,
    a.digest,
    'The same fingerprint must not auto-approve a replacement key.'
  );
  assert.deepEqual(await pendingBlocked(pages[0]), {
    blocked: true,
    code: 'device_pairing_required'
  });
  assert.equal(effects, 13);
  assert.equal(verifyDeviceAudit(attribution.exportAudit(), operatorPublicKey).devices.size, 3);
  const persistentDirectory = path.join(directory, 'persistent-profile');
  const openPersistent = async () => {
    persistentContext = process.argv.includes('--webkit')
      ? await webkit.launchPersistentContext(persistentDirectory, {
          headless: true,
          serviceWorkers: 'block'
        })
      : await chromium.launchPersistentContext(persistentDirectory, {
          channel: 'chrome',
          headless: true,
          serviceWorkers: 'block'
        });
    await persistentContext.addCookies([{ name: 'fixture-account', value: 'shared', url: origin }]);
    await persistentContext.route('**/*', (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort()
    );
    const page = persistentContext.pages()[0] || (await persistentContext.newPage());
    await page.goto(origin);
    return page;
  };
  let persistentPage = await openPersistent();
  const beforeRestart = await ready(persistentPage);
  operator('approve', beforeRestart.id, 'Synthetic persistent browser');
  await persistentContext.close();
  persistentContext = null;
  persistentPage = await openPersistent();
  const afterRestart = await ready(persistentPage);
  assert.equal(
    afterRestart.keyId,
    beforeRestart.keyId,
    'A complete browser process restart must retain its approved signing key.'
  );
  assert.equal(afterRestart.status, 'approved');
  assert.equal(afterRestart.extractable, false);
  assert.equal(afterRestart.exportRefused, true);
  assert.equal((await send(persistentPage, await makeProof(persistentPage))).status, 200);
  assert.equal(effects, 14);
  await persistentPage.getByRole('button', { name: 'Devices', exact: true }).click();
  const pendingCard = persistentPage
    .locator('#device-list section')
    .filter({ hasText: replacement.id });
  await pendingCard.getByLabel('Device label').fill('Keep this pending label edit');
  await pendingCard.getByLabel('Device label').evaluate((input) => input.setSelectionRange(2, 7));
  await persistentPage.evaluate(() => {
    globalThis.holdDeviceLists = true;
    globalThis.heldDeviceLists = [];
    globalThis.olderRefresh = deviceView.refresh();
  });
  await persistentPage.waitForFunction(() => heldDeviceLists.length === 1);
  await persistentPage.evaluate(() => {
    globalThis.newerRefresh = deviceView.refresh();
  });
  await persistentPage.waitForFunction(() => heldDeviceLists.length === 2);
  await persistentPage.evaluate(async () => {
    heldDeviceLists[1].release();
    await newerRefresh;
    heldDeviceLists[0].release();
    await olderRefresh;
  });
  assert.equal(
    await persistentPage.locator('#device-list section').count(),
    4,
    'Concurrent refreshes must commit one complete device list.'
  );
  const renderedIds = await persistentPage.locator('#device-list code').allTextContents();
  assert.equal(new Set(renderedIds).size, renderedIds.length);
  assert.equal(
    await pendingCard.getByLabel('Device label').inputValue(),
    'Keep this pending label edit'
  );
  assert.deepEqual(
    await pendingCard
      .getByLabel('Device label')
      .evaluate((input) => ({
        focused: document.activeElement === input,
        start: input.selectionStart,
        end: input.selectionEnd
      })),
    { focused: true, start: 2, end: 7 }
  );
  await persistentPage.evaluate(() => {
    globalThis.heldDeviceLists = [];
    globalThis.olderRefresh = deviceView.refresh();
  });
  await persistentPage.waitForFunction(() => heldDeviceLists.length === 1);
  operator('approve', replacement.id, 'Newest owner-approved label');
  await persistentPage.evaluate(() => {
    globalThis.newerRefresh = deviceView.refresh();
  });
  await persistentPage.waitForFunction(() => heldDeviceLists.length === 2);
  await persistentPage.evaluate(async () => {
    heldDeviceLists[1].release();
    await newerRefresh;
    heldDeviceLists[0].release();
    await olderRefresh;
    globalThis.holdDeviceLists = false;
  });
  assert.equal(await persistentPage.locator('#device-list section').count(), 4);
  assert.equal(
    await pendingCard.locator('h3').textContent(),
    'Newest owner-approved label',
    'A delayed pending snapshot must not replace newer approval.'
  );
  assert.equal(await pendingCard.getByLabel('Device label').count(), 0);
  await persistentPage.getByRole('button', { name: 'Close devices', exact: true }).click();
  await persistentPage.evaluate(() => {
    globalThis.simulateLostOwnRevoke = true;
  });
  await persistentPage.getByRole('button', { name: 'Devices', exact: true }).click();
  const ownCard = persistentPage
    .locator('#device-list section')
    .filter({ hasText: afterRestart.id });
  await ownCard.getByRole('button', { name: 'Revoke controls', exact: true }).click();
  await persistentPage.waitForFunction(() =>
    uiNotices.some(
      (value) =>
        value.message.startsWith('Controls revoked for this browser.') && value.error === false
    )
  );
  await persistentPage
    .locator('#device-summary')
    .filter({ hasText: 'This browser: revoked.' })
    .waitFor();
  assert.equal(
    revokeRequests,
    1,
    'Lost acknowledgement reconciliation must not resend revocation.'
  );
  assert.equal(
    attribution.list().find((device) => device.id === afterRestart.id).status,
    'revoked'
  );
  assert.equal(
    await persistentPage.evaluate(async () => (await fetch('/api/devices')).status),
    200,
    'Controls revocation does not claim to revoke shared-account read access.'
  );
  assert.equal(verifyDeviceAudit(attribution.exportAudit(), operatorPublicKey).devices.size, 4);
  console.log(
    'PASS ' +
      JSON.stringify({
        browser: process.argv.includes('--webkit') ? 'WebKit' : 'Chrome',
        isolatedProfiles: 2,
        nonExtractableKeys: 2,
        parallelDistinctNonces: 8,
        approvedEffects: effects,
        pendingAndRevokedControlsRefused: true,
        tamperedBodyAndRouteRefused: true,
        replayRefused: true,
        idempotentRetryPreservedOrigin: true,
        replacementKeyRequiresApproval: true,
        persistentKeyRetainedAcrossBrowserRestart: true,
        lostSelfRevokeAcknowledgementRecoveredWithoutResend: true,
        concurrentDeviceRefreshesStayUnique: true,
        latestDeviceSnapshotWins: true,
        pendingLabelEditAndSelectionPreserved: true,
        auditVerified: true
      })
  );
} finally {
  await persistentContext?.close();
  await browser?.close();
  server.closeAllConnections();
  if (server.listening) await new Promise((resolve) => server.close(resolve));
  const actual = await fs.realpath(directory);
  if (
    path.dirname(actual) !== (await fs.realpath(os.tmpdir())) ||
    !path.basename(actual).startsWith('bridge-device-browser-')
  )
    throw Error('Unexpected browser fixture cleanup path.');
  await fs.rm(actual, { recursive: true, force: true });
}

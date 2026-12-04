import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import crypto from 'node:crypto';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { chromium, firefox, webkit } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const engines = { chromium, firefox, webkit, chrome: chromium };
const keyAlgorithm = { name: 'ECDSA', namedCurve: 'P-256' };
const signatureAlgorithm = { name: 'ECDSA', hash: 'SHA-256' };
async function bounded(operation, milliseconds = 30000) {
  let timer;
  try {
    return await Promise.race([
      operation,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('research_probe_timed_out')), milliseconds);
      })
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function verifyProof(proof, publicJwk = proof.publicJwk, message = proof.message) {
  const key = await crypto.webcrypto.subtle.importKey('jwk', publicJwk, keyAlgorithm, false, [
    'verify'
  ]);
  return crypto.webcrypto.subtle.verify(
    signatureAlgorithm,
    key,
    new Uint8Array(proof.signature),
    new TextEncoder().encode(message)
  );
}
async function sample(page, label) {
  await page.waitForFunction(() => typeof globalThis.researchCollect === 'function', null, {
    timeout: 10000
  });
  const value = await bounded(
    page.evaluate(async () => {
      let pair,
        keyPersistence = 'indexeddb';
      try {
        const database = await new Promise((resolve, reject) => {
          const request = indexedDB.open('bridge-fingerprint-research-v1', 1);
          request.onupgradeneeded = () => request.result.createObjectStore('keys');
          request.onsuccess = () => resolve(request.result);
          request.onerror = request.onblocked = () =>
            reject(Error('Synthetic key storage unavailable'));
        });
        try {
          pair = await new Promise((resolve, reject) => {
            const request = database.transaction('keys').objectStore('keys').get('client');
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(Error('Synthetic key storage unavailable'));
          });
          if (!pair) {
            pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, [
              'sign',
              'verify'
            ]);
            await new Promise((resolve, reject) => {
              const transaction = database.transaction('keys', 'readwrite');
              transaction.objectStore('keys').put(pair, 'client');
              transaction.oncomplete = resolve;
              transaction.onabort = transaction.onerror = () =>
                reject(Error('Synthetic key storage unavailable'));
            });
          }
        } finally {
          database.close();
        }
      } catch {
        keyPersistence = 'memory-only';
        pair = globalThis.syntheticResearchPair ||= await crypto.subtle.generateKey(
          { name: 'ECDSA', namedCurve: 'P-256' },
          false,
          ['sign', 'verify']
        );
      }
      const fingerprint = await globalThis.researchCollect({ research: true });
      const message = 'bridge-synthetic-fingerprint-experiment-v1:' + crypto.randomUUID();
      const signature = new Uint8Array(
        await crypto.subtle.sign(
          { name: 'ECDSA', hash: 'SHA-256' },
          pair.privateKey,
          new TextEncoder().encode(message)
        )
      );
      return {
        fingerprint,
        keyPersistence,
        privateKeyExtractable: pair.privateKey.extractable,
        proof: {
          message,
          signature: [...signature],
          publicJwk: await crypto.subtle.exportKey('jwk', pair.publicKey)
        }
      };
    })
  );
  if (!(await verifyProof(value.proof))) throw Error('synthetic_signature_verification_failed');
  const publicKey = crypto
    .createPublicKey({ key: value.proof.publicJwk, format: 'jwk' })
    .export({ type: 'spki', format: 'der' });
  return {
    proof: value.proof,
    measurement: {
      label,
      keyDigest: crypto.createHash('sha256').update(publicKey).digest('hex'),
      keyPersistence: value.keyPersistence,
      privateKeyExtractable: value.privateKeyExtractable,
      fingerprintDigest: value.fingerprint.digest,
      coarseDigest: value.fingerprint.coarseDigest,
      researchDigest: value.fingerprint.researchDigest,
      canvasAvailable: value.fingerprint.researchSignals?.canvas.available === true,
      webglAvailable: value.fingerprint.researchSignals?.webgl.available === true,
      errors: value.fingerprint.errors,
      syntheticSignatureVerifiedByNode: true
    }
  };
}

export async function runFingerprintExperiment({ browsers = Object.keys(engines) } = {}) {
  if (
    !Array.isArray(browsers) ||
    !browsers.length ||
    new Set(browsers).size !== browsers.length ||
    browsers.some((name) => !Object.hasOwn(engines, name))
  )
    throw Error('Choose unique chromium, firefox, webkit and/or chrome browser names.');
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-fingerprint-research-'));
  const source = await fs.readFile(path.join(root, 'public/device-fingerprint.js'));
  const server = http.createServer((request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    if (request.url === '/device-fingerprint.js') {
      response.setHeader('Content-Type', 'text/javascript');
      response.end(source);
    } else if (request.url === '/') {
      response.setHeader('Content-Type', 'text/html');
      response.end(
        '<!doctype html><title>Synthetic fingerprint research</title><script type="module">import {collectFingerprint} from "/device-fingerprint.js";globalThis.researchCollect=collectFingerprint;</script>'
      );
    } else {
      response.writeHead(404);
      response.end();
    }
  });
  server.requestTimeout = 5000;
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const results = [];
  try {
    for (const name of browsers) {
      const contexts = [];
      let stage = 'browser-executable';
      try {
        if (name !== 'chrome') await fs.access(engines[name].executablePath());
        const launch = async (label, overrides = {}) => {
          stage = 'launch:' + label;
          const context = await engines[name].launchPersistentContext(
            path.join(temporary, name + '-' + label),
            {
              headless: true,
              viewport: { width: 1280, height: 720 },
              screen: { width: 1280, height: 720 },
              locale: 'en-US',
              timezoneId: 'UTC',
              ...(name === 'chrome' ? { channel: 'chrome' } : {}),
              ...overrides
            }
          );
          contexts.push(context);
          // The page may contact this loopback origin only. No external
          // fingerprint service, cross-site resource or telemetry is used.
          await context.route('**/*', (route) =>
            new URL(route.request().url()).origin === origin ? route.continue() : route.abort()
          );
          const page = context.pages()[0] || (await context.newPage());
          await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 10000 });
          stage = 'probe:' + label;
          return { context, page };
        };
        const baseline = await launch('baseline'),
          initial = await sample(baseline.page, 'fresh-persistent-profile');
        await baseline.page.reload({ waitUntil: 'domcontentloaded' });
        const reloaded = await sample(baseline.page, 'same-profile-reload');
        const fresh = await launch('fresh'),
          independent = await sample(fresh.page, 'independent-fresh-persistent-profile');
        await fresh.context.close();
        // Deliberately lying JS claims on the SAME stored key, not an actual
        // OS or device change. Hashing these claims cannot make them trusted.
        await baseline.page.evaluate(() => {
          Object.defineProperty(navigator, 'userAgent', {
            configurable: true,
            get: () => 'Synthetic-Client-Claim/1'
          });
          Object.defineProperty(navigator, 'languages', {
            configurable: true,
            get: () => ['nl-NL']
          });
          Object.defineProperty(screen, 'width', { configurable: true, get: () => 777 });
          Object.defineProperty(screen, 'height', { configurable: true, get: () => 999 });
        });
        stage = 'probe:overridden-claims';
        const changed = await sample(baseline.page, 'same-key-javascript-claims-overridden');
        const spoof = await launch('emulated-claims', {
          userAgent: 'Synthetic-Mobile-Claim/1',
          locale: 'nl-NL',
          timezoneId: 'Europe/Amsterdam',
          viewport: { width: 390, height: 844 },
          screen: { width: 390, height: 844 },
          deviceScaleFactor: 3,
          hasTouch: true
        });
        const emulated = await sample(spoof.page, 'emulated-browser-mobile-claims-not-a-phone');
        await spoof.context.close();
        stage = 'probe:storage-clear';
        await baseline.page.reload({ waitUntil: 'domcontentloaded' });
        await bounded(
          baseline.page.evaluate(
            () =>
              new Promise((resolve, reject) => {
                const request = indexedDB.deleteDatabase('bridge-fingerprint-research-v1');
                request.onsuccess = resolve;
                request.onerror = request.onblocked = () =>
                  reject(Error('Synthetic key storage unavailable'));
              })
          )
        );
        await baseline.page.reload({ waitUntil: 'domcontentloaded' });
        const cleared = await sample(baseline.page, 'same-profile-after-research-storage-clear');
        const records = [initial, reloaded, independent, changed, emulated, cleared].map(
          (value) => value.measurement
        );
        results.push({
          engine: name,
          distribution:
            name === 'chrome' ? 'installed Google Chrome channel' : 'Playwright browser build',
          browserVersion: baseline.context.browser()?.version() || 'unreported',
          status: 'measured',
          profileKind: 'fresh persistent desktop profiles; headless',
          measurements: records,
          observations: {
            reloadPreservedKey: initial.measurement.keyDigest === reloaded.measurement.keyDigest,
            reloadPreservedCoarseDigest:
              initial.measurement.coarseDigest === reloaded.measurement.coarseDigest,
            reloadPreservedResearchDigest:
              initial.measurement.researchDigest === reloaded.measurement.researchDigest,
            identicalCoarseClaimsDifferentKeys:
              initial.measurement.coarseDigest === independent.measurement.coarseDigest &&
              initial.measurement.keyDigest !== independent.measurement.keyDigest,
            identicalFullDigestDifferentKeys:
              initial.measurement.fingerprintDigest === independent.measurement.fingerprintDigest &&
              initial.measurement.keyDigest !== independent.measurement.keyDigest,
            sameKeyChangedClaimedEnvironment:
              initial.measurement.keyDigest === changed.measurement.keyDigest &&
              initial.measurement.coarseDigest !== changed.measurement.coarseDigest,
            researchStorageClearReplacedKey:
              initial.measurement.keyDigest !== cleared.measurement.keyDigest,
            syntheticCrossKeyProofRejected: !(await verifyProof(
              initial.proof,
              independent.proof.publicJwk
            )),
            syntheticChangedChallengeRejected: !(await verifyProof(
              initial.proof,
              initial.proof.publicJwk,
              initial.proof.message + ':changed'
            ))
          }
        });
      } catch {
        results.push({
          engine: name,
          status: 'not-measured',
          stage,
          reason:
            stage === 'browser-executable'
              ? 'browser-executable-unavailable'
              : stage.startsWith('launch:')
                ? 'browser-launch-failed'
                : 'browser-probe-failed'
        });
      } finally {
        await Promise.allSettled(contexts.map((context) => context.close()));
      }
    }
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    const actual = await fs.realpath(temporary);
    if (
      path.dirname(actual) !== (await fs.realpath(os.tmpdir())) ||
      !path.basename(actual).startsWith('bridge-fingerprint-research-')
    )
      throw Error('Unexpected research cleanup path.');
    await fs.rm(actual, { recursive: true, force: true });
  }
  return {
    version: 1,
    experiment: 'untrusted-fingerprint-and-synthetic-key-comparison',
    scope:
      'Own execution host, isolated browser profiles, loopback-only experiment page. This runner does not attest whether its host is physical or virtual and does not test a physical phone.',
    executionPlatform: process.platform,
    architecture: process.arch,
    limitations: [
      'Fingerprint hashes remain client claims, not device or person proofs.',
      'Synthetic signature verification is not a test of production Bridge enrollment.',
      'A small own-browser sample does not establish population uniqueness or an accuracy percentage.',
      'Browser/device emulation and synthetic keys do not demonstrate hardware-backed authenticator protection.'
    ],
    browsersMeasured: results.filter((result) => result.status === 'measured').length,
    results
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = {},
      args = process.argv.slice(2);
    for (let index = 0; index < args.length; index += 2) {
      if (
        !['--browsers', '--output'].includes(args[index]) ||
        !args[index + 1] ||
        options[args[index]]
      )
        throw Error('Invalid experiment arguments.');
      options[args[index]] = args[index + 1];
    }
    let output;
    if (options['--output']) {
      output = path.resolve(options['--output']);
      const relative = path.relative(path.join(root, 'runtime'), output);
      if (
        !relative ||
        relative.startsWith('..' + path.sep) ||
        relative === '..' ||
        path.isAbsolute(relative)
      )
        throw Error('Save private experiment reports inside ignored runtime only.');
    }
    const result = await runFingerprintExperiment({ browsers: options['--browsers']?.split(',') });
    const report = JSON.stringify(result, null, 2) + '\n';
    if (output) {
      await fs.mkdir(path.dirname(output), { recursive: true });
      const actualRuntime = await fs.realpath(path.join(root, 'runtime')),
        actualParent = await fs.realpath(path.dirname(output)),
        relative = path.relative(actualRuntime, actualParent);
      if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative))
        throw Error('Private report directory escapes runtime.');
      await fs.writeFile(output, report, { flag: 'wx', mode: 0o600 });
    }
    process.stdout.write(report);
    if (!result.browsersMeasured) process.exitCode = 1;
  } catch {
    process.stderr.write(
      'Fingerprint experiment did not finish. Use --browsers chromium,firefox,webkit,chrome and optional --output <new-file-inside-runtime>.\n'
    );
    process.exitCode = 1;
  }
}

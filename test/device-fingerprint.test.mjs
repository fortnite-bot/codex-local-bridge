import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { collectFingerprint } from '../public/device-fingerprint.js';

function fixture() {
  let contexts = 0;
  const environment = {
    navigator: {
      userAgent: 'Synthetic browser',
      platform: 'Synthetic OS',
      languages: ['en-US'],
      maxTouchPoints: 5,
      hardwareConcurrency: 8,
      deviceMemory: 8
    },
    screen: { width: 390, height: 844, colorDepth: 24 },
    devicePixelRatio: 3,
    Intl: { DateTimeFormat: () => ({ resolvedOptions: () => ({ timeZone: 'UTC' }) }) },
    crypto: webcrypto,
    document: {
      createElement: () => ({
        getContext: (name) => {
          contexts++;
          if (name === '2d')
            return {
              fillRect() {},
              fillText() {},
              getImageData: () => ({ data: new Uint8Array([0, 1, 2, 255]) })
            };
          return {
            VENDOR: 1,
            RENDERER: 2,
            getParameter: (id) => (id === 1 ? 'Synthetic vendor' : 'Synthetic renderer'),
            getExtension: () => null
          };
        }
      })
    }
  };
  return { environment, contexts: () => contexts };
}
test('default fingerprint is bounded untrusted metadata without canvas, WebGL or network work', async () => {
  const f = fixture(),
    value = await collectFingerprint({ environment: f.environment });
  assert.equal(value.version, 1);
  assert.equal(value.trust, 'untrusted-client-claims');
  assert.equal(value.researchSignals, null);
  assert.equal(value.researchDigest, null);
  assert.equal(f.contexts(), 0);
  assert.match(value.digest, /^[a-f0-9]{64}$/);
  assert.deepEqual(value.errors, []);
});
test('explicit research hashes deterministic canvas and GPU claims without returning raw renderer strings', async () => {
  const f = fixture(),
    a = await collectFingerprint({ environment: f.environment, research: true }),
    b = await collectFingerprint({ environment: f.environment, research: true });
  assert.equal(a.digest, b.digest);
  assert.equal(a.coarseDigest, b.coarseDigest);
  assert.equal(a.researchSignals.canvas.available, true);
  assert.equal(a.researchSignals.webgl.available, true);
  assert.match(a.researchSignals.canvas.digest, /^[a-f0-9]{64}$/);
  assert.equal(JSON.stringify(a).includes('Synthetic renderer'), false);
  assert.equal(
    (await collectFingerprint({ environment: f.environment, research: 'true' })).researchSignals,
    null
  );
});
test('client-controlled claims can change a digest and identical claims cannot identify independent credentials', async () => {
  const f = fixture(),
    a = await collectFingerprint({ environment: f.environment });
  const independentCredentials = await Promise.all(
    [0, 1].map(() =>
      webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
    )
  );
  assert.notDeepEqual(
    await webcrypto.subtle.exportKey('jwk', independentCredentials[0].publicKey),
    await webcrypto.subtle.exportKey('jwk', independentCredentials[1].publicKey)
  );
  assert.equal((await collectFingerprint({ environment: f.environment })).digest, a.digest);
  f.environment.navigator.userAgent = 'Client can claim a different browser';
  assert.notEqual((await collectFingerprint({ environment: f.environment })).digest, a.digest);
});
test('missing, blocked and oversized fields have finite shapes and bounded error labels', async () => {
  const f = fixture();
  f.environment.navigator.userAgent = 'x'.repeat(5000);
  f.environment.navigator.languages = Array(30).fill('y'.repeat(100));
  f.environment.screen.width = Infinity;
  f.environment.navigator.hardwareConcurrency = -1;
  f.environment.document.createElement = () => {
    throw Error('Private error content must not leak');
  };
  f.environment.Intl.DateTimeFormat = () => {
    throw Error('Private timezone error');
  };
  const value = await collectFingerprint({ environment: f.environment, research: true });
  assert.equal(value.coarseSignals.userAgent.length, 1024);
  assert.equal(value.coarseSignals.languages.length, 8);
  assert.equal(value.coarseSignals.languages[0].length, 32);
  assert.equal(value.coarseSignals.screen.width, null);
  assert.equal(value.coarseSignals.hardwareConcurrency, null);
  assert.ok(value.errors.length <= 16);
  assert.equal(JSON.stringify(value).includes('Private error'), false);
  const missing = await collectFingerprint({ environment: {} });
  assert.equal(missing.digest, null);
  assert.ok(missing.errors.length <= 16);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createSessionCodec } from '../src/browser-session.mjs';

const token = 'synthetic-browser-session-secret-not-a-real-credential';
test('a renewed HTTP cookie and a captured WebSocket cookie keep the same verified device session', () => {
  let time = Date.UTC(2026, 0, 1);
  const codec = createSessionCodec(token, { now: () => time }),
    upgradeCookie = codec.newCookie();
  const originalIdentity = codec.deviceSession(upgradeCookie);
  time += 25 * 60 * 60 * 1000;
  const renewed = codec.newCookie({ previous: upgradeCookie, renew: true });
  assert.notEqual(renewed, upgradeCookie);
  assert.equal(renewed.split('.')[1], upgradeCookie.split('.')[1]);
  assert.equal(codec.validCookie(upgradeCookie), true);
  assert.equal(codec.validCookie(renewed), true);
  assert.equal(codec.deviceSession(renewed), originalIdentity);
  assert.equal(codec.deviceSession(upgradeCookie), originalIdentity);
  time += 25 * 60 * 60 * 1000;
  const renewedAgain = codec.newCookie({ previous: renewed, renew: true });
  assert.equal(codec.deviceSession(renewedAgain), originalIdentity);
});
test('a fresh login, another authenticated nonce and another account token cannot share device-session identity', () => {
  const codec = createSessionCodec(token),
    first = codec.newCookie(),
    login = codec.newCookie({ previous: first });
  assert.notEqual(first.split('.')[1], login.split('.')[1]);
  assert.notEqual(codec.deviceSession(first), codec.deviceSession(login));
  const other = createSessionCodec(token + '-other');
  assert.equal(other.validCookie(first), false);
  assert.throws(() => other.deviceSession(first), /valid browser session/);
});
test('malformed, forged and expired cookies cannot select a session identity or renew it', () => {
  let time = 100000;
  const codec = createSessionCodec(token, { now: () => time, sessionSeconds: 60 }),
    original = codec.newCookie();
  const [expires, nonce, signature] = original.split('.');
  const invalid = [
    null,
    {},
    '',
    'x'.repeat(301),
    original + '.extra',
    expires + '..' + signature,
    expires + '.' + 'b'.repeat(32) + '.' + signature,
    expires + '.' + nonce + '.' + 'A'.repeat(43),
    'NaN.' + nonce + '.' + signature,
    '99999999999999999.' + nonce + '.' + signature
  ];
  for (const value of invalid) {
    assert.equal(codec.validCookie(value), false);
    assert.throws(() => codec.deviceSession(value), /valid browser session/);
    assert.throws(() => codec.newCookie({ previous: value, renew: true }), /valid browser session/);
  }
  time += 60000;
  assert.equal(codec.validCookie(original), false);
  assert.throws(() => codec.deviceSession(original), /valid browser session/);
  assert.throws(
    () => codec.newCookie({ previous: original, renew: true }),
    /valid browser session/
  );
});
test('the previous exp.nonce.HMAC cookie format remains valid without trusting unsigned fields', () => {
  const time = Date.UTC(2026, 0, 1),
    nonce = '0123456789abcdef0123456789abcdef',
    value = time + 3600000 + '.' + nonce;
  const oldCookie =
    value + '.' + crypto.createHmac('sha256', token).update(value).digest('base64url');
  const codec = createSessionCodec(token, { now: () => time });
  assert.equal(codec.validCookie(oldCookie), true);
  assert.equal(
    codec.deviceSession(codec.newCookie({ previous: oldCookie, renew: true })),
    codec.deviceSession(oldCookie)
  );
});

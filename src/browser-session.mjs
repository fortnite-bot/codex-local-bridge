import crypto from 'node:crypto';

const defaultSessionSeconds = 365 * 86400;

// Cookie renewal extends the expiry, not the authenticated session identity.
// Device challenges can therefore share one session across an existing socket
// and HTTP requests after a daily Set-Cookie renewal. A login remains new.
export function createSessionCodec(
  accessToken,
  { now = Date.now, sessionSeconds = defaultSessionSeconds } = {}
) {
  if (
    typeof accessToken !== 'string' ||
    !accessToken ||
    typeof now !== 'function' ||
    !Number.isSafeInteger(sessionSeconds) ||
    sessionSeconds < 1 ||
    !Number.isSafeInteger(sessionSeconds * 1000)
  )
    throw Error('Invalid browser session configuration.');
  const signature = (value) =>
    crypto.createHmac('sha256', accessToken).update(value).digest('base64url');
  const parse = (value) => {
    if (typeof value !== 'string' || value.length > 300) return null;
    const parts = value.split('.');
    if (parts.length !== 3) return null;
    const [expires, nonce, suppliedSignature] = parts;
    if (
      !/^[0-9]{1,16}$/.test(expires) ||
      !/^[a-f0-9]{32}$/.test(nonce) ||
      !/^[A-Za-z0-9_-]{43}$/.test(suppliedSignature)
    )
      return null;
    const expiry = Number(expires),
      time = now();
    if (!Number.isSafeInteger(expiry) || !Number.isSafeInteger(time) || expiry <= time) return null;
    const expected = Buffer.from(signature(expires + '.' + nonce)),
      supplied = Buffer.from(suppliedSignature);
    if (expected.length !== supplied.length || !crypto.timingSafeEqual(expected, supplied))
      return null;
    return { expiry, nonce };
  };
  return Object.freeze({
    newCookie({ previous, renew = false } = {}) {
      if (typeof renew !== 'boolean') throw Error('Invalid browser session renewal.');
      const current = renew ? parse(previous) : null;
      if (renew && !current) throw Error('Session renewal requires a valid browser session.');
      const expiry = now() + sessionSeconds * 1000;
      if (!Number.isSafeInteger(expiry)) throw Error('Invalid browser session time.');
      const nonce = current?.nonce || crypto.randomBytes(16).toString('hex'),
        value = expiry + '.' + nonce;
      return value + '.' + signature(value);
    },
    validCookie(value) {
      return Boolean(parse(value));
    },
    deviceSession(value) {
      const current = parse(value);
      if (!current) throw Error('A valid browser session is required for device proof binding.');
      return crypto
        .createHmac('sha256', accessToken)
        .update('device-session-cookie-v1\0' + current.nonce)
        .digest('hex');
    }
  });
}

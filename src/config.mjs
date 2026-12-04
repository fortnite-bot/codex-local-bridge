import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Internal versioned-host input. Existing source/managed layouts keep runtime/.
export function runtimeDirectory(root = ROOT, directory = process.env.CODEX_BRIDGE_DATA_DIR) {
  if (directory === undefined) return path.join(root, 'runtime');
  if (typeof directory !== 'string' || !path.isAbsolute(directory))
    throw Error('CODEX_BRIDGE_DATA_DIR must be an absolute persistent data directory.');
  return path.resolve(directory);
}
export const RUNTIME = runtimeDirectory();

export function validateConfig(c) {
  if (!c || typeof c !== 'object' || Array.isArray(c))
    throw new Error('Bridge configuration must be a JSON object. See docs/CONFIGURATION.md.');
  if (c.configVersion !== undefined && c.configVersion !== 1)
    throw new Error('Unsupported configuration version. Use a compatible Bridge installer.');
  if (typeof c.codexPath !== 'string' || !path.isAbsolute(c.codexPath))
    throw new Error('Configure an absolute codexPath. Run setup again.');
  let executableExists = false;
  try {
    executableExists = fs.statSync(c.codexPath).isFile();
  } catch {
    /* Report the setting, never its private value. */
  }
  if (!executableExists)
    throw new Error(
      'Configured Codex executable is missing or is not a file. Run node scripts/setup.mjs --repair-codex --codex <new-path>.'
    );
  if (
    !Array.isArray(c.workspaces) ||
    !c.workspaces.length ||
    c.workspaces.some((w) => typeof w !== 'string' || !path.isAbsolute(w))
  )
    throw new Error('Configure workspaces as a non-empty array of absolute paths.');
  for (const name of [
    'allowLan',
    'nativeQueueControls',
    'nativeServerQueue',
    'nativeQueuedDispatch',
    'nativeQueueAdmission',
    'restoreReviewRequired',
    'automaticBackups',
    'phoneAccessEnabled'
  ]) {
    if (c[name] !== undefined && typeof c[name] !== 'boolean')
      throw new Error(`${name} must be a JSON boolean (true or false), not text.`);
  }
  if (c.keepAwake !== undefined && !['never', 'ac', 'always'].includes(c.keepAwake))
    throw Error('Choose a supported keep-awake policy.');
  if (c.timeZone !== undefined) {
    try {
      if (typeof c.timeZone !== 'string' || c.timeZone.length > 100) throw Error();
      new Intl.DateTimeFormat('en', { timeZone: c.timeZone }).format();
    } catch {
      throw Error('Choose a valid scheduling time zone.');
    }
  }
  if (!['127.0.0.1', '::1'].includes(c.backendHost))
    throw new Error('The Codex transport must remain on loopback.');
  if (typeof c.webHost !== 'string' || !c.webHost.trim())
    throw new Error('Configure webHost as a non-empty host string.');
  if (!['127.0.0.1', '::1'].includes(c.webHost) && c.allowLan !== true)
    throw new Error('Non-loopback HTTP requires explicit allowLan: true.');
  for (const name of [
    'webPort',
    'backendPort',
    ...(c.supervisorPort === undefined ? [] : ['supervisorPort'])
  ]) {
    if (!Number.isInteger(c[name]) || c[name] < 1024 || c[name] > 65535)
      throw new Error(`${name} must be an integer from 1024 to 65535.`);
  }
  if (
    c.allowedHosts !== undefined &&
    (!Array.isArray(c.allowedHosts) || c.allowedHosts.some((host) => !validAllowedHost(host)))
  ) {
    throw new Error(
      'allowedHosts must be an array of hostnames without schemes, ports, paths, or wildcards.'
    );
  }
  if (c.publicOrigin !== undefined && c.publicOrigin !== null && c.publicOrigin !== '') {
    let url;
    try {
      if (typeof c.publicOrigin === 'string') url = new URL(c.publicOrigin);
    } catch {
      /* Use an actionable error without echoing credentials. */
    }
    if (
      !url ||
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      c.publicOrigin !== url.origin
    ) {
      throw new Error(
        'publicOrigin must be an HTTPS origin without credentials, a path, query, fragment, or trailing slash.'
      );
    }
  }
  return c;
}

function validAllowedHost(host) {
  if (typeof host !== 'string' || !host || /[\s*\\/#?@]/.test(host)) return false;
  try {
    const url = new URL(`http://${host}`);
    return url.hostname === host.toLowerCase() && url.host === url.hostname;
  } catch {
    return false;
  }
}

export function loadConfig(file = path.join(RUNTIME, 'config.json')) {
  let source;
  try {
    source = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT')
      throw new Error(
        'Bridge configuration is missing. Run setup first; see docs/CONFIGURATION.md.'
      );
    throw new Error(
      'Could not read Bridge configuration. Check file access; see docs/CONFIGURATION.md.'
    );
  }
  let config;
  try {
    config = JSON.parse(source.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error(
      'Bridge configuration must contain valid JSON. Check runtime/config.json; see docs/CONFIGURATION.md.'
    );
  }
  return validateConfig(config);
}

export function readCredential(file) {
  let token;
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > 256) throw Error('Invalid size');
    token = fs.readFileSync(file, 'utf8').trim();
    // Accept the existing 256-bit encodings without normalizing their spelling.
    const hex = /^[A-Fa-f0-9]{64}$/.test(token);
    const url =
      /^[A-Za-z0-9_-]{43}$/.test(token) &&
      Buffer.from(token, 'base64url').toString('base64url') === token;
    const base64 =
      /^[A-Za-z0-9+/]{43}=$/.test(token) &&
      Buffer.from(token, 'base64').toString('base64') === token;
    if (!hex && !url && !base64) throw Error('Invalid encoding');
  } catch {
    throw Object.assign(
      new Error(
        `Bridge ${path.basename(file)} credential is missing or damaged. Restore a valid credential from a protected backup. Do not rotate backend credentials while native sessions are active. See docs/OPERATIONS.md#credential-repair.`
      ),
      { code: 'credential_invalid' }
    );
  }
  return token;
}

export function checkExistingCredentials(directory = RUNTIME) {
  const names = ['backend-token', 'access-token'];
  // Initial setup may create a new pair. An established installation must restore
  // missing files rather than silently rotate one side of an existing pair.
  const established =
    fs.existsSync(path.join(directory, 'config.json')) ||
    names.some((name) => fs.existsSync(path.join(directory, name)));
  if (established) for (const name of names) readCredential(path.join(directory, name));
}

export function secrets(directory = RUNTIME) {
  return {
    backendToken: readCredential(path.join(directory, 'backend-token')),
    accessToken: readCredential(path.join(directory, 'access-token'))
  };
}

export function safeEnv() {
  const e = { ...process.env };
  delete e.NODE_TLS_REJECT_UNAUTHORIZED;
  return e;
}

export function backendUrl(c) {
  return `ws://${c.backendHost === '::1' ? '[::1]' : c.backendHost}:${c.backendPort}`;
}
export function webUrl(c) {
  return `http://${c.webHost === '::1' ? '[::1]' : c.webHost}:${c.webPort}`;
}
export const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

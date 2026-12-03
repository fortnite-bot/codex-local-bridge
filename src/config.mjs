import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const RUNTIME = path.join(ROOT, 'runtime');

export function loadConfig() {
  const c = JSON.parse(fs.readFileSync(path.join(RUNTIME, 'config.json'), 'utf8').replace(/^\uFEFF/, ''));
  if (!path.isAbsolute(c.codexPath) || !fs.existsSync(c.codexPath)) throw new Error('Configured Codex executable is missing. Run setup again.');
  if (!c.workspaces?.length || c.workspaces.some(w => !path.isAbsolute(w))) throw new Error('Configure absolute workspace paths.');
  if (!['127.0.0.1', '::1'].includes(c.backendHost)) throw new Error('The Codex transport must remain on loopback.');
  if (!['127.0.0.1', '::1'].includes(c.webHost) && !c.allowLan) throw new Error('Non-loopback HTTP requires explicit allowLan configuration.');
  for (const p of [c.webPort, c.backendPort]) if (!Number.isInteger(p) || p < 1024 || p > 65535) throw new Error('Invalid port.');
  return c;
}

export function secrets() {
  return {
    backendToken: fs.readFileSync(path.join(RUNTIME, 'backend-token'), 'utf8').trim(),
    accessToken: fs.readFileSync(path.join(RUNTIME, 'access-token'), 'utf8').trim()
  };
}

export function safeEnv() {
  const e = { ...process.env };
  delete e.NODE_TLS_REJECT_UNAUTHORIZED;
  return e;
}

export function backendUrl(c) { return `ws://${c.backendHost === '::1' ? '[::1]' : c.backendHost}:${c.backendPort}`; }
export function webUrl(c) { return `http://${c.webHost === '::1' ? '[::1]' : c.webHost}:${c.webPort}`; }
export const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

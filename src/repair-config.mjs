import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {validateConfig, checkExistingCredentials} from './config.mjs';

// Repair only the named setting. Do not regenerate credentials or run installers.
export function repairCodex(sourceRoot, executable) {
  let root = sourceRoot;
  const redirect = path.join(sourceRoot, 'runtime', 'installed-location.json');
  if (fs.existsSync(redirect)) {
    let target;
    try { target = JSON.parse(fs.readFileSync(redirect, 'utf8')).root; } catch { throw Error('Installation location is damaged. Check the active installation before repairing.'); }
    if (typeof target !== 'string' || !path.isAbsolute(target) || !fs.existsSync(path.join(target, 'runtime', 'installation.json'))) throw Error('The active managed installation cannot be verified. No configuration was changed.');
    root = target;
  }
  const runtime = path.join(root, 'runtime'), file = path.join(runtime, 'config.json');
  let config, original;
  try { original = fs.readFileSync(file, 'utf8'); config = JSON.parse(original.replace(/^\uFEFF/, '')); } catch { throw Error('Existing configuration is missing or damaged. Restore it before repairing its Codex path.'); }
  checkExistingCredentials(runtime);
  const next = validateConfig({...config, codexPath:path.resolve(executable)});
  const temporary = `${file}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(next, null, 2), {flag:'wx', mode:0o600});
    if (fs.readFileSync(file, 'utf8') !== original) throw Error('Configuration changed during repair. No replacement was made; retry after reviewing the current settings.');
    fs.renameSync(temporary, file);
  } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
  return next;
}

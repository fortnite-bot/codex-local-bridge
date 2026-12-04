import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { validateConfig, secrets, runtimeDirectory } from './config.mjs';

// Repair only the named setting. Do not regenerate credentials or run installers.
export function repairCodex(sourceRoot, executable) {
  let root = sourceRoot;
  const redirect = path.join(sourceRoot, 'runtime', 'installed-location.json');
  if (fs.existsSync(redirect)) {
    let target;
    try {
      target = JSON.parse(fs.readFileSync(redirect, 'utf8')).root;
    } catch {
      throw Error(
        'Installation location is damaged. Check the active installation before repairing.'
      );
    }
    if (
      typeof target !== 'string' ||
      !path.isAbsolute(target) ||
      !fs.existsSync(path.join(target, 'runtime', 'installation.json'))
    )
      throw Error(
        'The active managed installation cannot be verified. No configuration was changed.'
      );
    try {
      const marker = JSON.parse(
        fs
          .readFileSync(path.join(target, 'runtime', 'installation.json'), 'utf8')
          .replace(/^\uFEFF/, '')
      );
      const expected = fs.realpathSync(target),
        recorded = typeof marker.root === 'string' && fs.realpathSync(marker.root);
      if (
        !recorded ||
        (process.platform === 'win32'
          ? recorded.toLowerCase() !== expected.toLowerCase()
          : recorded !== expected)
      )
        throw Error('Mismatched installation');
    } catch {
      throw Error(
        'The active managed installation cannot be verified. No configuration was changed.'
      );
    }
    root = target;
  }
  const runtime = runtimeDirectory(root),
    file = path.join(runtime, 'config.json');
  let config, original;
  try {
    original = fs.readFileSync(file, 'utf8');
    config = JSON.parse(original.replace(/^\uFEFF/, ''));
  } catch {
    throw Error(
      'Existing configuration is missing or damaged. Restore it before repairing its Codex path.'
    );
  }
  secrets(runtime);
  if (!path.isAbsolute(executable)) throw Error('Provide an absolute replacement executable path.');
  const next = validateConfig({ ...config, codexPath: path.resolve(executable) });
  const temporary = `${file}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(next, null, 2), { flag: 'wx', mode: 0o600 });
    if (fs.readFileSync(file, 'utf8') !== original)
      throw Error(
        'Configuration changed during repair. No replacement was made; retry after reviewing the current settings.'
      );
    fs.renameSync(temporary, file);
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
  return next;
}

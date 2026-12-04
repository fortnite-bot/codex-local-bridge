import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  isProtected,
  isProtectedJournal,
  readProtectedFile,
  writeProtectedFile
} from './protected-storage.mjs';
import { logMagic } from './protected-logging.mjs';

// Only non-operational artifacts in the Bridge runtime root. Never walk native
// editor/engine stores or reinterpret configuration/process-control records.
const operational = new Set([
  'config.json',
  'backend.json',
  'bridge.json',
  'guardian.json',
  'supervisor.json',
  'startup.json',
  'installation.json',
  'installed-location.json',
  'maintenance.json',
  // Installer/guardian metadata has no prompt content and is read before a
  // storage cipher exists. It must remain available to owned lifecycle tools.
  'lifecycle.json',
  'guardian-owner.json',
  'web-owner.json',
  'owned-resources.json',
  'owned-route.json',
  'pending-update.json',
  'removal-plan.json',
  'uninstalled.json',
  'editor-override.json',
  'backend.log',
  'supervisor.log',
  'guardian.log',
  'web.log',
  'web.log.1',
  'web.log.previous',
  'bridge.log',
  'bridge.log.1',
  'bridge.log.previous',
  'restore-review.json',
  'storage-policy.json'
]);
export function protectDiagnostics(runtime, cipher) {
  let protectedCount = 0;
  for (const name of [
    'web.log',
    'web.log.1',
    'web.log.previous',
    'bridge.log',
    'bridge.log.1',
    'bridge.log.previous'
  ]) {
    const file = path.join(runtime, name);
    if (!fs.existsSync(file)) continue;
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink()) throw Error('Invalid diagnostic file.');
    if (!stat.size) continue;
    const bytes = fs.readFileSync(file),
      archive = file + '.' + crypto.randomUUID() + '.cbe';
    writeProtectedFile(archive, bytes, cipher, { exclusive: true });
    if (!readProtectedFile(archive, cipher).equals(bytes))
      throw Error('Diagnostic archive verification failed.');
    // Keep an inherited stdout handle valid. New server diagnostics use the
    // protected logger; upstream backend logs retain their upstream lifecycle.
    fs.truncateSync(file, 0);
    protectedCount++;
  }
  for (const entry of fs.readdirSync(runtime, { withFileTypes: true })) {
    if (!entry.isFile() || entry.isSymbolicLink() || operational.has(entry.name)) continue;
    if (
      !/\.(?:json|jsonl|txt|md|log|png|jpe?g|webp|mjs|cjs|ps1|py)$|^(?:schedules\.|receipts\.).*\.(?:tmp|compact)$/.test(
        entry.name
      )
    )
      continue;
    if (
      [
        'schedules.json',
        'receipts.jsonl',
        'native-owners.json',
        'scheduled-editor-starts.json',
        'phone-read-events.jsonl'
      ].includes(entry.name)
    )
      continue;
    const file = path.join(runtime, entry.name),
      bytes = fs.readFileSync(file);
    if (isProtected(bytes) || isProtectedJournal(bytes) || bytes.subarray(0, 8).equals(logMagic))
      continue;
    writeProtectedFile(file, bytes, cipher);
    if (!readProtectedFile(file, cipher).equals(bytes))
      throw Error('Diagnostic storage verification failed.');
    protectedCount++;
  }
  return { protectedCount };
}

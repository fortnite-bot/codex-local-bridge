import fs from 'node:fs/promises';
import path from 'node:path';
import { diagnosticBudgets } from './protected-logging.mjs';

export const runtimeBudgets = Object.freeze({
  uploads: 512 * 1024 ** 2,
  backups: 2 * 1024 ** 3,
  diagnostics: 16 * 1024 ** 2,
  state: 256 * 1024 ** 2,
  other: 256 * 1024 ** 2
});
const stateNames = new Set([
  'receipts.jsonl',
  'schedules.json',
  'devices.json',
  'device-audit.jsonl',
  'supervisors.json',
  'drafts.json'
]);

// Metadata only, bounded traversal; reports never contain private paths or names.
// Budgets warn rather than deleting delivery identities or referenced media.
export async function runtimeStorageUsage(runtime, { maxEntries = 20000, maxDepth = 8 } = {}) {
  if (
    !Number.isSafeInteger(maxEntries) ||
    maxEntries < 1 ||
    maxEntries > 100000 ||
    !Number.isSafeInteger(maxDepth) ||
    maxDepth < 0 ||
    maxDepth > 16
  )
    throw Error('Invalid storage inspection limits.');
  const categories = Object.fromEntries(
    Object.entries(runtimeBudgets).map(([name, budgetBytes]) => [
      name,
      { bytes: 0, files: 0, budgetBytes, overBudget: false }
    ])
  );
  let entries = 0,
    incomplete = false,
    skipped = 0;
  let root;
  try {
    root = await fs.realpath(runtime);
  } catch {
    throw Error('Storage inspection is unavailable. Check the installation data directory.');
  }
  async function walk(directory, relative = '', depth = 0) {
    let handle;
    try {
      handle = await fs.opendir(directory);
    } catch {
      incomplete = true;
      return;
    }
    try {
      for await (const entry of handle) {
        if (++entries > maxEntries) {
          incomplete = true;
          break;
        }
        const file = path.join(directory, entry.name),
          rel = relative ? relative + '/' + entry.name : entry.name;
        let stat;
        try {
          stat = await fs.lstat(file);
        } catch {
          incomplete = true;
          continue;
        }
        if (stat.isSymbolicLink()) {
          skipped++;
          continue;
        }
        if (stat.isDirectory()) {
          if (depth >= maxDepth) {
            incomplete = true;
            continue;
          }
          await walk(file, rel, depth + 1);
          if (entries > maxEntries) break;
          continue;
        }
        if (!stat.isFile()) {
          skipped++;
          continue;
        }
        const group = rel.startsWith('uploads/')
          ? 'uploads'
          : rel.startsWith('backups/')
            ? 'backups'
            : Object.hasOwn(diagnosticBudgets, rel) ||
                /^(?:web|bridge|guardian|supervisor|backend)\.log(?:\.|$)/.test(rel)
              ? 'diagnostics'
              : stateNames.has(rel) ||
                  rel.startsWith('drafts/') ||
                  /^supervisor-request-[a-f0-9-]{36}\.cbe$/.test(rel)
                ? 'state'
                : 'other';
        categories[group].bytes += stat.size;
        categories[group].files++;
      }
    } catch {
      incomplete = true;
    }
  }
  await walk(root);
  for (const category of Object.values(categories))
    category.overBudget = category.bytes > category.budgetBytes;
  return {
    categories,
    totalBytes: Object.values(categories).reduce((sum, value) => sum + value.bytes, 0),
    incomplete,
    skipped,
    inspectedAt: new Date().toISOString()
  };
}

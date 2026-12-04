import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { StorageCipher, isProtected, readProtectedFile } from '../src/protected-storage.mjs';
import { protectDiagnostics } from '../src/diagnostic-storage.mjs';
import { jsonFile } from '../src/install-files.mjs';

test('diagnostic migration preserves installer control records across web restarts', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-install-metadata-'));
  t.after(async () => {
    const resolved = await fs.realpath(root), parent = await fs.realpath(os.tmpdir());
    if (path.dirname(resolved) !== parent || !path.basename(resolved).startsWith('bridge-install-metadata-'))
      throw Error('Unexpected installer metadata fixture root');
    await fs.rm(resolved, { recursive: true, force: true });
  });
  const names = ['lifecycle.json', 'guardian-owner.json', 'web-owner.json', 'owned-resources.json', 'owned-route.json', 'pending-update.json', 'removal-plan.json', 'uninstalled.json', 'editor-override.json'];
  const bytes = JSON.stringify({ format: 1, desired: 'stopped', synthetic: true }) + '\n';
  for (const name of names) await fs.writeFile(path.join(root, name), bytes);
  const diagnostic = Buffer.from('synthetic diagnostic content');
  await fs.writeFile(path.join(root, 'unrecognized-report.json'), diagnostic);
  const cipher = new StorageCipher(crypto.randomBytes(32));
  protectDiagnostics(root, cipher);
  protectDiagnostics(root, cipher);
  for (const name of names) {
    assert.equal(await fs.readFile(path.join(root, name), 'utf8'), bytes);
    assert.equal((await jsonFile(path.join(root, name))).desired, 'stopped');
  }
  assert.ok(isProtected(await fs.readFile(path.join(root, 'unrecognized-report.json'))));
  assert.deepEqual(readProtectedFile(path.join(root, 'unrecognized-report.json'), cipher), diagnostic);
});

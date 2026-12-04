import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { collectWindowsRelease } from '../scripts/collect-windows-release.mjs';
test('release collection binds exact committed installer bytes to source and refuses validation or foreign builds', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-release-collection-'));
  t.after(async () => {
    const real = await fs.realpath(root);
    if (path.dirname(real) !== await fs.realpath(os.tmpdir()) || !path.basename(real).startsWith('bridge-release-collection-')) throw Error('Unexpected release fixture');
    await fs.rm(real, { recursive: true, force: true });
  });
  const from = path.join(root, 'from'), out = path.join(root, 'out');
  await fs.mkdir(from); await fs.mkdir(out);
  const version = '0.5.0-alpha.1', sourceCommit = 'a'.repeat(40), bytes = Buffer.from('synthetic executable'),
    name = `CodexBridge-${version}-win-x64-Setup.exe`, sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
  const descriptor = { format: 1, version, sourceCommit, sourceState: 'committed', validationOnly: false, platform: 'win32', arch: 'x64', signing: 'unsigned', payloadManifestSha256: 'b'.repeat(64), installer: { name, sha256, bytes: bytes.length } };
  const write = value => fs.writeFile(path.join(from, 'windows-release.json'), JSON.stringify(value));
  await fs.writeFile(path.join(out, 'release-manifest.json'), JSON.stringify({ version, sourceCommit }));
  await fs.writeFile(path.join(out, 'SHA256SUMS'), 'source checksums\n');
  await fs.writeFile(path.join(from, name), bytes);
  for (const change of [{ validationOnly: true }, { sourceState: 'uncommitted-validation' }, { sourceCommit: 'c'.repeat(40) }, { version: '0.5.0-alpha.2' }, { installer: { ...descriptor.installer, name: '../outside.exe' } }, { installer: { ...descriptor.installer, sha256: '0'.repeat(64) } }]) {
    await write({ ...descriptor, ...change });
    await assert.rejects(collectWindowsRelease(from, out));
    assert.deepEqual((await fs.readdir(out)).sort(), ['SHA256SUMS', 'release-manifest.json']);
  }
  await write(descriptor);
  await collectWindowsRelease(from, out);
  assert.deepEqual(await fs.readFile(path.join(out, name)), bytes);
  assert.match(await fs.readFile(path.join(out, 'SHA256SUMS'), 'utf8'), new RegExp(sha256));
  await assert.rejects(collectWindowsRelease(from, out), /already collected/);
});

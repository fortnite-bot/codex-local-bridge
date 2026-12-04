import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { readInstallation, verifyPayload } from './installation-payload.mjs';
import { atomicJson } from './install-files.mjs';
const hash = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
// A removal plan contains only application file names/digests, never receipts,
// prompt contents, device IDs or a recursive request to delete an arbitrary root.
export async function planOwnedRemoval(root, resources, { deleteData = false, parents = [] } = {}) {
  const state = await readInstallation(root),
    records = [
      state.active,
      state.previous,
      ...(state.staged || []),
      state.transaction?.candidate
    ].filter(Boolean),
    files = [];
  for (const record of new Map(records.map((record) => [record.id, record])).values()) {
    const payload = path.join(root, 'versions', record.id),
      manifestFile = path.join(payload, 'payload-manifest.json');
    const info = await fs.lstat(manifestFile);
    if (!info.isFile() || info.isSymbolicLink() || info.size > 8 * 1024 * 1024)
      throw Error('The removal manifest cannot be verified.');
    const bytes = await fs.readFile(manifestFile);
    if (hash(bytes) !== record.manifest) throw Error('The removal manifest digest changed.');
    const manifest = JSON.parse(bytes);
    if (manifest.format !== 1 || !Array.isArray(manifest.files))
      throw Error('Unsupported removal manifest.');
    for (const entry of manifest.files)
      if (
        typeof entry.name !== 'string' ||
        entry.name.includes(':') ||
        entry.name.includes('\\') ||
        entry.name.split('/').some((part) => !part || part === '..' || part === '.') ||
        typeof entry.sha256 !== 'string' ||
        !/^[a-f0-9]{64}$/.test(entry.sha256)
      )
        throw Error('Unsafe removal inventory.');
    for (const entry of manifest.files)
      files.push({ name: 'versions/' + record.id + '/' + entry.name, sha256: entry.sha256 });
    files.push({
      name: 'versions/' + record.id + '/payload-manifest.json',
      sha256: record.manifest
    });
  }
  if (resources.bootstrapHash) files.push({ name: 'Bridge.exe', sha256: resources.bootstrapHash });
  files.push({
    name: 'installation.json',
    sha256: hash(await fs.readFile(path.join(root, 'installation.json')))
  });
  const plan = {
    format: 1,
    installationId: state.id,
    deleteData,
    parents: parents.map((item) => ({ pid: item.pid, creation: item.creation })),
    files
  };
  await atomicJson(path.join(root, 'data/removal-plan.json'), plan);
  return plan;
}

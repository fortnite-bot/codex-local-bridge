import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { createStateBackup, verifyStateBackup } from './state-backup.mjs';
import {
  readProtectedFile,
  isProtected,
  isProtectedJournal,
  writeProtectedFile
} from './protected-storage.mjs';

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
async function exists(file) {
  try {
    await fs.access(file);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}
async function removeOwned(directory, parent) {
  const actual = await fs.realpath(directory);
  if (
    path.dirname(actual) !== (await fs.realpath(parent)) ||
    (await fs.lstat(directory)).isSymbolicLink()
  )
    throw Error('Unexpected migration cleanup path.');
  await fs.rm(actual, { recursive: true });
}

// Completed originals stay intact until a fully verified encrypted replacement
// exists. A recovery directory makes the two directory renames resumable.
export async function protectStateBackups(runtime, cipher) {
  const root = path.join(runtime, 'backups');
  if (!(await exists(root))) return { migrated: 0, partials: 0 };
  if ((await fs.lstat(root)).isSymbolicLink()) throw Error('Invalid backup storage.');
  const keyFile = path.join(runtime, 'schedule-signing-key.pem');
  const publicKey = crypto
    .createPublicKey(readProtectedFile(keyFile, cipher))
    .export({ format: 'pem', type: 'spki' })
    .toString();
  const transactions = path.join(root, '.encryption-migration');
  await fs.mkdir(transactions, { recursive: true, mode: 0o700 });
  if ((await fs.lstat(transactions)).isSymbolicLink()) throw Error('Invalid migration storage.');
  for (const id of await fs.readdir(transactions)) {
    if (!uuid.test(id)) throw Error('Unexpected backup migration state.');
    const tx = path.join(transactions, id),
      original = path.join(tx, 'original'),
      prepared = path.join(tx, id),
      target = path.join(root, id);
    if ((await fs.lstat(tx)).isSymbolicLink() || !(await fs.lstat(tx)).isDirectory())
      throw Error('Invalid backup migration transaction.');
    if (await exists(original)) {
      if (!(await exists(target)) && (await exists(prepared))) {
        await verifyStateBackup(prepared, publicKey, { cipher });
        await fs.rename(prepared, target);
      }
      if (await exists(target)) {
        const verified = await verifyStateBackup(target, publicKey, { cipher });
        if (!verified.protection) throw Error('Migration target is not protected.');
        await removeOwned(original, tx);
      } else {
        await fs.rename(original, target);
        throw Error('Interrupted backup migration recovered its original. Run maintenance again.');
      }
    }
    if (await exists(target)) {
      const current = await verifyStateBackup(target, publicKey, { cipher });
      if (current.protection) await removeOwned(tx, transactions);
      else if (await exists(tx)) await removeOwned(tx, transactions);
    }
  }
  let migrated = 0,
    partials = 0;
  for (const id of await fs.readdir(root)) {
    if (uuid.test(id)) {
      const target = path.join(root, id),
        old = await verifyStateBackup(target, publicKey, { cipher });
      if (old.protection) continue;
      const tx = path.join(transactions, id);
      await fs.mkdir(tx, { mode: 0o700 });
      const prior = await fs.readFile(path.join(target, 'manifest.json'));
      await createStateBackup(target, {
        version: old.version,
        createdAt: old.createdAt,
        purpose: old.purpose || 'manual',
        cipher,
        destinationRoot: tx,
        backupId: id,
        keySource: path.join(runtime, 'storage-key.dpapi'),
        priorManifest: prior,
        encryptedFrom: {
          backupId: id,
          manifestSha256: crypto.createHash('sha256').update(prior).digest('hex')
        }
      });
      await verifyStateBackup(path.join(tx, id), publicKey, { cipher });
      await fs.rename(target, path.join(tx, 'original'));
      await fs.rename(path.join(tx, id), target);
      await verifyStateBackup(target, publicKey, { cipher });
      await removeOwned(path.join(tx, 'original'), tx);
      await removeOwned(tx, transactions);
      migrated++;
    } else if (/^[a-f0-9-]{36}\.partial$/.test(id)) {
      const partial = path.join(root, id);
      if (!(await fs.lstat(partial)).isDirectory() || (await fs.lstat(partial)).isSymbolicLink())
        throw Error('Invalid partial backup.');
      const protect = async (directory) => {
        for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
          const file = path.join(directory, entry.name);
          if (entry.isSymbolicLink()) throw Error('Invalid partial backup link.');
          if (entry.isDirectory()) await protect(file);
          else if (entry.isFile()) {
            const bytes = await fs.readFile(file);
            if (
              !isProtected(bytes) &&
              !isProtectedJournal(bytes) &&
              entry.name !== 'storage-key.dpapi'
            )
              writeProtectedFile(file, bytes, cipher);
          }
        }
      };
      await protect(partial);
      partials++;
    }
  }
  return { migrated, partials };
}

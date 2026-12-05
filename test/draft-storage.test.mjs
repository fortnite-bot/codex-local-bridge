import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { BridgeDrafts } from '../src/editor-drafts.mjs';
import {
  StorageCipher,
  loadStorageCipher,
  installRecoveredKey,
  protectedDraftFiles,
  readProtectedFile,
  writeProtectedFile
} from '../src/protected-storage.mjs';
import { openPromptStorage } from '../src/prompt-storage.mjs';
import { Journal } from '../src/journal.mjs';
import { ScheduleStore } from '../src/schedule-integrity.mjs';
import { StateMaintenance } from '../src/state-maintenance.mjs';
import { createStateBackup, verifyStateBackup, restoreStateBackup } from '../src/state-backup.mjs';

const text = 'SYNTHETIC_DRAFT_BACKUP_732619';
function fixture(t) {
  const runtime = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-draft-storage-'));
  t.after(() => {
    const actual = fs.realpathSync(runtime);
    assert.equal(path.dirname(actual), fs.realpathSync(os.tmpdir()));
    assert.ok(path.basename(actual).startsWith('bridge-draft-storage-'));
    fs.rmSync(actual, { recursive: true, force: true });
  });
  const wrapper = new StorageCipher(crypto.randomBytes(32));
  const protect = (bytes, { decrypt = false } = {}) =>
    decrypt ? wrapper.open(bytes, 'synthetic-wrap') : wrapper.seal(bytes, 'synthetic-wrap');
  const cipher = loadStorageCipher(runtime, { create: true, protect });
  const store = new BridgeDrafts({ runtime, cipher });
  return { runtime, cipher, protect, store };
}
const body = (extra = {}) => ({ text, attachments: [], expectedRevision: null, ...extra });
async function operational(f) {
  fs.writeFileSync(path.join(f.runtime, 'config.json'), '{}');
  for (const name of ['access-token', 'backend-token'])
    fs.writeFileSync(path.join(f.runtime, name), crypto.randomBytes(32).toString('base64url'));
  const journal = new Journal(path.join(f.runtime, 'receipts.jsonl'), {
    cipher: f.cipher,
    autoCompact: false
  });
  await journal.run('synthetic_backup_seed', 'fixture', {}, async () => ({ ok: true }));
  const storage = new ScheduleStore(
    path.join(f.runtime, 'schedules.json'),
    path.join(f.runtime, 'schedule-signing-key.pem'),
    { cipher: f.cipher }
  );
  storage.read();
  storage.write({ jobs: [] });
  const scheduler = { started: false, storage, stop() {}, whenIdle: () => Promise.resolve() };
  return { journal, storage, scheduler };
}

test('draft-only state prevents a replacement key and authenticates recovery against every draft', async (t) => {
  const f = fixture(t);
  await f.store.save('synthetic_chat', body());
  await f.store.save('second_chat', body());
  const files = protectedDraftFiles(f.runtime),
    key = path.join(f.runtime, 'storage-key.dpapi');
  assert.equal(files.length, 2);
  for (const file of files) assert.equal(fs.readFileSync(file).includes(Buffer.from(text)), false);
  fs.unlinkSync(key);
  assert.throws(
    () => loadStorageCipher(f.runtime, { create: true, protect: f.protect }),
    /original storage key is missing/
  );
  assert.equal(fs.existsSync(key), false);
  assert.throws(
    () =>
      installRecoveredKey(f.runtime, new StorageCipher(crypto.randomBytes(32)), {
        protect: f.protect
      }),
    /authentication/
  );
  assert.equal(fs.existsSync(key), false);
  const original = fs.readFileSync(files[1]),
    corrupt = Buffer.from(original);
  corrupt[corrupt.length - 1] ^= 1;
  fs.writeFileSync(files[1], corrupt);
  assert.throws(
    () => installRecoveredKey(f.runtime, f.cipher, { protect: f.protect }),
    /authentication/
  );
  assert.equal(fs.existsSync(key), false);
  fs.writeFileSync(files[1], original);
  installRecoveredKey(f.runtime, f.cipher, { protect: f.protect });
  assert.equal(
    new BridgeDrafts({
      runtime: f.runtime,
      cipher: loadStorageCipher(f.runtime, { protect: f.protect })
    }).read('synthetic_chat').draft.text,
    text
  );
});

test('startup authenticates draft records and refuses plaintext, unknown entries and linked directories', async (t) => {
  const f = fixture(t);
  await f.store.save('synthetic_chat', body());
  const file = f.store.file('synthetic_chat'),
    original = fs.readFileSync(file);
  fs.writeFileSync(file, JSON.stringify({ text }));
  await assert.rejects(openPromptStorage(f.runtime, { cipher: f.cipher }), /Plaintext draft/);
  assert.equal(fs.existsSync(path.join(f.runtime, 'storage-policy.json')), false);
  fs.writeFileSync(file, original);
  const unknown = path.join(f.runtime, 'drafts', 'unknown.cbe');
  fs.writeFileSync(unknown, original);
  await assert.rejects(openPromptStorage(f.runtime, { cipher: f.cipher }), /Unrecognized draft/);
  fs.unlinkSync(unknown);
  fs.renameSync(path.join(f.runtime, 'drafts'), path.join(f.runtime, 'saved-drafts'));
  fs.symlinkSync(path.join(f.runtime, 'saved-drafts'), path.join(f.runtime, 'drafts'), 'junction');
  assert.throws(() => protectedDraftFiles(f.runtime), /Invalid draft storage directory/);
  fs.unlinkSync(path.join(f.runtime, 'drafts'));
  fs.renameSync(path.join(f.runtime, 'saved-drafts'), path.join(f.runtime, 'drafts'));
  await openPromptStorage(f.runtime, { cipher: f.cipher });
  assert.equal(f.store.read('synthetic_chat').draft.text, text);
  const noKey = new BridgeDrafts({ runtime: f.runtime });
  assert.throws(() => noKey.save('new_chat', body()), /Protected draft storage/);
});

test('signed protected backups inventory and restore draft revisions and attachment identities exactly', async (t) => {
  const f = fixture(t),
    { storage } = await operational(f),
    photo = crypto.randomUUID();
  fs.mkdirSync(path.join(f.runtime, 'uploads'));
  writeProtectedFile(
    path.join(f.runtime, 'uploads', photo),
    Buffer.from('SYNTHETIC_IMAGE_BYTES'),
    f.cipher
  );
  const saved = await f.store.save('synthetic_chat', body({ attachments: [photo] }));
  const result = await createStateBackup(f.runtime, { cipher: f.cipher, version: 'synthetic' }),
    backup = path.join(f.runtime, 'backups', result.backupId);
  const manifest = await verifyStateBackup(backup, storage.publicKey, { cipher: f.cipher });
  const name = 'drafts/' + path.basename(f.store.file('synthetic_chat'));
  assert.ok(manifest.files.some((entry) => entry.name === name));
  const restored = path.join(f.runtime, 'restored');
  await restoreStateBackup(backup, restored, storage.publicKey, { cipher: f.cipher });
  assert.deepEqual(
    new BridgeDrafts({ runtime: restored, cipher: f.cipher }).read('synthetic_chat').draft,
    saved.draft
  );
  assert.deepEqual(
    readProtectedFile(path.join(restored, 'uploads', photo), f.cipher),
    Buffer.from('SYNTHETIC_IMAGE_BYTES')
  );
  fs.writeFileSync(path.join(backup, 'drafts', 'unexpected.cbe'), 'SYNTHETIC');
  const rejected = path.join(f.runtime, 'rejected');
  await assert.rejects(
    restoreStateBackup(backup, rejected, storage.publicKey, { cipher: f.cipher }),
    /Unrecognized draft/
  );
  assert.equal(fs.existsSync(rejected), false);
  fs.unlinkSync(path.join(backup, 'drafts', 'unexpected.cbe'));
  const file = path.join(backup, name),
    bytes = fs.readFileSync(file);
  bytes[bytes.length - 1] ^= 1;
  fs.writeFileSync(file, bytes);
  await assert.rejects(
    verifyStateBackup(backup, storage.publicKey, { cipher: f.cipher }),
    /integrity/
  );
});

test('backup drains source native compare-and-set and the enclosing browser audit after service replacement', async (t) => {
  const f = fixture(t),
    { journal, storage, scheduler } = await operational(f),
    sourceWrites = new Set(),
    browserMutations = new Set();
  let releaseNative, releaseAudit, enteredNative;
  const entered = new Promise((resolve) => (enteredNative = resolve));
  let nativeRevision = 'synthetic-native-revision',
    nativeCalls = 0;
  const native = {
    read: () => ({ revision: nativeRevision }),
    compareAndSet: async () => {
      nativeCalls++;
      enteredNative();
      await new Promise((resolve) => (releaseNative = resolve));
      nativeRevision = 'synthetic-native-next';
      return { applied: true, revision: nativeRevision };
    }
  };
  let service = {
    queueOperations: new Map(),
    waitingQueues: new Set(),
    queues: {},
    advanceQueue() {}
  };
  const maintenance = new StateMaintenance({
    ...f,
    journal,
    scheduler,
    service: () => service,
    version: 'synthetic',
    pendingPromptWrites: () => [...sourceWrites],
    pendingBackground: () => [...browserMutations]
  });
  const store = new BridgeDrafts({
    ...f,
    native,
    pendingWrites: sourceWrites,
    isMaintenance: () => maintenance.busy
  });
  const writing = store.save(
    'synthetic_chat',
    body({ nativeRevision: 'synthetic-native-revision' })
  );
  // Model the real dispatch boundary: the browser mutation includes post-journal audit.
  const outer = writing.then(() => new Promise((resolve) => (releaseAudit = resolve)));
  browserMutations.add(outer);
  outer.then(() => browserMutations.delete(outer));
  await entered;
  const localRevision = store.read('synthetic_chat').draft.revision;
  const newer = store.save(
    'synthetic_chat',
    body({
      text: 'SYNTHETIC_NEWER_DRAFT',
      expectedRevision: localRevision,
      nativeRevision: 'synthetic-native-revision'
    })
  );
  assert.equal(sourceWrites.size, 2);
  service = { queueOperations: new Map(), waitingQueues: new Set(), queues: {}, advanceQueue() {} };
  let finished = false;
  const backing = maintenance.run('synthetic_backup_request', 'backup').then((result) => {
    finished = true;
    return result;
  });
  await new Promise(setImmediate);
  assert.equal(finished, false);
  assert.equal(maintenance.busy, true);
  assert.throws(() => store.save('late_chat', body()), /maintenance/);
  releaseNative();
  await writing;
  await newer;
  await new Promise(setImmediate);
  assert.equal(sourceWrites.size, 0);
  assert.equal(finished, false);
  assert.equal(browserMutations.size, 1);
  releaseAudit();
  await outer;
  const result = await backing;
  assert.equal(finished, true);
  const backup = path.join(f.runtime, 'backups', result.backupId);
  await verifyStateBackup(backup, storage.publicKey, { cipher: f.cipher });
  const finalDraft = new BridgeDrafts({ runtime: backup, cipher: f.cipher }).read(
    'synthetic_chat'
  ).draft;
  assert.equal(finalDraft.text, 'SYNTHETIC_NEWER_DRAFT');
  assert.equal(finalDraft.nativeSync, 'conflict');
  assert.equal(nativeCalls, 1);
});

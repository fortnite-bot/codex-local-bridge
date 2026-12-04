import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {
  StorageCipher,
  loadStorageCipher,
  writeProtectedFile,
  readProtectedFile
} from '../src/protected-storage.mjs';
import { openPromptStorage } from '../src/prompt-storage.mjs';
import { writeReceiptSnapshot } from '../src/receipt-store.mjs';
import { Journal } from '../src/journal.mjs';
import { ScheduleStore } from '../src/schedule-integrity.mjs';
import { BridgeDrafts } from '../src/editor-drafts.mjs';
import { createStateBackup, verifyStateBackup, restoreStateBackup } from '../src/state-backup.mjs';
import { runtimeStorageUsage } from '../src/runtime-storage.mjs';
import { pruneWebBuilds } from '../src/web-build-retention.mjs';
import { prepareSupervisorRequest } from '../scripts/chat-supervisor.mjs';

test('accumulated encrypted state survives startup, cache cleanup, compaction and guarded restoration without replay', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-accumulated-'));
  t.after(() => {
    const real = fs.realpathSync(root);
    assert.equal(path.dirname(real), fs.realpathSync(os.tmpdir()));
    assert.ok(path.basename(real).startsWith('bridge-accumulated-'));
    fs.rmSync(real, { recursive: true, force: true });
  });
  const wrapper = new StorageCipher(crypto.randomBytes(32));
  const protect = (bytes, { decrypt = false } = {}) =>
    decrypt ? wrapper.open(bytes, 'synthetic-wrap') : wrapper.seal(bytes, 'synthetic-wrap');
  const runtime = path.join(root, 'data');
  fs.mkdirSync(runtime);
  const cipher = loadStorageCipher(runtime, { create: true, protect });
  const preparedBody = {
    threadId: 'synthetic_worker',
    text: 'SYNTHETIC_UNACKNOWLEDGED_FOLLOWUP',
    requestId: 'original_prepared_request_123'
  };
  const prepared = prepareSupervisorRequest(runtime, preparedBody, { cipher });
  fs.writeFileSync(path.join(runtime, 'config.json'), '{}');
  for (const name of ['access-token', 'backend-token'])
    fs.writeFileSync(path.join(runtime, name), crypto.randomBytes(32).toString('base64url'));
  const operation = 'send:synthetic',
    input = {},
    at = '2025-01-01T00:00:00.000Z';
  const fingerprint = crypto
    .createHash('sha256')
    .update(JSON.stringify([operation, input]))
    .digest('hex');
  const records = Array.from({ length: 2048 }, (_, ordinal) => ({
    id: 'accumulated_' + String(ordinal).padStart(16, '0'),
    fingerprint,
    operation,
    at,
    state: ordinal === 0 ? 'uncertain' : ordinal === 1 ? 'pending' : 'complete',
    ...(ordinal > 1 ? { result: { status: 'queued', ordinal } } : {})
  }));
  await writeReceiptSnapshot(path.join(runtime, 'receipts.jsonl'), records, { cipher });
  const images = new Map();
  fs.mkdirSync(path.join(runtime, 'uploads'));
  for (let n = 0; n < 128; n++) {
    const id = crypto.randomUUID(),
      bytes = Buffer.from('SYNTHETIC_PHOTO_' + n);
    images.set(id, bytes);
    writeProtectedFile(path.join(runtime, 'uploads', id), bytes, cipher);
  }
  const store = new BridgeDrafts({ runtime, cipher }),
    drafts = new Map();
  for (let n = 0; n < 32; n++) {
    const id = 'synthetic_chat_' + n;
    drafts.set(
      id,
      (
        await store.save(id, {
          text: 'SYNTHETIC_UNSENT_' + n,
          attachments: [[...images.keys()][n]],
          expectedRevision: null
        })
      ).draft
    );
  }
  const schedules = new ScheduleStore(
    path.join(runtime, 'schedules.json'),
    path.join(runtime, 'schedule-signing-key.pem'),
    { cipher }
  );
  schedules.read();
  schedules.write({ jobs: [] });
  const signedState = fs.readFileSync(path.join(runtime, 'schedules.json'));
  await openPromptStorage(runtime, { cipher });
  const journal = new Journal(path.join(runtime, 'receipts.jsonl'), { cipher, autoCompact: false });
  assert.deepEqual([...journal.entries.values()], records);
  await journal.compact();
  let submissions = 0;
  for (const record of records.slice(0, 3)) {
    if (record.state === 'complete')
      assert.deepEqual(
        await journal.run(record.id, operation, input, async () => ++submissions),
        record.result
      );
    else
      await assert.rejects(
        journal.run(record.id, operation, input, async () => ++submissions),
        (error) => error.code === 'delivery_unknown'
      );
  }
  assert.equal(submissions, 0);
  const cache = path.join(runtime, 'web-builds');
  fs.mkdirSync(cache);
  const now = 100 * 86400000;
  for (let n = 1; n <= 20; n++) {
    const directory = path.join(cache, n.toString(16).padStart(20, '0'));
    fs.mkdirSync(directory);
    fs.writeFileSync(path.join(directory, 'app.js'), 'synthetic asset');
    fs.utimesSync(
      directory,
      (now - (n + 31) * 86400000) / 1000,
      (now - (n + 31) * 86400000) / 1000
    );
  }
  assert.equal(pruneWebBuilds(cache, '00000000000000000014', ['app.js'], { now }).removed, 17);
  const usage = await runtimeStorageUsage(runtime, { maxDurationMs: 10000 });
  assert.equal(usage.incomplete, false);
  assert.equal(usage.categories.uploads.files, images.size);
  assert.equal(JSON.stringify(usage).includes('SYNTHETIC_UNSENT_'), false);
  assert.deepEqual(fs.readFileSync(path.join(runtime, 'schedules.json')), signedState);
  const backup = await createStateBackup(runtime, { cipher, version: 'synthetic-accumulated' });
  const directory = path.join(runtime, 'backups', backup.backupId);
  await verifyStateBackup(directory, schedules.publicKey, { cipher });
  const restored = path.join(root, 'restored');
  await restoreStateBackup(directory, restored, schedules.publicKey, { cipher });
  assert.deepEqual(
    JSON.parse(readProtectedFile(path.join(restored, path.basename(prepared.input)), cipher)),
    preparedBody
  );
  assert.equal(
    JSON.parse(fs.readFileSync(path.join(restored, 'config.json'))).restoreReviewRequired,
    true
  );
  const recovered = new Journal(path.join(restored, 'receipts.jsonl'), {
    cipher,
    autoCompact: false
  });
  assert.deepEqual([...recovered.entries.values()], records);
  for (const [id, bytes] of images)
    assert.deepEqual(readProtectedFile(path.join(restored, 'uploads', id), cipher), bytes);
  const recoveredDrafts = new BridgeDrafts({ runtime: restored, cipher });
  for (const [id, draft] of drafts) assert.deepEqual(recoveredDrafts.read(id).draft, draft);
  const savedInput = fs.readFileSync(prepared.input);
  fs.writeFileSync(prepared.input, 'SYNTHETIC_PLAINTEXT_DOWNGRADE');
  await assert.rejects(
    createStateBackup(runtime, { cipher, version: 'synthetic-accumulated' }),
    /Plaintext storage downgrade/
  );
  assert.equal(fs.readFileSync(prepared.input, 'utf8'), 'SYNTHETIC_PLAINTEXT_DOWNGRADE');
  fs.writeFileSync(prepared.input, savedInput);
});

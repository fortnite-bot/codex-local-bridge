import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { BridgeDrafts } from '../src/editor-drafts.mjs';
import { EditorLiveDrafts } from '../src/editor-live-drafts.mjs';
import { ComposerDrafts } from '../public/composer-drafts.js';
import { StorageCipher, readProtectedFile, writeProtectedFile } from '../src/protected-storage.mjs';

const firstEpoch = '11111111-2222-4333-8444-555555555555';
const nextEpoch = '66666666-7777-4888-8999-aaaaaaaaaaaa';
function fixture(t) {
  const runtime = fs.mkdtempSync(path.join(os.tmpdir(), 'native-draft-epoch-'));
  t.after(() => {
    const actual = fs.realpathSync(runtime);
    assert.equal(path.dirname(actual), fs.realpathSync(os.tmpdir()));
    assert.ok(path.basename(actual).startsWith('native-draft-epoch-'));
    fs.rmSync(actual, { recursive: true, force: true });
  });
  const state = {
    text: 'Synthetic unsent draft',
    revision: firstEpoch + ':1',
    file: path.join(runtime, 'profile', 'queued-follow-ups.json'),
    rich: false,
    images: false,
    canWrite: true,
    writes: 0
  };
  const port = {
    async draftSnapshot(threadId) {
      return {
        file: state.file,
        preservesNativeContext: true,
        draft: {
          threadId,
          text: state.text,
          revision: state.revision,
          hasRichContext: state.rich,
          hasAttachments: state.images,
          canWriteText: state.canWrite
        }
      };
    },
    async draftCompareAndSet(_threadId, body) {
      if (body.expectedRevision !== state.revision) return { applied: false, conflict: true };
      state.writes++;
      state.text = body.text;
      state.revision = state.revision.split(':')[0] + ':2';
      return { applied: true, conflict: false, revision: state.revision };
    }
  };
  const native = new EditorLiveDrafts({ mirror: { read: () => null }, hosts: () => port });
  const store = new BridgeDrafts({
    runtime,
    cipher: new StorageCipher(crypto.randomBytes(32)),
    native
  });
  return { runtime, state, native, store, port };
}
async function adopt(f) {
  const initial = await f.store.snapshot('thread');
  return f.store.save('thread', {
    intent: 'adopt-native',
    text: f.state.text,
    attachments: [],
    expectedRevision: null,
    nativeRevision: initial.nativeDraft.revision
  });
}

test('opening a previously synced phone draft after native reload can save the first edit without a false conflict', async (t) => {
  const f = fixture(t),
    adopted = await adopt(f);
  const encryptedBefore = fs.readFileSync(f.store.file('thread'));
  f.state.revision = nextEpoch + ':1';
  const current = await f.store.snapshot('thread');
  assert.equal(current.draft.nativeRevision, f.state.revision);
  assert.equal(current.draft.revision, adopted.draft.revision);
  assert.deepEqual(
    fs.readFileSync(f.store.file('thread')),
    encryptedBefore,
    'Reading the rebased metadata must not rewrite persisted state'
  );
  let composer = { text: '', attachments: [] };
  const ui = new ComposerDrafts({
    api: async (_url, body) => (body ? f.store.save('thread', body) : f.store.snapshot('thread')),
    capture: () => composer,
    restore: (value) => {
      composer = value;
    },
    notice() {}
  });
  await ui.open('thread');
  composer = { text: 'First phone edit after native reload', attachments: [] };
  ui.touch();
  await ui.leave('synthetic-request');
  assert.equal((await f.store.snapshot('thread')).draft.nativeSync, 'synced');
  assert.equal(f.state.text, composer.text);
  assert.equal(f.state.writes, 1);
});

test('changed native state, different profiles and unacknowledged Bridge records never rebase automatically', async (t) => {
  for (const kind of [
    'text',
    'rich',
    'images',
    'readonly',
    'profile',
    'uncertain',
    'unsynced',
    'bridge-image',
    'legacy',
    'same-epoch'
  ]) {
    await t.test(kind, async (t) => {
      const f = fixture(t),
        initial = await adopt(f);
      const saved = JSON.parse(readProtectedFile(f.store.file('thread'), f.store.cipher));
      assert.match(saved.nativeOwnerKey, /^[a-f0-9]{64}$/);
      f.state.revision = nextEpoch + ':1';
      if (kind === 'text') f.state.text = 'Another native edit';
      if (kind === 'rich') f.state.rich = true;
      if (kind === 'images') f.state.images = true;
      if (kind === 'readonly') f.state.canWrite = false;
      if (kind === 'profile')
        f.state.file = path.join(f.runtime, 'other-profile', 'queued-follow-ups.json');
      if (kind === 'uncertain') saved.nativeSync = 'uncertain';
      if (kind === 'unsynced') saved.nativeSync = 'unavailable';
      if (kind === 'bridge-image') saved.attachments = ['bbbbbbbb-cccc-4ddd-8eee-ffffffffffff'];
      if (kind === 'legacy') delete saved.nativeOwnerKey;
      if (kind === 'same-epoch') f.state.revision = firstEpoch + ':9';
      writeProtectedFile(
        f.store.file('thread'),
        Buffer.from(JSON.stringify(saved)),
        f.store.cipher
      );
      const before = fs.readFileSync(f.store.file('thread')),
        current = await f.store.snapshot('thread');
      assert.equal(current.draft.nativeRevision, initial.draft.nativeRevision);
      assert.equal(f.state.writes, 0);
      assert.deepEqual(fs.readFileSync(f.store.file('thread')), before);
      await f.store.save('thread', {
        text: 'Phone edit with stale native acknowledgement',
        attachments: [],
        expectedRevision: current.draft.revision,
        nativeRevision: current.draft.nativeRevision
      });
      assert.equal(
        f.state.writes,
        0,
        'Rejected epoch recovery must not authorize a subsequent stale native write'
      );
    });
  }
});

test('owner identity comes from the authenticated server profile and is recorded after an exact acknowledged save', async (t) => {
  const f = fixture(t),
    initial = await f.store.snapshot('thread');
  assert.match(initial.nativeOwnerKey, /^[a-f0-9]{64}$/);
  assert.equal(JSON.stringify(initial).includes(f.state.file), false);
  const saved = await f.store.save('thread', {
    text: 'Confirmed native edit',
    attachments: [],
    expectedRevision: null,
    nativeRevision: initial.nativeDraft.revision,
    nativeOwnerKey: '0'.repeat(64)
  });
  assert.equal(saved.draft.nativeSync, 'synced');
  assert.equal(saved.draft.nativeOwnerKey, initial.nativeOwnerKey);
  assert.notEqual(saved.draft.nativeOwnerKey, '0'.repeat(64));
  f.state.revision = nextEpoch + ':1';
  assert.equal((await f.store.snapshot('thread')).draft.nativeRevision, f.state.revision);
});

test('a browser-supplied owner key cannot bind an unavailable draft to a native profile', async (t) => {
  const f = fixture(t),
    initial = await f.store.snapshot('thread');
  f.state.canWrite = false;
  const saved = await f.store.save('thread', {
    text: f.state.text,
    attachments: [],
    expectedRevision: null,
    nativeRevision: initial.nativeDraft.revision,
    nativeOwnerKey: initial.nativeOwnerKey
  });
  assert.equal(saved.draft.nativeOwnerKey, undefined);
  f.state.canWrite = true;
  f.state.revision = nextEpoch + ':1';
  assert.equal((await f.store.snapshot('thread')).draft.nativeRevision, firstEpoch + ':1');
});

test('a profile switch after a native acknowledgement cannot stamp the old owner onto the new profile', async (t) => {
  const f = fixture(t),
    initial = await f.store.snapshot('thread'),
    write = f.port.draftCompareAndSet;
  f.port.draftCompareAndSet = async (...args) => {
    const reply = await write(...args);
    f.state.file = path.join(f.runtime, 'different-profile', 'queued-follow-ups.json');
    return reply;
  };
  const saved = await f.store.save('thread', {
    text: 'Acknowledged edit',
    attachments: [],
    expectedRevision: null,
    nativeRevision: initial.nativeDraft.revision
  });
  assert.equal(saved.draft.nativeSync, 'synced');
  assert.equal(saved.draft.nativeOwnerKey, undefined);
  assert.equal(f.state.writes, 1);
});

test('native text changed after acknowledgement cannot establish a fresh owner binding', async (t) => {
  const f = fixture(t),
    initial = await f.store.snapshot('thread'),
    write = f.port.draftCompareAndSet;
  f.port.draftCompareAndSet = async (...args) => {
    const reply = await write(...args);
    f.state.text = 'Newer native edit after the confirmed write';
    return reply;
  };
  const saved = await f.store.save('thread', {
    text: 'Acknowledged phone edit',
    attachments: [],
    expectedRevision: null,
    nativeRevision: initial.nativeDraft.revision
  });
  assert.equal(saved.draft.nativeOwnerKey, undefined);
  assert.equal(saved.draft.text, 'Acknowledged phone edit');
  assert.equal(saved.nativeDraft.text, 'Newer native edit after the confirmed write');
  assert.equal(f.state.writes, 1);
});

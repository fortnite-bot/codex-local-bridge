import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EditorLiveDrafts } from '../src/editor-live-drafts.mjs';
import { BridgeDrafts } from '../src/editor-drafts.mjs';
import { StorageCipher, isProtected } from '../src/protected-storage.mjs';
import { ComposerDrafts } from '../public/composer-drafts.js';

const thread = '11111111-2222-4333-8444-555555555555';
const mirror = () => ({
  text: 'Saved native caption',
  revision: 'saved-before-buffer',
  hasRichContext: false,
  readOnly: true
});
const liveDraft = (overrides = {}) => ({
  threadId: thread,
  text: 'Fresh live text',
  revision: '66666666-7777-4888-8999-aaaaaaaaaaaa:1',
  hasRichContext: false,
  canWriteText: true,
  ...overrides
});
async function openPhone(value) {
  let content = { text: '', attachments: [] };
  const phone = new ComposerDrafts({
    api: async () => value,
    capture: () => content,
    restore: (next) => {
      content = next;
    },
    notice() {}
  });
  await phone.open(thread);
  return content;
}

test('legacy saved drafts remain readable and importable when there is no live draft port', async () => {
  for (const hosts of [undefined, () => null, () => ({})]) {
    const saved = mirror();
    const port = new EditorLiveDrafts({ mirror: { read: () => saved }, hosts });
    const value = await port.snapshot(thread);
    assert.deepEqual(value.nativeDraft, saved);
    assert.equal(value.nativeWritable, false);
    assert.equal(value.nativePreservesContext, false);
    assert.equal((await openPhone(value)).text, saved.text);
  }
});

test('an acknowledged absence of live composers retains the supported saved-draft path', async () => {
  const port = new EditorLiveDrafts({
    mirror: { read: mirror },
    hosts: () => ({ draftSnapshot: async () => ({ draft: null }) })
  });
  const value = await port.snapshot(thread);
  assert.equal(value.nativeDraft.hasRichContext, false);
  assert.equal((await openPhone(value)).text, 'Saved native caption');
});

test('failed live context inspection keeps the saved caption readable without importing it as plain text', async () => {
  const saved = mirror();
  const port = new EditorLiveDrafts({
    mirror: { read: () => saved },
    hosts: () => ({
      draftSnapshot: async () => {
        throw Error('private live context diagnostic');
      }
    })
  });
  const value = await port.snapshot(thread);
  assert.equal(value.nativeDraft.text, saved.text);
  assert.equal(value.nativeDraft.readOnly, true);
  assert.equal(value.nativeDraft.contextUnknown, true);
  assert.equal(value.nativeDraft.hasRichContext, true);
  assert.equal(value.nativeWritable, false);
  assert.equal(value.nativePreservesContext, false);
  assert.equal(value.nativeWriteReason, 'live_context_unverified');
  assert.equal((await openPhone(value)).text, '');
  assert.equal(
    saved.hasRichContext,
    false,
    'The saved mirror must not be mutated by the safety projection'
  );
  assert.ok(!JSON.stringify(value).includes('private live context diagnostic'));
});

test('malformed live snapshots never turn an old plain caption into current-context evidence', async () => {
  for (const reply of [
    undefined,
    {},
    { draft: {} },
    { draft: liveDraft({ threadId: 'other' }) },
    { draft: liveDraft({ hasRichContext: undefined }) },
    { draft: liveDraft({ canWriteText: undefined }) }
  ]) {
    const port = new EditorLiveDrafts({
      mirror: { read: mirror },
      hosts: () => ({ draftSnapshot: async () => reply })
    });
    const value = await port.snapshot(thread);
    assert.equal(value.nativeDraft.contextUnknown, true);
    assert.equal(value.nativeWritable, false);
    assert.equal((await openPhone(value)).text, '');
  }
});

test('a proven plain live buffer supplies its current text and revision to the phone', async () => {
  const current = liveDraft();
  const port = new EditorLiveDrafts({
    mirror: { read: mirror },
    hosts: () => ({ draftSnapshot: async () => ({ draft: current, preservesNativeContext: true }) })
  });
  const value = await port.snapshot(thread);
  assert.equal(value.nativeDraft.text, current.text);
  assert.equal(value.nativeDraft.revision, current.revision);
  assert.equal(value.nativeDraft.readOnly, false);
  assert.equal(value.nativeWritable, true);
  assert.equal((await openPhone(value)).text, current.text);
});

test('proven rich live context and existing mirror attachment warnings both prevent caption-only import', async () => {
  for (const richSource of ['live', 'mirror']) {
    const saved = { ...mirror(), hasRichContext: richSource === 'mirror' };
    const current = liveDraft({
      hasRichContext: richSource === 'live',
      canWriteText: richSource !== 'live'
    });
    const port = new EditorLiveDrafts({
      mirror: { read: () => saved },
      hosts: () => ({
        draftSnapshot: async () => ({ draft: current, preservesNativeContext: true })
      })
    });
    const value = await port.snapshot(thread);
    assert.equal(value.nativeDraft.hasRichContext, true);
    assert.equal((await openPhone(value)).text, '');
  }
});

test('unreadable native context does not replace or expose the protected Bridge-owned draft', async (t) => {
  const runtime = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-live-draft-read-safety-'));
  t.after(() => {
    const resolved = fs.realpathSync(runtime);
    assert.equal(path.dirname(resolved), fs.realpathSync(os.tmpdir()));
    assert.ok(path.basename(resolved).startsWith('bridge-live-draft-read-safety-'));
    fs.rmSync(resolved, { recursive: true, force: true });
  });
  const native = new EditorLiveDrafts({
    mirror: { read: mirror },
    hosts: () => ({
      draftSnapshot: async () => {
        throw Error('unknown buffered context');
      }
    })
  });
  const drafts = new BridgeDrafts({
    runtime,
    cipher: new StorageCipher(Buffer.alloc(32, 29)),
    native
  });
  const saved = await drafts.save(thread, {
    text: 'Protected phone draft',
    attachments: [],
    expectedRevision: null
  });
  assert.equal(saved.draft.text, 'Protected phone draft');
  assert.equal(saved.draft.nativeSync, 'unavailable');
  assert.equal((await openPhone(await drafts.snapshot(thread))).text, 'Protected phone draft');
  const bytes = fs.readFileSync(drafts.file(thread));
  assert.equal(isProtected(bytes), true);
  assert.ok(!bytes.toString().includes('Protected phone draft'));
});

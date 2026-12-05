import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { EditorDrafts } from '../src/editor-drafts.mjs';
import { EditorLiveDrafts } from '../src/editor-live-drafts.mjs';
import { ComposerDrafts } from '../public/composer-drafts.js';

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-draft-freshness-'));
  const file = path.join(directory, 'state.vscdb');
  function write(value) {
    const db = new DatabaseSync(file);
    try {
      db.exec('CREATE TABLE IF NOT EXISTS ItemTable (key TEXT PRIMARY KEY, value TEXT)');
      db.prepare('INSERT OR REPLACE INTO ItemTable VALUES (?,?)').run('openai.chatgpt', value);
    } finally {
      db.close();
    }
  }
  const state = (text) =>
    JSON.stringify({
      'persisted-atom-state': { 'composer-prompt-drafts-v2': { 'local:thread': { prompt: text } } }
    });
  write(state('Original caption'));
  const mirror = new EditorDrafts({ userRoot: null, files: [file] });
  t.after(() => {
    mirror.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  return { directory, file, write, state, mirror };
}
async function phoneText(nativeDraft) {
  let content;
  const phone = new ComposerDrafts({
    api: async () => ({ nativeDraft }),
    capture: () => content,
    restore: (value) => {
      content = value;
    },
    notice() {}
  });
  await phone.open('thread');
  return content.text;
}

test('failed saved-draft reads retain caption with stale metadata and block automatic import, then recover on successful read', async (t) => {
  const { mirror, file, write, state } = fixture(t);
  assert.equal(mirror.status().state, 'ready');
  assert.equal(await phoneText(mirror.read('thread')), 'Original caption');
  write('{broken');
  mirror.load(file);
  const stale = mirror.read('thread');
  assert.equal(stale.text, 'Original caption');
  assert.equal(stale.stale, true);
  assert.equal(stale.contextUnknown, true);
  assert.equal(stale.readOnly, true);
  assert.equal(mirror.status().state, 'stale');
  assert.equal(await phoneText(stale), '');
  const port = new EditorLiveDrafts({ mirror, hosts: () => null });
  const fallback = await port.snapshot('thread');
  assert.equal(fallback.nativeWriteReason, 'saved_draft_stale');
  assert.equal(fallback.nativeWritable, false);
  write(state('Recovered caption'));
  mirror.load(file);
  assert.equal(mirror.status().state, 'ready');
  assert.equal(mirror.read('thread').stale, undefined);
  assert.equal(await phoneText(mirror.read('thread')), 'Recovered caption');
});

test('a failed native draft watcher stays stale despite readable files until watching is reestablished', async (t) => {
  const { mirror, file, directory } = fixture(t);
  let changed = 0;
  mirror.on('changed', () => changed++);
  mirror.watchers.get(directory).emit('error', Error('Synthetic watcher failure'));
  assert.equal(changed, 1);
  assert.equal(mirror.status().state, 'stale');
  mirror.load(file);
  assert.equal(mirror.read('thread').stale, true);
  assert.equal(await phoneText(mirror.read('thread')), '');
  mirror.discover([file]);
  mirror.load(file);
  assert.equal(mirror.status().state, 'ready');
  assert.equal(mirror.read('thread').stale, undefined);
});

test('a missing database retains a stale draft while an intentional empty/deleted record removes it', (t) => {
  const { mirror, file, write, state } = fixture(t);
  fs.unlinkSync(file);
  mirror.load(file);
  assert.equal(mirror.read('thread').text, 'Original caption');
  assert.equal(mirror.read('thread').stale, true);
  write(state(''));
  mirror.load(file);
  assert.equal(mirror.read('thread'), null);
  assert.equal(mirror.status().state, 'ready');
  write(state('Another'));
  mirror.load(file);
  write('{}');
  mirror.load(file);
  assert.equal(mirror.read('thread'), null);
  assert.equal(mirror.status().state, 'ready');
});

test('verified live context supersedes a stale saved caption without weakening live owner checks', async (t) => {
  const { mirror, file, write } = fixture(t);
  write('{broken');
  mirror.load(file);
  const port = new EditorLiveDrafts({
    mirror,
    hosts: () => ({
      draftSnapshot: async () => ({
        file: path.resolve('synthetic-owner.json'),
        preservesNativeContext: true,
        draft: {
          threadId: 'thread',
          text: 'Current native text',
          revision: '11111111-2222-4333-8444-555555555555:1',
          hasRichContext: false,
          canWriteText: true
        }
      })
    })
  });
  const value = await port.snapshot('thread');
  assert.equal(value.nativeDraft.stale, false);
  assert.equal(value.nativeDraft.contextUnknown, false);
  assert.equal(value.nativeDraft.hasRichContext, false);
  assert.equal(value.nativeDraft.text, 'Current native text');
  assert.equal(value.nativeWritable, true);
  assert.equal(await phoneText(value.nativeDraft), 'Current native text');
});

test('the browser rejects stale or unknown captions even if a future adapter omits rich-context metadata', async () => {
  for (const flag of ['stale', 'contextUnknown'])
    assert.equal(await phoneText({ text: 'Old caption', hasRichContext: false, [flag]: true }), '');
});

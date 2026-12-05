import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { EditorDrafts } from '../src/editor-drafts.mjs';
import { EditorLiveDrafts } from '../src/editor-live-drafts.mjs';
import { ComposerDrafts } from '../public/composer-drafts.js';
const caption = 'Synthetic caption from a known profile';
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-draft-freshness-review-'));
  let mirror;
  t.after(() => {
    mirror?.close();
    const resolved = fs.realpathSync(root);
    assert.equal(path.dirname(resolved), fs.realpathSync(os.tmpdir()));
    assert.ok(path.basename(resolved).startsWith('bridge-draft-freshness-review-'));
    fs.rmSync(resolved, { recursive: true, force: true });
  });
  const write = (file, state) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const db = new DatabaseSync(file);
    try {
      db.exec('CREATE TABLE IF NOT EXISTS ItemTable (key TEXT PRIMARY KEY,value TEXT)');
      db.prepare('INSERT OR REPLACE INTO ItemTable VALUES (?,?)').run(
        'openai.chatgpt',
        JSON.stringify(state)
      );
    } finally {
      db.close();
    }
  };
  const state = {
    'persisted-atom-state': { 'composer-prompt-drafts-v2': { 'local:thread': { prompt: caption } } }
  };
  return {
    root,
    write,
    state,
    setMirror(value) {
      mirror = value;
      return mirror;
    }
  };
}
async function readPhone(mirror) {
  const port = new EditorLiveDrafts({ mirror, hosts: () => null });
  const snapshot = await port.snapshot('thread');
  let content;
  const phone = new ComposerDrafts({
    api: async () => snapshot,
    capture: () => content,
    restore: (value) => (content = value),
    notice() {}
  });
  await phone.open('thread');
  return { snapshot, text: content.text };
}

test('an unreadable first snapshot from another known profile blocks caption-only automatic import', async (t) => {
  const f = fixture(t),
    good = path.join(f.root, 'known-profile', 'state.vscdb'),
    unreadable = path.join(f.root, 'other-profile', 'state.vscdb');
  f.write(good, f.state);
  fs.mkdirSync(path.dirname(unreadable), { recursive: true });
  fs.writeFileSync(unreadable, 'Synthetic invalid SQLite database');
  const mirror = f.setMirror(new EditorDrafts({ userRoot: null, files: [good, unreadable] }));
  assert.equal(mirror.status().state, 'stale');
  assert.equal(mirror.read('thread').text, caption);
  const result = await readPhone(mirror);
  assert.equal(
    result.text,
    '',
    'The unreadable profile may hold this chat or attachments; uniqueness is not established by the one readable profile.'
  );
  assert.ok(
    result.snapshot.nativeDraft.stale ||
      result.snapshot.nativeDraft.contextUnknown ||
      result.snapshot.nativeDraft.hasRichContext
  );
});

test('successful empty-profile reconciliation restores import without treating a failed read as deletion', async (t) => {
  const f = fixture(t),
    good = path.join(f.root, 'known-profile', 'state.vscdb'),
    other = path.join(f.root, 'other-profile', 'state.vscdb');
  f.write(good, f.state);
  fs.mkdirSync(path.dirname(other), { recursive: true });
  fs.writeFileSync(other, 'Synthetic invalid SQLite database');
  const mirror = f.setMirror(new EditorDrafts({ userRoot: null, files: [good, other] }));
  assert.equal((await readPhone(mirror)).text, '');
  fs.unlinkSync(other);
  f.write(other, {});
  mirror.load(other);
  assert.equal(mirror.status().state, 'ready');
  assert.equal((await readPhone(mirror)).text, caption);
});

test('an inaccessible profile-discovery root cannot prove the known caption is unique', async (t) => {
  const f = fixture(t),
    userRoot = path.join(f.root, 'User'),
    profiles = path.join(userRoot, 'profiles'),
    good = path.join(userRoot, 'globalStorage/state.vscdb');
  f.write(good, f.state);
  fs.mkdirSync(profiles, { recursive: true });
  const original = fs.readdirSync;
  let mirror;
  try {
    fs.readdirSync = function (directory, ...args) {
      if (path.resolve(String(directory)) === profiles)
        throw Object.assign(Error('Synthetic profile enumeration denied'), { code: 'EACCES' });
      return original.call(this, directory, ...args);
    };
    mirror = f.setMirror(new EditorDrafts({ userRoot }));
  } finally {
    fs.readdirSync = original;
  }
  assert.equal(
    (await readPhone(mirror)).text,
    '',
    'A failed profile enumeration is unknown state, not an empty profile list.'
  );
  assert.equal(mirror.status().state, 'stale');
  mirror.discover();
  assert.equal(mirror.status().state, 'ready');
  assert.equal((await readPhone(mirror)).text, caption);
});

test('profile-discovery recovery never announces a fresh caption before reconciling new profiles', (t) => {
  const f = fixture(t),
    userRoot = path.join(f.root, 'User'),
    profiles = path.join(userRoot, 'profiles');
  f.write(path.join(userRoot, 'globalStorage/state.vscdb'), f.state);
  fs.mkdirSync(profiles, { recursive: true });
  const original = fs.readdirSync;
  let mirror;
  try {
    fs.readdirSync = function (directory, ...args) {
      if (path.resolve(String(directory)) === profiles)
        throw Object.assign(Error('Synthetic profile enumeration denied'), { code: 'EACCES' });
      return original.call(this, directory, ...args);
    };
    mirror = f.setMirror(new EditorDrafts({ userRoot }));
  } finally {
    fs.readdirSync = original;
  }
  f.write(path.join(profiles, 'new-profile/globalStorage/state.vscdb'), f.state);
  const observations = [];
  mirror.on('changed', () => {
    const draft = mirror.read('thread');
    observations.push(draft);
  });
  mirror.discover();
  assert.ok(observations.length > 0);
  assert.ok(
    observations.every((draft) => draft.stale || draft.contextUnknown || draft.hasRichContext),
    'No recovery notification may expose a plain caption before every discovered profile has been reconciled.'
  );
  assert.equal(mirror.read('thread').ambiguousSource, true);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { BridgeDrafts } from '../src/editor-drafts.mjs';
import { StorageCipher, readProtectedFile } from '../src/protected-storage.mjs';
import { ComposerDrafts } from '../public/composer-drafts.js';

const thread = '11111111-2222-4333-8444-555555555555';
const nativeRevision = '66666666-7777-4888-8999-aaaaaaaaaaaa:1';
const acknowledged = '66666666-7777-4888-8999-aaaaaaaaaaaa:2';
const afterAcknowledgement = '66666666-7777-4888-8999-aaaaaaaaaaaa:3';
const photo = '99999999-aaaa-4bbb-8ccc-dddddddddddd';
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};

function fixture(t) {
  const runtime = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-native-adoption-'));
  t.after(() => {
    const actual = fs.realpathSync(runtime);
    assert.equal(path.dirname(actual), fs.realpathSync(os.tmpdir()));
    assert.ok(path.basename(actual).startsWith('bridge-native-adoption-'));
    fs.rmSync(actual, { recursive: true, force: true });
  });
  const cipher = new StorageCipher(Buffer.alloc(32, 13));
  const state = {
    nativeDraft: { text: 'Live native text', revision: nativeRevision, hasRichContext: false },
    nativeWritable: true,
    nativePreservesContext: true
  };
  const writes = [];
  const native = {
    read: () => state.nativeDraft,
    snapshot: async () => structuredClone(state),
    compareAndSet: async (id, body) => {
      writes.push({ id, body });
      throw Error('Synthetic native acknowledgement loss');
    }
  };
  const store = new BridgeDrafts({ runtime, cipher, native });
  const body = (overrides = {}) => ({
    text: 'Phone edit',
    attachments: [],
    expectedRevision: null,
    nativeRevision,
    ...overrides
  });
  const uncertain = () => store.save(thread, body());
  return { runtime, cipher, state, writes, native, store, body, uncertain };
}

test('explicit fresh native adoption clears uncertainty without repeating a native write and stores only protected content', async (t) => {
  const f = fixture(t),
    uncertain = await f.uncertain();
  assert.equal(uncertain.draft.nativeSync, 'uncertain');
  assert.equal(f.writes.length, 1);
  f.state.nativeDraft = {
    text: 'Authoritative native result',
    revision: acknowledged,
    hasRichContext: false
  };
  const result = await f.store.save(
    thread,
    f.body({
      intent: 'adopt-native',
      text: f.state.nativeDraft.text,
      expectedRevision: uncertain.draft.revision,
      nativeRevision: acknowledged
    })
  );
  assert.equal(result.draft.nativeSync, 'synced');
  assert.equal(result.draft.nativeRevision, acknowledged);
  assert.equal(result.draft.text, f.state.nativeDraft.text);
  assert.equal(f.writes.length, 1);
  assert.equal(
    fs.readFileSync(f.store.file(thread)).includes(Buffer.from(f.state.nativeDraft.text)),
    false
  );
  assert.equal(JSON.parse(readProtectedFile(f.store.file(thread), f.cipher)).nativeSync, 'synced');
});

test('an acknowledged empty native draft can be adopted to recover an uncertain clear without another clear operation', async (t) => {
  const f = fixture(t),
    uncertain = await f.uncertain();
  f.state.nativeDraft = { text: '', revision: acknowledged, hasRichContext: false };
  const result = await f.store.save(
    thread,
    f.body({
      intent: 'adopt-native',
      text: '',
      expectedRevision: uncertain.draft.revision,
      nativeRevision: acknowledged
    })
  );
  assert.equal(result.draft.text, '');
  assert.equal(result.draft.nativeSync, 'synced');
  assert.equal(f.writes.length, 1);
});

test('adoption rejects forged text, revision and unsupported intent without changing the existing encrypted copy', async (t) => {
  const f = fixture(t),
    uncertain = await f.uncertain(),
    original = fs.readFileSync(f.store.file(thread));
  const base = f.body({
    intent: 'adopt-native',
    text: f.state.nativeDraft.text,
    expectedRevision: uncertain.draft.revision
  });
  for (const body of [
    { ...base, text: 'Browser claims this is native' },
    { ...base, nativeRevision: acknowledged },
    { ...base, intent: 'overwrite-native' },
    { ...base, nativeWritable: true, text: 'Bypass capability' }
  ]) {
    await assert.rejects(f.store.save(thread, body), (error) => [400, 409].includes(error.status));
    assert.deepEqual(fs.readFileSync(f.store.file(thread)), original);
    assert.equal(f.writes.length, 1);
  }
});

test('adoption cannot discard phone attachments, flatten rich context or clear uncertainty while the native adapter is offline', async (t) => {
  const f = fixture(t),
    uncertain = await f.uncertain(),
    base = f.body({
      intent: 'adopt-native',
      text: f.state.nativeDraft.text,
      expectedRevision: uncertain.draft.revision
    });
  for (const mutation of [
    () => ({ body: { ...base, attachments: [photo] } }),
    () => {
      f.state.nativeDraft.hasRichContext = true;
      return { body: base };
    },
    () => {
      f.state.nativeDraft.hasRichContext = false;
      f.state.nativeWritable = false;
      return { body: base };
    }
  ]) {
    const { body } = mutation();
    await assert.rejects(f.store.save(thread, body), (error) => error.code === 'draft_conflict');
    assert.equal(f.store.read(thread).draft.nativeSync, 'uncertain');
    assert.equal(f.writes.length, 1);
  }
});

test('a stale browser revision cannot adopt over another browser draft even when native text matches', async (t) => {
  const f = fixture(t),
    saved = await f.uncertain();
  await assert.rejects(
    f.store.save(
      thread,
      f.body({ intent: 'adopt-native', text: f.state.nativeDraft.text, expectedRevision: null })
    ),
    (error) => error.code === 'draft_conflict'
  );
  assert.equal(f.store.read(thread).draft.revision, saved.draft.revision);
  assert.equal(f.writes.length, 1);
});

function clickFixture({
  api,
  initial = {
    draft: null,
    nativeDraft: { text: 'Native offered text', revision: nativeRevision },
    nativeWritable: true
  }
} = {}) {
  const elements = new Map(),
    notices = [],
    calls = [];
  let captures = 0;
  const field = {
    value: '',
    focused: 0,
    focus() {
      this.focused++;
    },
    dispatchEvent() {
      drafts.touch();
    }
  };
  elements.set('message', field);
  elements.set('use-native-draft', {});
  const drafts = new ComposerDrafts({
    api: async (url, body) => {
      if (!body && !calls.length) {
        calls.push({ kind: 'initial' });
        return structuredClone(initial);
      }
      calls.push({ url, body });
      return api(url, body);
    },
    capture: () => {
      captures++;
      return { text: field.value, attachments: [] };
    },
    restore: (value) => {
      field.value = value.text || '';
    },
    notice: (...args) => notices.push(args)
  });
  const source = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const start = source.indexOf("$('use-native-draft').onclick="),
    end = source.indexOf('function newChat()', start);
  assert.ok(
    start >= 0 && end > start,
    'The actual native-adoption UI handler must remain testable'
  );
  vm.runInNewContext(source.slice(start, end), {
    $: (id) => elements.get(id),
    composerDrafts: drafts,
    api: async (url, body) => {
      calls.push({ url, body });
      return api(url, body);
    },
    attachments: { ids: () => [] },
    id: () => 'synthetic_adoption_request',
    notice: (...args) => notices.push(args),
    Event
  });
  return {
    drafts,
    field,
    calls,
    notices,
    captures: () => captures,
    click: () => elements.get('use-native-draft').onclick()
  };
}

test('actual adoption button keeps text typed while its live native read is pending', async () => {
  const read = deferred();
  const f = clickFixture({ api: async () => read.promise });
  f.drafts.prepare(thread);
  await f.drafts.open(thread);
  f.field.value = '';
  const click = f.click();
  f.field.value = 'User typing during the native read';
  f.drafts.touch();
  read.resolve({
    draft: null,
    nativeDraft: { text: 'Native must not replace typing', revision: nativeRevision },
    nativeWritable: true
  });
  await click;
  assert.equal(f.field.value, 'User typing during the native read');
  assert.equal(f.calls.filter((call) => call.body).length, 0);
  assert.equal(f.field.focused, 0);
});

test('actual adoption button cannot apply a delayed read to another chat', async () => {
  const read = deferred();
  const f = clickFixture({ api: async () => read.promise });
  f.drafts.prepare(thread);
  await f.drafts.open(thread);
  f.field.value = '';
  const click = f.click();
  f.drafts.prepare('other_chat');
  f.field.value = 'Other chat draft';
  f.drafts.touch();
  read.resolve({
    draft: null,
    nativeDraft: { text: 'Wrong chat native text', revision: nativeRevision },
    nativeWritable: true
  });
  await click;
  assert.equal(f.field.value, 'Other chat draft');
  assert.equal(f.calls.filter((call) => call.body).length, 0);
});

test('adoption cannot race the initial draft load and consume an acknowledgement before that load settles', async () => {
  const loading = deferred(),
    f = clickFixture({
      api: async () => ({
        draft: null,
        nativeDraft: { text: 'Late adoption must not run', revision: acknowledged },
        nativeWritable: true
      })
    });
  f.drafts.api = async () => loading.promise;
  f.drafts.prepare(thread);
  const opening = f.drafts.open(thread);
  try {
    await f.click();
    assert.equal(
      f.field.value,
      '',
      'Adoption must remain disabled while the initial draft is loading'
    );
    assert.equal(f.calls.length, 0, 'No independent adoption read may overtake the initial load');
  } finally {
    loading.resolve({
      draft: null,
      nativeDraft: { text: 'Initial native draft', revision: nativeRevision },
      nativeWritable: true
    });
    await opening;
  }
  assert.equal(f.field.value, 'Initial native draft');
  assert.equal(f.drafts.current.nativeRevision, nativeRevision);
});

test('whitespace typed during a pending native read is still a newer phone edit', async () => {
  const read = deferred(),
    f = clickFixture({ api: async () => read.promise });
  f.drafts.prepare(thread);
  await f.drafts.open(thread);
  f.field.value = '';
  const click = f.click();
  f.field.value = '  \n';
  f.drafts.touch();
  read.resolve({
    draft: null,
    nativeDraft: { text: 'Must not replace whitespace edit', revision: nativeRevision },
    nativeWritable: false
  });
  await click;
  assert.equal(f.field.value, '  \n');
  assert.equal(f.calls.filter((call) => call.body).length, 0);
});

test('an intentional clear after typing invalidates the pending adoption read even though the field is empty again', async () => {
  const read = deferred(),
    f = clickFixture({ api: async () => read.promise });
  f.drafts.prepare(thread);
  await f.drafts.open(thread);
  f.field.value = '';
  const click = f.click();
  f.field.value = 'Changed my mind';
  f.drafts.touch();
  f.field.value = '';
  f.drafts.touch();
  read.resolve({
    draft: null,
    nativeDraft: { text: 'Must not replace intentional clear', revision: nativeRevision },
    nativeWritable: false
  });
  await click;
  assert.equal(f.field.value, '');
  assert.equal(f.calls.filter((call) => call.body).length, 0);
});

for (const recovery of ['uncertain', 'conflict']) test('actual adoption button supports an exact empty live draft when recovering ' + recovery, async () => {
  const writes = [];
  const initial = {
    draft: {
      text: '',
      attachments: [],
      revision: 'bridge_before',
      nativeSync: recovery,
      nativeRevision
    },
    nativeDraft: { text: '', revision: acknowledged },
    nativeWritable: true
  };
  const f = clickFixture({
    initial,
    api: async (_url, body) => {
      if (!body) return structuredClone(initial);
      writes.push(body);
      return {
        ...initial,
        draft: {
          ...initial.draft,
          revision: 'bridge_after',
          nativeSync: 'synced',
          nativeRevision: acknowledged
        }
      };
    }
  });
  f.drafts.prepare(thread);
  await f.drafts.open(thread);
  await f.click();
  assert.equal(writes.length, 1, 'Empty native acknowledgement needs an intended recovery route');
  assert.equal(writes[0].intent, 'adopt-native');
  assert.equal(writes[0].text, '');
});

test('typing after native adoption starts remains pending and the next save uses the adoption acknowledgement', async () => {
  const saving = deferred(),
    writes = [];
  const initial = {
    draft: {
      text: '',
      attachments: [],
      revision: 'bridge_before',
      nativeSync: 'uncertain',
      nativeRevision
    },
    nativeDraft: { text: 'Fresh native text', revision: acknowledged },
    nativeWritable: true
  };
  const f = clickFixture({
    initial,
    api: async (_url, body) => {
      if (!body) return structuredClone(initial);
      writes.push(body);
      if (writes.length === 1) return saving.promise;
      return {
        ...initial,
        draft: {
          ...initial.draft,
          text: body.text,
          revision: 'bridge_latest',
          nativeSync: 'conflict',
          nativeRevision: acknowledged
        },
        nativeDraft: { text: 'A newer native edit', revision: afterAcknowledgement }
      };
    }
  });
  f.drafts.prepare(thread);
  await f.drafts.open(thread);
  const click = f.click();
  for (let n = 0; n < 10 && !writes.length; n++) await Promise.resolve();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].intent, 'adopt-native');
  f.field.value = 'Fresh native text with new phone typing';
  f.drafts.touch();
  saving.resolve({
    ...initial,
    nativeDraft: {
      text: 'New native edit after adoption was recorded',
      revision: afterAcknowledgement
    },
    draft: {
      ...initial.draft,
      text: 'Fresh native text',
      revision: 'bridge_adopted',
      nativeSync: 'synced',
      nativeRevision: acknowledged
    }
  });
  await click;
  assert.equal(f.field.value, 'Fresh native text with new phone typing');
  assert.equal(f.drafts.kept.get(thread).pending, true);
  await f.drafts.leave('synthetic_departure');
  assert.equal(writes[1].nativeRevision, acknowledged);
  assert.equal(writes[1].text, f.field.value);
  assert.equal(writes[1].intent, undefined);
  assert.equal(f.drafts.current.nativeRevision, acknowledged);
});

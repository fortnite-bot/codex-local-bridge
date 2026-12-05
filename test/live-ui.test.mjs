import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { BridgeService } from '../src/service.mjs';
import { SavedQuestions } from '../src/saved-questions.mjs';
import { BridgeDrafts, extractDrafts } from '../src/editor-drafts.mjs';
import { StorageCipher } from '../src/protected-storage.mjs';
import { visibleChildEvent } from '../src/child-output.mjs';
import { LiveState, stableThreadOrder, promptSegment } from '../public/live-state.js';
import { ComposerDrafts } from '../public/composer-drafts.js';
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-live-ui-'));
  t.after(() => {
    const target = fs.realpathSync(root);
    assert.equal(path.dirname(target), fs.realpathSync(os.tmpdir()));
    assert.ok(path.basename(target).startsWith('bridge-live-ui-'));
    fs.rmSync(target, { recursive: true });
  });
  return root;
}
const item = (id, type = 'agentMessage', text = id) => ({ id, type, text });

test('four independently owned chats report running through passive owner reads; completion refreshes one row', async (t) => {
  const root = fixture(t),
    file = path.join(root, 'saved.jsonl');
  fs.writeFileSync(
    file,
    JSON.stringify({ type: 'event_msg', payload: { type: 'task_started', turn_id: 'fourth' } }) +
      '\n'
  );
  const rpc = new EventEmitter(),
    calls = [],
    active = new Set(['a', 'b', 'c']);
  rpc.epoch = 1;
  rpc.request = async (method, params) => {
    calls.push({ method, params });
    if (method === 'thread/list')
      return { data: ['a', 'b', 'c', 'd'].map((id) => ({ id, status: { type: 'notLoaded' } })) };
    if(method==='thread/goal/get')return {goal:null};
    if(method==='thread/turns/list')return {data:[]};
    assert.equal(method, 'thread/read');
    return {
      thread: {
        id: params.threadId,
        status: {
          type: active.has(params.threadId)
            ? 'active'
            : params.threadId === 'd'
              ? 'notLoaded'
              : 'idle'
        },
        ...(params.threadId === 'd' ? { path: file } : {})
      }
    };
  };
  const service = new BridgeService(rpc, { workspaces: [] });
  t.after(() => service.dispose());
  assert.deepEqual(
    (await service.list()).data.map((row) => row.status.type),
    ['active', 'active', 'active', 'active']
  );
  active.delete('b');
  rpc.emit('notification', {
    method: 'thread/status/changed',
    params: { threadId: 'b', status: { type: 'idle' } }
  });
  assert.deepEqual(
    (await service.list()).data.map((row) => row.status.type),
    ['active', 'idle', 'active', 'active']
  );
  assert.ok(calls.every((call) => ['thread/list', 'thread/read', 'thread/goal/get', 'thread/turns/list'].includes(call.method)));
  assert.ok(
    calls
      .filter((call) => call.method === 'thread/read')
      .every((call) => call.params.includeTurns === false)
  );
});

test('running chat slots survive activity order, refresh and one completion without duplicate pagination rows', () => {
  const rows = ['a', 'b', 'c', 'd'].map((id) => ({ id, status: { type: 'active' } }));
  const next = stableThreadOrder(rows, [
    rows[3],
    rows[2],
    rows[0],
    rows[1],
    { id: 'new', status: { type: 'idle' } }
  ]);
  assert.deepEqual(
    next.map((row) => row.id),
    ['a', 'b', 'c', 'd', 'new']
  );
  const completed = next.map((row) =>
    row.id === 'b' ? { ...row, status: { type: 'idle' } } : row
  );
  assert.deepEqual(
    stableThreadOrder(next, completed.slice().reverse()).map((row) => row.id),
    ['a', 'new', 'c', 'd', 'b']
  );
  assert.equal(stableThreadOrder(next, [...next, next[0]]).length, 5);
});

test('prompt segments stop at steer and queued user identities and retain page overshoot', () => {
  const newest = [
    item('response'),
    item('shell', 'commandExecution'),
    item('steer', 'userMessage'),
    item('older response'),
    item('queue', 'userMessage')
  ];
  const first = promptSegment(newest);
  assert.deepEqual(
    first.items.map((row) => row.id),
    ['response', 'shell', 'steer']
  );
  assert.equal(first.boundary, true);
  assert.deepEqual(
    promptSegment(first.remaining).items.map((row) => row.id),
    ['older response', 'queue']
  );
  assert.equal(promptSegment([item('hidden', 'contextCompaction')]).boundary, false);
  assert.equal(promptSegment([item('prompt', 'userMessage')], true).boundary, true);
});

test('a confirmed alias survives older pagination and late deltas without duplicating equal but separate replies', () => {
  const live = new LiveState();
  live.envelope({ streamId: 'one', revision: 1 });
  live.snapshot([item('item-2')], 1);
  live.snapshot([{ ...item('native'), bridgeLegacyId: 'item-2' }], 3);
  live.prepend([item('item-2'), item('other', 'agentMessage', 'native')], 2);
  live.event({
    streamId: 'one',
    revision: 4,
    method: 'item/agentMessage/delta',
    params: { itemId: 'item-2', delta: '!' }
  });
  live.event({
    streamId: 'one',
    revision: 4,
    method: 'item/agentMessage/delta',
    params: { itemId: 'item-2', delta: '!' }
  });
  assert.equal(live.items.has('item-2'), false);
  assert.equal(live.items.size, 2);
  assert.equal(live.items.get('native').text, 'native!');
  assert.equal(live.items.get('other').text, 'native');
});

test('saved transcript messages resolve to the same native response identity using ordinal, turn, phase and text', async (t) => {
  const root = fixture(t),
    file = path.join(root, 'rollout.jsonl'),
    saved = new SavedQuestions();
  const rows = [
    { type: 'event_msg', payload: { type: 'task_started', turn_id: 'turn' } },
    { type: 'event_msg', payload: { type: 'user_message', message: 'Synthetic prompt' } },
    {
      type: 'event_msg',
      payload: { type: 'agent_message', message: 'Synthetic reply', phase: 'commentary' }
    },
    {
      type: 'response_item',
      payload: {
        type: 'message',
        role: 'assistant',
        id: 'native_reply',
        phase: 'commentary',
        content: [{ type: 'output_text', text: 'Synthetic reply' }]
      }
    }
  ];
  fs.writeFileSync(file, rows.map((row) => JSON.stringify(row)).join('\n') + '\n');
  await saved.read({ id: 'thread', path: file }, { timeline: true });
  const rpc = new EventEmitter();
  const service = new BridgeService(rpc, { workspaces: [] }, { savedQuestions: saved });
  t.after(() => service.dispose());
  const entry = saved.files
    .get('thread')
    .timeline.page()
    .items.find((row) => row.item.type === 'agentMessage');
  const publicItem = service.publicItem('thread', entry.item, entry.turnId);
  assert.equal(publicItem.id, 'native_reply');
  assert.equal(publicItem.bridgeLegacyId, 'saved-row-1');
  const live = new LiveState();
  live.snapshot([entry.item, item('native_reply', 'agentMessage', 'Synthetic reply')], 1);
  live.snapshot([publicItem], 2);
  assert.equal(live.items.size, 1);
});

test('Bridge draft copies are encrypted, restore attachments and reject concurrent stale saves', async (t) => {
  const root = fixture(t),
    cipher = new StorageCipher(Buffer.alloc(32, 9)),
    native = { read: () => ({ text: 'Native', revision: 'native_1', readOnly: true }) },
    store = new BridgeDrafts({ runtime: root, cipher, native }),
    attachment = '11111111-2222-4333-8444-555555555555';
  const saved = await store.save('thread', {
    text: 'Synthetic unsent text',
    attachments: [attachment],
    expectedRevision: null,
    nativeRevision: 'native_1'
  });
  assert.equal(saved.draft.nativeSync, 'unavailable');
  assert.equal(
    fs.readFileSync(store.file('thread')).includes(Buffer.from('Synthetic unsent text')),
    false
  );
  assert.deepEqual(
    new BridgeDrafts({ runtime: root, cipher, native }).read('thread').draft.attachments,
    [attachment]
  );
  await assert.rejects(
    store.save('thread', { text: 'Stale', attachments: [], expectedRevision: null }),
    (e) => e.code === 'draft_conflict'
  );
  assert.equal(store.read('thread').draft.text, 'Synthetic unsent text');
});

test('synthetic native draft port receives revision-checked intentional clear; newer native edits stay intact', async (t) => {
  const root = fixture(t),
    calls = [],
    native = {
      read: () => ({ text: 'Native', revision: 'newer' }),
      compareAndSet: async (id, body) => {
        calls.push({ id, body });
        return { applied: true, revision: 'acknowledged_clear' };
      }
    },
    store = new BridgeDrafts({
      runtime: root,
      cipher: new StorageCipher(Buffer.alloc(32, 9)),
      native
    });
  const first = await store.save('thread', {
    text: 'Phone edit',
    attachments: [],
    expectedRevision: null,
    nativeRevision: 'older'
  });
  assert.equal(first.draft.nativeSync, 'conflict');
  assert.equal(calls.length, 0);
  const next = await store.save('thread', {
    text: '',
    attachments: [],
    expectedRevision: first.draft.revision,
    nativeRevision: 'newer'
  });
  assert.equal(next.draft.nativeSync, 'synced');
  assert.deepEqual(calls, [{ id: 'thread', body: { expectedRevision: 'newer', text: '' } }]);
});

test('draft imports happen once, keep edits made while loading, and never clear an initializing native field', async () => {
  let release,
    value = { text: '', attachments: [] };
  const calls = [];
  const drafts = new ComposerDrafts({
    api: async (url, body) => {
      calls.push({ url, body });
      if (!body) return await new Promise((resolve) => (release = resolve));
      return { draft: { revision: 'saved', nativeSync: 'synced' } };
    },
    capture: () => value,
    restore: (next) => (value = next),
    notice: () => {}
  });
  drafts.prepare('thread');
  const loading = drafts.open('thread');
  value = { text: 'Typed during load', attachments: [] };
  drafts.touch();
  release({ nativeDraft: { text: 'Native', revision: 'v1' } });
  await loading;
  assert.equal(value.text, 'Typed during load');
  value = { text: '', attachments: [] };
  drafts.touch();
  await drafts.leave('request_fixture');
  assert.equal(calls.at(-1).body.text, '');
  assert.equal(calls.at(-1).body.nativeRevision, 'v1');
  drafts.prepare('other');
  await drafts.leave('request_other');
  assert.equal(calls.length, 2);
});

test('native attachment metadata blocks text-only flattening', () => {
  const state = {
    'persisted-atom-state': {
      'composer-prompt-drafts-v2': {
        'local:thread': { prompt: 'Caption', imageAttachments: [{ id: 'fixture_image' }] }
      }
    }
  };
  assert.equal(extractDrafts(state).get('thread').hasRichContext, true);
});

test('child events allow public output but strip reasoning, callbacks, private fields and foreign identities', async (t) => {
  assert.equal(
    visibleChildEvent({
      method: 'item/started',
      params: { item: { id: 'hidden', type: 'reasoning', text: 'HIDDEN' } }
    }),
    null
  );
  assert.equal(
    visibleChildEvent({ method: 'item/tool/requestUserInput', params: { private: 'PRIVATE' } }),
    null
  );
  const event = {
    method: 'item/started',
    params: {
      threadId: 'child',
      turnId: 'turn',
      privateRequest: 'PRIVATE',
      item: {
        id: 'reply',
        type: 'agentMessage',
        text: 'Public output',
        reasoning: 'HIDDEN',
        privateRequest: 'PRIVATE'
      }
    }
  };
  assert.doesNotMatch(JSON.stringify(visibleChildEvent(event)), /HIDDEN|PRIVATE/);
  const rpc = new EventEmitter();
  rpc.epoch = 1;
  const service = new BridgeService(rpc, { workspaces: [] });
  t.after(() => service.dispose());
  const events = [];
  service.on('event', (e) => events.push(e));
  service.publicItem('parent', {
    id: 'tool',
    type: 'collabAgentToolCall',
    receiverThreadIds: ['child', 'second'],
    prompt: 'PRIVATE'
  });
  rpc.emit('notification', event);
  const projected = events.filter((e) => e.method === 'bridge/agentOutput');
  assert.equal(projected.length, 1);
  assert.equal(projected[0].params.childThreadId, 'child');
  assert.equal(projected[0].params.itemId, 'tool');
  assert.doesNotMatch(JSON.stringify(projected), /HIDDEN|PRIVATE/);
});

test('child transcript reads never attach, resume or request a writer', async (t) => {
  const rpc = new EventEmitter(),
    calls = [];
  rpc.request = async (method, params) => {
    calls.push(method);
    if (method === 'thread/read')
      return { thread: { id: params.threadId, name: 'Synthetic agent' } };
    if (method === 'thread/items/list')
      return {
        data: [{ item: item('reply', 'agentMessage', 'Visible output') }],
        nextCursor: null
      };
    throw Error('Unexpected ' + method);
  };
  const service = new BridgeService(rpc, { workspaces: [] });
  t.after(() => service.dispose());
  assert.equal((await service.transcript('child')).items[0].item.text, 'Visible output');
  assert.deepEqual(calls, ['thread/read', 'thread/items/list']);
});

test('a prompt at the first page position is itself the complete history boundary', () => {
  const result = promptSegment([
    item('steer', 'userMessage'),
    item('older'),
    item('older-user', 'userMessage')
  ]);
  assert.deepEqual(
    result.items.map((row) => row.id),
    ['steer']
  );
  assert.equal(result.remaining.length, 2);
});

test('empty-caption native attachments remain rich context and cannot be cleared as an absent draft', () => {
  const state = {
    'persisted-atom-state': {
      'composer-prompt-drafts-v2': {
        'local:thread': { prompt: '', imageAttachments: [{ id: 'fixture_image' }] }
      }
    }
  };
  assert.equal(extractDrafts(state).get('thread').hasRichContext, true);
});

test('overlapping departures serialize one draft save, and a newer server draft replaces only a clean local copy', async () => {
  let release,
    value = { text: '', attachments: [] },
    writes = 0,
    server = { draft: { text: 'Remote', attachments: [], revision: 'one' } };
  const drafts = new ComposerDrafts({
    api: async (_url, body) => {
      if (!body) return server;
      writes++;
      return new Promise((resolve) => (release = resolve));
    },
    capture: () => value,
    restore: (next) => (value = next),
    notice: () => {}
  });
  drafts.prepare('thread');
  await drafts.open('thread');
  value = { text: 'Phone edit', attachments: [] };
  drafts.touch();
  const first = drafts.leave('request_first'),
    second = drafts.leave('request_second');
  assert.equal(writes, 1);
  release({ draft: { revision: 'two', nativeSync: 'synced' } });
  await Promise.all([first, second]);
  server = { draft: { text: 'New remote edit', attachments: [], revision: 'three' } };
  drafts.prepare('thread');
  await drafts.open('thread');
  assert.equal(value.text, 'New remote edit');
});

test('typing during a background save stays pending and departure saves the newer edit', async () => {
  let value = {text:'',attachments:[]}, release;
  const writes=[], notices=[];
  const drafts=new ComposerDrafts({
    api:async (_url,body)=>{
      if(!body)return {draft:null};
      writes.push(body);
      if(writes.length===1)return new Promise(resolve=>{release=resolve;});
      return {draft:{revision:'two',nativeSync:'unavailable'}};
    },
    capture:()=>({...value}),restore:next=>{value=next;},notice:message=>notices.push(message)
  });
  drafts.prepare('thread');await drafts.open('thread');
  value={text:'Before',attachments:[]};drafts.touch();
  const background=drafts.leave('background');
  value={text:'Before and after',attachments:[]};drafts.touch();
  const departure=drafts.leave('departure');
  release({draft:{revision:'one',nativeSync:'unavailable'}});
  await Promise.all([background,departure]);
  assert.deepEqual(writes.map(row=>[row.requestId,row.text,row.expectedRevision]),[
    ['background','Before',null],['departure','Before and after','one']
  ]);
  assert.equal(value.text,'Before and after');
  assert.equal(drafts.kept.get('thread').text,'Before and after');
  assert.equal(drafts.kept.get('thread').pending,false);
  assert.equal(notices.length,0,'Successful Bridge saves do not interrupt typing with adapter warnings');
});

test('ordinary Bridge draft saves are silent while conflicts, uncertain writes and save failures remain visible',async()=>{
  let sync='unavailable',fail=false,value={text:'Synthetic draft',attachments:[]};
  const notices=[],writes=[];
  const drafts=new ComposerDrafts({
    api:async(_url,body)=>{
      if(!body)return {draft:null,nativeWritable:false};
      writes.push(body);
      if(fail)throw Error('Synthetic draft storage failure');
      return {draft:{...body,revision:'revision_'+writes.length,nativeSync:sync}};
    },capture:()=>value,restore:()=>{},notice:(...args)=>notices.push(args)
  });
  drafts.prepare('thread');await drafts.open('thread');
  for(sync of ['unavailable','unavailable','unsupported_context','synced']){drafts.touch();await drafts.leave('save_'+writes.length);}
  assert.equal(writes.length,4);assert.equal(notices.length,0);
  assert.equal(drafts.kept.get('thread').text,'Synthetic draft');assert.equal(drafts.kept.get('thread').pending,false);
  sync='conflict';drafts.touch();await drafts.leave('conflict');assert.match(notices.at(-1)[0],/newer edit/);
  sync='uncertain';drafts.touch();await drafts.leave('uncertain');assert.match(notices.at(-1)[0],/could not be confirmed/);assert.equal(notices.at(-1)[1],true);
  fail=true;value={text:'Keep this newer draft',attachments:[]};drafts.touch();await drafts.leave('failure');
  assert.deepEqual(notices.at(-1),['Synthetic draft storage failure',true]);assert.equal(drafts.kept.get('thread').text,value.text);assert.equal(drafts.kept.get('thread').pending,true);
});

test('safe child image projection retains the original media only on the server', (t) => {
  const rpc = new EventEmitter(),
    service = new BridgeService(rpc, { workspaces: [] });
  t.after(() => service.dispose());
  const output = visibleChildEvent(
    {
      method: 'item/started',
      params: {
        threadId: 'child',
        turnId: 'turn',
        item: {
          id: 'image',
          type: 'imageView',
          path: 'synthetic-image.png',
          privateRequest: 'PRIVATE'
        }
      }
    },
    (item) => service.publicItem('child', item, 'turn')
  );
  assert.equal(service.mediaItems.get('child/image').path, 'synthetic-image.png');
  assert.doesNotMatch(JSON.stringify(output), /synthetic-image|PRIVATE|path/);
});

test('child snapshots include accumulated live text when persisted history lags', async (t) => {
  const rpc = new EventEmitter();
  rpc.epoch = 1;
  rpc.request = async (method, params) =>
    method === 'thread/read'
      ? { thread: { id: params.threadId } }
      : { data: [{ item: item('reply', 'agentMessage', 'Prefix') }] };
  const service = new BridgeService(rpc, { workspaces: [] });
  t.after(() => service.dispose());
  rpc.emit('notification', {
    method: 'item/started',
    params: { threadId: 'child', turnId: 'turn', item: item('reply', 'agentMessage', 'Prefix') }
  });
  rpc.emit('notification', {
    method: 'item/agentMessage/delta',
    params: { threadId: 'child', turnId: 'turn', itemId: 'reply', delta: ' and live text' }
  });
  const view = await service.transcript('child');
  assert.equal(view.items.filter((row) => row.item.id === 'reply').length, 1);
  assert.equal(view.items.find((row) => row.item.id === 'reply').item.text, 'Prefix and live text');
});

test('draft photo reads reject removed identities rather than returning a replacement at the same position', async (t) => {
  const rpc = new EventEmitter(),
    service = new BridgeService(rpc, { workspaces: [] });
  t.after(() => service.dispose());
  service.bridgeDrafts = {
    read: () => ({ draft: { attachments: ['11111111-2222-4333-8444-555555555555'] } })
  };
  await assert.rejects(
    service.image('thread', 'draft-99999999-2222-4333-8444-555555555555', 0),
    (error) => error.status === 404
  );
  await assert.rejects(
    service.image('thread', 'draft-11111111-2222-4333-8444-555555555555', 1),
    (error) => error.status === 404
  );
});

test('native list and metadata notLoaded cannot hide independently observed running turns', async (t) => {
  const rpc = new EventEmitter(),
    calls = [];
  rpc.epoch = 1;
  rpc.request = async (method, params) => {
    calls.push(method);
    if (method === 'thread/list')
      return {
        data: ['one', 'two', 'three', 'four'].map((id) => ({ id, status: { type: 'notLoaded' } }))
      };
    assert.equal(method, 'thread/read');
    return { thread: { id: params.threadId, status: { type: 'notLoaded' } } };
  };
  const service = new BridgeService(rpc, { workspaces: [] });
  t.after(() => service.dispose());
  for (const id of ['one', 'two', 'three', 'four'])
    rpc.emit('notification', {
      method: 'turn/started',
      params: { threadId: id, turn: { id: 'turn_' + id, status: 'inProgress' } }
    });
  assert.equal(
    (await service.list()).data.filter(
      (row) => row.status.type === 'active' && row.statusSource === 'live'
    ).length,
    4
  );
  rpc.emit('notification', {
    method: 'turn/completed',
    params: { threadId: 'two', turn: { id: 'turn_two', status: 'completed' } }
  });
  assert.equal((await service.list()).data.filter((row) => row.status.type === 'active').length, 3);
  assert.ok(calls.every((method) => ['thread/list', 'thread/read'].includes(method)));
});

test('native mirror revisions bind the profile and ambiguous sources block automatic text import', async () => {
  const { EditorDrafts } = await import('../src/editor-drafts.mjs');
  const mirror = new EditorDrafts({ userRoot: null });
  try {
    const draft = {
      text: 'Synthetic draft',
      revision: 'content_revision',
      readOnly: true,
      hasRichContext: false
    };
    mirror.files.set(path.join(os.tmpdir(), 'profile_fixture_one', 'state.vscdb'), {
      modified: 1,
      drafts: new Map([['thread', draft]])
    });
    const first = mirror.read('thread');
    mirror.files.clear();
    mirror.files.set(path.join(os.tmpdir(), 'profile_fixture_two', 'state.vscdb'), {
      modified: 2,
      drafts: new Map([['thread', draft]])
    });
    assert.notEqual(mirror.read('thread').revision, first.revision);
    mirror.files.set(path.join(os.tmpdir(), 'profile_fixture_one', 'state.vscdb'), {
      modified: 1,
      drafts: new Map([['thread', draft]])
    });
    assert.equal(mirror.read('thread').ambiguousSource, true);
    assert.equal(mirror.read('thread').hasRichContext, true);
  } finally {
    mirror.close();
  }
});

test('retained native documents and wrapper view state block text-only draft import', () => {
  const atoms = { 'composer-prompt-drafts-v2': { 'local:thread': { prompt: 'Synthetic prompt' } } };
  const draft = () => extractDrafts({ 'persisted-atom-state': atoms }).get('thread');
  const first = draft();
  atoms['composer-retained-documents-v1'] = {
    'local:thread': { document: { type: 'doc', content: [] } }
  };
  assert.equal(draft().hasRichContext, true);
  assert.notEqual(draft().revision, first.revision);
  delete atoms['composer-retained-documents-v1'];
  atoms['composer-prompt-drafts-v2']['local:thread'] = {
    draft: { prompt: 'Wrapped native prompt' },
    viewState: { imageAttachments: [{ id: 'synthetic_image' }] }
  };
  assert.equal(draft().text, 'Wrapped native prompt');
  assert.equal(draft().hasRichContext, true);
});

test('a live completion beats a stale saved start while a later saved turn remains visible', async (t) => {
  const root = fixture(t),
    file = path.join(root, 'status.jsonl'),
    rpc = new EventEmitter();
  rpc.epoch = 1;
  rpc.request = async (method, params) =>
    method === 'thread/list'
      ? { data: [{ id: 'thread', status: { type: 'notLoaded' } }] }
      : { thread: { id: params.threadId, status: { type: 'notLoaded' }, path: file } };
  let now = Date.now();
  const service = new BridgeService(rpc, { workspaces: [] }, { statusOptions: { now: () => now } });
  t.after(() => service.dispose());
  const saved = (turn) =>
    fs.writeFileSync(
      file,
      JSON.stringify({ type: 'event_msg', payload: { type: 'task_started', turn_id: turn } }) + '\n'
    );
  saved('finished');
  rpc.emit('notification', {
    method: 'turn/started',
    params: { threadId: 'thread', turn: { id: 'finished', status: 'inProgress' } }
  });
  rpc.emit('notification', {
    method: 'turn/completed',
    params: { threadId: 'thread', turn: { id: 'finished', status: 'completed' } }
  });
  now += 15001;
  assert.equal((await service.list()).data[0].status.type, 'idle');
  saved('newer');
  now += 1001;
  assert.equal((await service.list()).data[0].status.type, 'active');
});

test('repeated native tools referencing one child project each child event once per parent', (t) => {
  const rpc = new EventEmitter(),
    service = new BridgeService(rpc, { workspaces: [] }),
    events = [];
  t.after(() => service.dispose());
  service.on('event', (event) => events.push(event));
  for (const id of ['spawn', 'wait', 'followup'])
    service.publicItem('parent', { id, type: 'collabAgentToolCall', receiverThreadIds: ['child'] });
  rpc.emit('notification', {
    method: 'item/started',
    params: { threadId: 'child', turnId: 'turn', item: item('reply', 'agentMessage', '') }
  });
  events.length = 0;
  rpc.emit('notification', {
    method: 'item/agentMessage/delta',
    params: { threadId: 'child', turnId: 'turn', itemId: 'reply', delta: 'Synthetic delta' }
  });
  const output = events.filter((event) => event.method === 'bridge/agentOutput');
  assert.equal(output.length, 1);
  assert.equal(output[0].params.threadId, 'parent');
  assert.equal(output[0].params.childThreadId, 'child');
});

test('reopening a chat waits for its older save and preserves typing and attachments under the new revision',async()=>{
  let value={text:'',attachments:[]},release,server={draft:null},reads=0;const writes=[],notices=[];
  const drafts=new ComposerDrafts({api:async(_url,body)=>{
    if(!body){reads++;return structuredClone(server);}
    writes.push(body);
    if(writes.length===1)return new Promise(resolve=>{release=()=>{server={draft:{text:body.text,attachments:body.attachments,revision:'saved_one'}};resolve(server);};});
    assert.equal(body.expectedRevision,server.draft.revision);
    server={draft:{...body,revision:'saved_two'}};return server;
  },capture:()=>structuredClone(value),restore:next=>{value=structuredClone(next);},notice:message=>notices.push(message)});
  drafts.prepare('thread');await drafts.open('thread');
  value={text:'First',attachments:['photo_one']};drafts.touch();const saving=drafts.leave('first');
  drafts.prepare('other');drafts.prepare('thread');const reopening=drafts.open('thread');
  value={text:'New typing after reopen',attachments:['photo_one','photo_two']};drafts.touch();
  assert.equal(reads,1,'A reopened draft must not fetch a stale revision ahead of its own save');
  release();await Promise.all([saving,reopening]);
  assert.equal(value.text,'New typing after reopen');assert.deepEqual(value.attachments,['photo_one','photo_two']);
  assert.equal(drafts.kept.get('thread').text,value.text);assert.equal(drafts.kept.get('thread').pending,true);
  await drafts.leave('second');assert.equal(writes[1].expectedRevision,'saved_one');assert.deepEqual(writes[1].attachments,value.attachments);assert.equal(notices.length,0);
});

test('a delayed save from an old visit cannot replace the later visit cached on another chat',async()=>{
  let value={text:'',attachments:[]},release;const drafts=new ComposerDrafts({
    api:async(_url,body)=>body?new Promise(resolve=>{release=resolve;}):{draft:null},
    capture:()=>structuredClone(value),restore:next=>{value=structuredClone(next);},notice:()=>{}
  });
  drafts.prepare('thread');await drafts.open('thread');value={text:'Old visit',attachments:['old_photo']};drafts.touch();const saving=drafts.leave('old');
  drafts.prepare('other');drafts.prepare('thread');value={text:'Latest unsaved visit',attachments:['latest_photo']};drafts.touch();
  await drafts.leave('new_not_loaded');drafts.prepare('other');
  release({draft:{revision:'one'}});await saving;
  assert.deepEqual(drafts.kept.get('thread'),{text:'Latest unsaved visit',attachments:['latest_photo'],pending:true});
  assert.equal(drafts.saves.size,0);
});

test('a successful native write retains its own acknowledgement instead of adopting a later native edit',async t=>{
 const root=fixture(t),ack='epoch:2';let native={text:'Before',revision:'epoch:1'};
 const store=new BridgeDrafts({runtime:root,cipher:new StorageCipher(Buffer.alloc(32,9)),native:{read:()=>native,compareAndSet:async()=>{native={text:'New native edit after the write',revision:'epoch:3'};return{applied:true,revision:ack};}}});
 const saved=await store.save('thread',{text:'Phone edit',attachments:[],expectedRevision:null,nativeRevision:'epoch:1'});
 assert.equal(saved.draft.nativeSync,'synced');assert.equal(saved.draft.nativeRevision,ack);assert.equal(saved.nativeDraft.revision,'epoch:3');
 let content={text:'',attachments:[]};const bodies=[];
 const drafts=new ComposerDrafts({api:async(_url,body)=>{if(!body)return saved;bodies.push(body);return{...saved,draft:{...saved.draft,nativeSync:'conflict'}};},capture:()=>content,restore:value=>{content=value;},notice:()=>{}});
 drafts.prepare('thread');await drafts.open('thread');content={text:'Next phone edit',attachments:[]};drafts.touch();await drafts.leave('next');
 assert.equal(bodies[0].nativeRevision,ack);assert.equal(drafts.current.nativeRevision,ack,'A conflict must not silently authorize overwriting the newer native edit');
});

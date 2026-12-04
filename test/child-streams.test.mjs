import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { EventEmitter } from 'node:events';
import { BridgeService } from '../src/service.mjs';
import { ChildStreams } from '../src/child-streams.mjs';
import { BridgeSupervisor } from '../src/chat-supervisor.mjs';
import { StorageCipher, writeProtectedFile } from '../src/protected-storage.mjs';
import { ThreadStreams } from '../src/thread-streams.mjs';
const line = (payload) => JSON.stringify({ type: 'event_msg', payload }) + '\n';
const response = (payload) => JSON.stringify({ type: 'response_item', payload }) + '\n';
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check) {
  const end = Date.now() + 5000;
  while (!check()) {
    if (Date.now() > end) throw Error('Synthetic child stream timed out');
    await delay(10);
  }
}
function fixture(
  t,
  links = [
    { kind: 'native', threadId: 'native_child' },
    { kind: 'bridge', threadId: 'bridge_child' }
  ]
) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-child-stream-'));
  t.after(() => {
    const actual = fs.realpathSync(root);
    assert.equal(path.dirname(actual), fs.realpathSync(os.tmpdir()));
    assert.ok(path.basename(actual).startsWith('bridge-child-stream-'));
    fs.rmSync(actual, { recursive: true, force: true });
  });
  const files = new Map(
    links.map((link) => [link.threadId, path.join(root, link.threadId + '.jsonl')])
  );
  for (const [id, file] of files)
    fs.writeFileSync(
      file,
      line({ type: 'task_started', turn_id: 'synthetic_turn' }) +
        line({ type: 'agent_message', message: 'Initial ' + id, phase: 'commentary' })
    );
  const calls = [],
    rpc = new EventEmitter();
  rpc.request = async (method, body) => {
    calls.push({ method, body });
    if (method === 'thread/read')
      return {
        thread: { id: body.threadId, path: files.get(body.threadId), status: { type: 'notLoaded' } }
      };
    if (method === 'thread/items/list') return { data: [], nextCursor: null };
    throw Error('Unexpected child operation ' + method);
  };
  const service = new BridgeService(rpc, { workspaces: [] });
  t.after(() => service.dispose());
  let revision = 0;
  const parents = new ThreadStreams({
    revision: () => ++revision,
    read: async (id) => ({ thread: { id }, controlled: true, items: [] })
  });
  const streams = new ChildStreams({
    parents,
    service: () => service,
    related: () => links,
    revision: () => ++revision,
    interval: 10
  });
  t.after(() => streams.stop());
  return { root, files, calls, service, streams, parents, links, rpc };
}
const frames = (events) => events.filter((event) => event.method === 'bridge/childTranscript');

test('actual saved child appends stream changed public records to both parent viewers without polling or child writers', async (t) => {
  const f = fixture(t),
    a = [],
    b = [],
    offA = f.streams.subscribe('parent', (event) => a.push(event)),
    offB = f.streams.subscribe('parent', (event) => b.push(event));
  await until(
    () =>
      frames(a).some((frame) =>
        frame.params.items.some((row) => row.item.text === 'Initial native_child')
      ) &&
      frames(b).some((frame) =>
        frame.params.items.some((row) => row.item.text === 'Initial bridge_child')
      )
  );
  await delay(50);
  const before = f.calls.length,
    prior = frames(a).length;
  fs.appendFileSync(
    f.files.get('native_child'),
    line({ type: 'agent_message', phase: 'analysis', message: 'PRIVATE_REASONING' }) +
      response({
        type: 'function_call',
        name: 'functions.request_user_input',
        call_id: 'private_callback',
        arguments: '{"title":"PRIVATE_CALLBACK","questions":[]}'
      }) +
      response({
        type: 'function_call_output',
        call_id: 'private_callback',
        output: 'PRIVATE_CALLBACK_OUTPUT'
      }) +
      line({
        type: 'agent_message',
        phase: 'final_answer',
        message: 'Appended native visible output'
      })
  );
  fs.appendFileSync(
    f.files.get('bridge_child'),
    line({
      type: 'agent_message',
      phase: 'commentary',
      message: 'Appended restored Bridge worker output'
    })
  );
  await until(
    () =>
      frames(a)
        .slice(prior)
        .some((frame) =>
          frame.params.items.some((row) => row.item.text === 'Appended native visible output')
        ) &&
      frames(b).some((frame) =>
        frame.params.items.some((row) => row.item.text === 'Appended restored Bridge worker output')
      )
  );
  assert.equal(f.calls.length, before);
  await delay(100);
  assert.equal(f.calls.length, before);
  const wire = JSON.stringify(frames(a));
  assert.doesNotMatch(wire, /PRIVATE|jsonl|historyView|savedVersion|metadataUnavailable/);
  assert.equal(wire.includes(f.root.replaceAll('\\', '\\\\')), false);
  assert.ok(f.calls.every((call) => ['thread/read', 'thread/items/list'].includes(call.method)));
  assert.ok(
    f.calls
      .filter((call) => call.method === 'thread/read')
      .every((call) => call.body.includeTurns === false)
  );
  const appended = frames(a)
    .slice(prior)
    .flatMap((frame) => frame.params.items);
  assert.equal(appended.filter((row) => row.item.text === 'Initial native_child').length, 0);
  const nativeWatch = f.streams.children.watches.get('native_child');
  assert.ok(nativeWatch.watcher);
  assert.equal(nativeWatch.timer, null);
  offA();
  assert.equal(f.streams.children.watches.size, 2);
  offB();
  assert.equal(f.streams.children.watches.size, 0);
  assert.equal(f.streams.bindings.size, 0);
  assert.equal(nativeWatch.watcher, null);
});

test('child file errors become stale without a retry loop, recover on notifications, and reconnect catches missed output', async (t) => {
  const f = fixture(t, [{ kind: 'native', threadId: 'native_child' }]),
    events = [];
  let off = f.streams.subscribe('parent', (event) => events.push(event));
  await until(() => frames(events).some((frame) => frame.params.state === 'watching'));
  await delay(40);
  const file = f.files.get('native_child'),
    original = fs.readFileSync(file),
    before = f.calls.length;
  fs.unlinkSync(file);
  await until(() => frames(events).at(-1)?.params.state === 'stale');
  await delay(120);
  assert.equal(f.calls.length, before);
  assert.equal(Boolean(f.streams.children.watches.get('native_child').timer), false);
  fs.writeFileSync(
    file,
    Buffer.concat([
      original,
      Buffer.from(
        line({ type: 'agent_message', message: 'Recovered visible output', phase: 'commentary' })
      )
    ])
  );
  await until(() =>
    frames(events).some(
      (frame) =>
        frame.params.state === 'watching' &&
        frame.params.items.some((row) => row.item.text === 'Recovered visible output')
    )
  );
  off();
  assert.equal(f.streams.children.watches.size, 0);
  fs.appendFileSync(
    file,
    line({ type: 'agent_message', message: 'Missed while disconnected', phase: 'final_answer' })
  );
  const reconnected = [];
  off = f.streams.subscribe('parent', (event) => reconnected.push(event));
  await until(() =>
    frames(reconnected).some((frame) =>
      frame.params.items.some((row) => row.item.text === 'Missed while disconnected')
    )
  );
  assert.equal(f.streams.children.watches.size, 1);
  assert.ok(f.calls.every((call) => ['thread/read', 'thread/items/list'].includes(call.method)));
  off();
  assert.equal(f.streams.children.watches.size, 0);
});

test('related-child caps fail visibly and release every watcher with the final parent subscription', async (t) => {
  const links = Array.from({ length: 5 }, (_, i) => ({
      kind: 'bridge',
      threadId: 'synthetic_child_' + i
    })),
    f = fixture(t, links),
    events = [];
  f.streams.maxPerParent = 2;
  f.streams.maxChildren = 2;
  const off = f.streams.subscribe('parent', (event) => events.push(event));
  await until(() => f.streams.children.watches.size === 2 && frames(events).length >= 2);
  assert.equal(events.filter((event) => event.method === 'bridge/childStreamLimit').length, 1);
  assert.equal(f.calls.filter((call) => call.method === 'thread/read').length, 2);
  off();
  assert.equal(f.streams.children.watches.size, 0);
  assert.equal(f.parents.watches.size, 0);
  assert.equal(f.streams.bindings.size, 0);
});

test('Bridge workers restored from encrypted supervisor state regain passive saved-output subscriptions', async (t) => {
  const f = fixture(t),
    cipher = new StorageCipher(Buffer.alloc(32, 9));
  writeProtectedFile(
    path.join(f.root, 'supervisors.json'),
    Buffer.from(
      JSON.stringify({
        version: 1,
        groups: [
          {
            parentThreadId: 'parent',
            closed: false,
            workers: [
              {
                threadId: 'bridge_child',
                turnId: 'synthetic_turn',
                title: 'Synthetic worker',
                taskText: 'Synthetic task',
                state: 'running'
              }
            ]
          }
        ]
      })
    ),
    cipher
  );
  const recovered = new BridgeSupervisor({ runtime: f.root, cipher, service: () => f.service });
  f.streams.related = (id) =>
    recovered.groups
      .filter((group) => !group.closed && group.parentThreadId === id)
      .flatMap((group) =>
        group.workers.map((worker) => ({ kind: 'bridge', threadId: worker.threadId }))
      );
  const events = [],
    off = f.streams.subscribe('parent', (event) => events.push(event));
  await until(() => frames(events).some((frame) => frame.params.items.length));
  const before = f.calls.length;
  fs.appendFileSync(
    f.files.get('bridge_child'),
    line({
      type: 'agent_message',
      message: 'Restored worker remains visible without reopening',
      phase: 'commentary'
    })
  );
  await until(() =>
    frames(events).some(
      (frame) =>
        frame.params.kind === 'bridge' &&
        frame.params.items.some(
          (row) => row.item.text === 'Restored worker remains visible without reopening'
        )
    )
  );
  assert.equal(f.calls.length, before);
  assert.equal(recovered.groups[0].workers[0].state, 'running');
  off();
  assert.equal(f.streams.children.watches.size, 0);
});

test('children discovered by passive parent history gain subscriptions without reopening the parent', async (t) => {
  const f = fixture(t),
    events = [];
  f.streams.related = (id) =>
    [...f.service.agentLinks]
      .filter(([, parents]) => parents.has(id))
      .map(([threadId]) => ({ kind: 'native', threadId }));
  f.service.on('event', (event) => f.streams.event(event));
  const off = f.streams.subscribe('parent', (event) => events.push(event));
  assert.equal(f.streams.children.watches.size, 0);
  f.service.publicItem('parent', {
    id: 'synthetic_older_spawn',
    type: 'collabAgentToolCall',
    receiverThreadIds: ['native_child']
  });
  await until(() =>
    frames(events).some((frame) =>
      frame.params.items.some((row) => row.item.text === 'Initial native_child')
    )
  );
  assert.equal(f.streams.children.watches.size, 1);
  off();
});

test('private-only child changes emit no records and initial metadata errors wait for explicit reconnect', async (t) => {
  const f = fixture(t, [{ kind: 'native', threadId: 'native_child' }]),
    events = [],
    original = f.rpc.request;
  let available = false;
  f.rpc.request = async (method, body) => {
    if (!available) {
      f.calls.push({ method, body });
      throw Error('Synthetic metadata unavailable');
    }
    return original(method, body);
  };
  const offA = f.streams.subscribe('parent', (event) => events.push(event));
  await until(() => frames(events).some((frame) => frame.params.state === 'stale'));
  const failed = f.calls.length;
  await delay(100);
  assert.equal(f.calls.length, failed);
  assert.equal(Boolean(f.streams.children.watches.get('native_child').timer), false);
  available = true;
  const second = [],
    offB = f.streams.subscribe('parent', (event) => second.push(event));
  await until(() =>
    frames(second).some((frame) => frame.params.state === 'watching' && frame.params.items.length)
  );
  await delay(50);
  const count = frames(events).length,
    calls = f.calls.length;
  fs.appendFileSync(
    f.files.get('native_child'),
    line({ type: 'agent_message', phase: 'analysis', message: 'PRIVATE_ONLY_REASONING' }) +
      response({
        type: 'function_call',
        name: 'functions.request_user_input',
        call_id: 'private_only',
        arguments: '{"questions":["PRIVATE_ONLY_CALLBACK"]}'
      }) +
      response({
        type: 'function_call_output',
        call_id: 'private_only',
        output: 'PRIVATE_ONLY_OUTPUT'
      })
  );
  await delay(100);
  assert.equal(frames(events).length, count);
  assert.equal(f.calls.length, calls);
  offA();
  offB();
  assert.equal(f.streams.children.watches.size, 0);
});

test('a reconnecting viewer receives the latest public head after a flush larger than one page', async (t) => {
  const f = fixture(t, [{ kind: 'native', threadId: 'native_child' }]),
    first = [],
    offA = f.streams.subscribe('parent', (event) => first.push(event));
  await until(() => frames(first).some((frame) => frame.params.items.length));
  await delay(40);
  fs.appendFileSync(
    f.files.get('native_child'),
    Array.from({ length: 80 }, (_, i) =>
      line({ type: 'agent_message', message: 'Synthetic flush ' + i, phase: 'commentary' })
    ).join('')
  );
  await until(() =>
    frames(first).some((frame) =>
      frame.params.items.some((row) => row.item.text === 'Synthetic flush 79')
    )
  );
  const page = await f.service.transcript('native_child');
  assert.ok(page.nextCursor?.startsWith('saved:'));
  assert.equal(page.items[0].item.text, 'Synthetic flush 79');
  const count = frames(first).length,
    second = [],
    offB = f.streams.subscribe('parent', (event) => second.push(event));
  await until(() =>
    frames(second).some((frame) =>
      frame.params.items.some((row) => row.item.text === 'Synthetic flush 79')
    )
  );
  await delay(70);
  assert.equal(frames(first).length, count);
  assert.ok(
    [...f.streams.bindings.get('parent').children.values()].every(
      (binding) => binding.records.size <= 50 && binding.signatures.size <= 1000
    )
  );
  offB();
  offA();
});

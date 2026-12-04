import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BridgeSupervisor } from '../src/chat-supervisor.mjs';
import { StorageCipher } from '../src/protected-storage.mjs';

function fixture(t, override = {}) {
  const runtime = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-supervisor-'));
  t.after(() => fs.rmSync(runtime, { recursive: true, force: true }));
  const calls = [],
    events = [],
    cipher = new StorageCipher(Buffer.alloc(32, 7));
  const service = {
    config: { workspaces: [runtime] },
    rpc: {
      request: async (method, body) => {
        calls.push({ method, body });
        return { thread: { id: body.threadId } };
      }
    },
    create: async (body) => {
      calls.push({ method: 'create', body });
      return { threadId: 'child_' + calls.length, turnId: 'turn_' + calls.length };
    },
    send: async (id, body) => {
      calls.push({ method: 'send', id, body });
      return { queuedId: 'queued_1', status: 'queued' };
    }
  };
  const options = {
    runtime,
    cipher,
    service: () => service,
    freeMemory: () => 4 * 1024 ** 3,
    emit: (e) => events.push(e),
    ...override
  };
  const manager = new BridgeSupervisor(options),
    body = {
      activation: 'bridge-supervisor',
      parentThreadId: 'main_thread',
      workspace: runtime,
      workers: [
        { title: 'First', text: 'Research first task' },
        { title: 'Second', text: 'Research second task' }
      ]
    };
  return { manager, body, calls, events, options, runtime, service };
}
test('only explicit supervisor activation starts real chats and storage is encrypted', async (t) => {
  const f = fixture(t);
  await assert.rejects(f.manager.create({ ...f.body, activation: undefined }), /Explicit/);
  assert.equal(f.calls.length, 0);
  const g = await f.manager.create(f.body);
  assert.equal(JSON.stringify(g).includes('Research first task'), false);
  assert.equal(JSON.stringify(f.manager.list()).includes('Research first task'), false);
  assert.equal(JSON.stringify(f.events).includes('Research first task'), false);
  assert.equal(g.workers.length, 2);
  assert.equal(f.calls.filter((c) => c.method === 'create').length, 2);
  assert.equal(
    f.calls.some((c) => c.method === 'thread/resume'),
    false
  );
  assert.equal(
    fs
      .readFileSync(path.join(f.runtime, 'supervisors.json'))
      .includes(Buffer.from('Research first task')),
    false
  );
  assert.equal(
    fs.readFileSync(path.join(f.runtime, 'supervisors.json')).subarray(0, 8).toString(),
    'CBSTORE1'
  );
});
test('memory and concurrent-team caps are enforced before starting extra chats', async (t) => {
  const low = fixture(t, { freeMemory: () => 1024 });
  await assert.rejects(low.manager.create(low.body), (e) => e.code === 'supervisor_memory_low');
  assert.equal(low.calls.length, 0);
  const f = fixture(t);
  const results = await Promise.allSettled([
    f.manager.create(f.body),
    f.manager.create({ ...f.body, parentThreadId: 'other_main' })
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(f.calls.filter((c) => c.method === 'create').length, 2);
  await assert.rejects(
    f.manager.create({ ...f.body, workers: Array(4).fill(f.body.workers[0]) }),
    /one to three/
  );
});
test('worker followups queue; stale completion cannot mark a newer turn idle', async (t) => {
  const f = fixture(t),
    g = await f.manager.create(f.body),
    w = g.workers[0];
  await f.manager.prompt(g.parentThreadId, {
    threadId: w.threadId,
    text: 'Continue research',
    requestId: 'request_1234567890'
  });
  assert.equal(f.calls.at(-1).body.mode, 'queue');
  f.manager.observe({
    method: 'turn/completed',
    params: { threadId: w.threadId, turn: { id: w.turnId, status: 'completed' } }
  });
  assert.equal(f.manager.group(g.parentThreadId).workers[0].state, 'queued');
  f.manager.observe({
    method: 'turn/started',
    params: { threadId: w.threadId, turn: { id: 'new_turn' } }
  });
  f.manager.observe({
    method: 'turn/completed',
    params: { threadId: w.threadId, turn: { id: w.turnId, status: 'completed' } }
  });
  assert.equal(f.manager.group(g.parentThreadId).workers[0].state, 'running');
  f.manager.observe({
    method: 'turn/completed',
    params: { threadId: w.threadId, turn: { id: 'new_turn', status: 'completed' } }
  });
  assert.equal(f.manager.group(g.parentThreadId).workers[0].state, 'idle');
  assert.ok(
    f.events.some(
      (e) => e.method === 'bridge/supervisorActivity' && e.params.threadId === 'main_thread'
    )
  );
});
test('partial creation remains uncertain after restart and is never automatically replayed', async (t) => {
  const f = fixture(t);
  f.service.create = async () => {
    const e = Error('Lost acknowledgement');
    e.threadId = 'uncertain_child';
    throw e;
  };
  await assert.rejects(f.manager.create(f.body), (e) => e.code === 'delivery_unknown');
  const recovered = new BridgeSupervisor(f.options);
  assert.equal(recovered.group('main_thread').workers[0].state, 'uncertain');
  await assert.rejects(
    recovered.prompt('main_thread', {
      threadId: 'uncertain_child',
      text: 'Retry',
      requestId: 'request_1234567890'
    }),
    /reconciled/
  );
  await assert.rejects(recovered.close('main_thread'), /reconcile/);
});

test('real thread identity is bound before its first turn can complete', async (t) => {
  const f = fixture(t);
  f.service.create = async (body, { onCreated }) => {
    const id = body.title.endsWith('First') ? 'fast_first' : 'fast_second';
    onCreated(id);
    f.manager.observe({
      method: 'turn/started',
      params: { threadId: id, turn: { id: 'fast_turn' } }
    });
    f.manager.observe({
      method: 'turn/completed',
      params: { threadId: id, turn: { id: 'fast_turn', status: 'completed' } }
    });
    return { threadId: id, turnId: 'fast_turn', status: 'inProgress' };
  };
  const g = await f.manager.create(f.body);
  assert.deepEqual(
    g.workers.map((w) => w.state),
    ['idle', 'idle']
  );
});

test('native status changes stay live but defer disk updates during backup', async (t) => {
  let busy = false;
  const f = fixture(t, { isMaintenance: () => busy }),
    g = await f.manager.create(f.body),
    file = path.join(f.runtime, 'supervisors.json'),
    before = fs.readFileSync(file);
  busy = true;
  f.manager.observe({
    method: 'turn/completed',
    params: {
      threadId: g.workers[0].threadId,
      turn: { id: g.workers[0].turnId, status: 'completed' }
    }
  });
  assert.deepEqual(fs.readFileSync(file), before);
  assert.equal(f.manager.group('main_thread').workers[0].state, 'idle');
  busy = false;
  f.manager.flush();
  assert.notDeepEqual(fs.readFileSync(file), before);
  assert.equal(new BridgeSupervisor(f.options).group('main_thread').workers[0].state, 'idle');
});

test('followup content survives uncertain delivery encrypted and a fast next turn stays complete', async (t) => {
  const f = fixture(t),
    g = await f.manager.create(f.body),
    w = g.workers[0];
  f.service.send = async () => {
    const stored = fs.readFileSync(path.join(f.runtime, 'supervisors.json'));
    assert.equal(stored.includes(Buffer.from('Retained followup')), false);
    assert.equal(
      f.manager.group(g.parentThreadId).workers[0].pendingTask.text,
      'Retained followup'
    );
    f.manager.observe({
      method: 'turn/started',
      params: { threadId: w.threadId, turn: { id: 'next_turn' } }
    });
    f.manager.observe({
      method: 'turn/completed',
      params: { threadId: w.threadId, turn: { id: 'next_turn', status: 'completed' } }
    });
    return { queuedId: 'next_queue' };
  };
  await f.manager.prompt(g.parentThreadId, {
    threadId: w.threadId,
    text: 'Retained followup',
    requestId: 'request_1234567890'
  });
  assert.equal(f.manager.group(g.parentThreadId).workers[0].state, 'idle');
  assert.equal(f.manager.group(g.parentThreadId).workers[0].pendingTask, undefined);
  f.service.send = async () => {
    throw Error('ack lost');
  };
  await assert.rejects(
    f.manager.prompt(g.parentThreadId, {
      threadId: w.threadId,
      text: 'Retained followup',
      requestId: 'request_1234567891'
    })
  );
  const restarted = new BridgeSupervisor(f.options).group(g.parentThreadId).workers[0];
  assert.equal(restarted.state, 'uncertain');
  assert.equal(restarted.pendingTask.text, 'Retained followup');
});

test('supervisor approval waits reach the parent without leaking request bodies or closing pending work', async (t) => {
  const f = fixture(t),
    g = await f.manager.create(f.body),
    w = g.workers[0];
  let requests = [{ id: 'approval', params: { reason: 'PRIVATE_REVIEW_SENTINEL' } }];
  f.service.approvalViews = () => requests;
  f.manager.observe({ method: 'bridge/approval', params: { threadId: w.threadId } });
  assert.equal(f.manager.list(g.parentThreadId).data[0].workers[0].waitingForInput, true);
  assert.equal(JSON.stringify(f.events).includes('PRIVATE_REVIEW_SENTINEL'), false);
  for (const worker of f.manager.group(g.parentThreadId).workers) worker.state = 'idle';
  await assert.rejects(f.manager.close(g.parentThreadId), /Finish or explicitly stop/);
  requests = [];
  f.manager.observe({ method: 'bridge/requestResolved', params: { threadId: w.threadId } });
  assert.equal(f.manager.list(g.parentThreadId).data[0].workers[0].waitingForInput, false);
  assert.equal((await f.manager.close(g.parentThreadId)).closed, true);
});

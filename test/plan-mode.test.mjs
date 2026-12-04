import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { BridgeService } from '../src/service.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Journal } from '../src/journal.mjs';
import { StorageCipher } from '../src/protected-storage.mjs';

function fixture(t) {
  const rpc = new EventEmitter(),
    calls = [];
  rpc.epoch = 1;
  rpc.request = async (method, params) => {
    calls.push({ method, params });
    return {};
  };
  const service = new BridgeService(rpc, { workspaces: [] });
  const runtime = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-plan-'));
  service.journal = new Journal(path.join(runtime, 'receipts.jsonl'), {
    cipher: new StorageCipher(Buffer.alloc(32, 8)),
    autoCompact: false
  });
  t.after(() => {
    const target = fs.realpathSync(runtime);
    assert.equal(path.dirname(target), fs.realpathSync(os.tmpdir()));
    assert.ok(path.basename(target).startsWith('bridge-plan-'));
    fs.rmSync(target, { recursive: true, force: true });
  });
  service.subscribed.set('chat', 1);
  service.settings.set('chat', {
    model: 'existing-model',
    collaborationMode: {
      mode: 'default',
      settings: {
        model: 'existing-model',
        reasoning_effort: 'xhigh',
        developer_instructions: 'previous mode instructions'
      }
    }
  });
  t.after(() => service.dispose());
  return { service, calls };
}
test('Plan changes preserve the model and effort and request native built-in mode instructions', async (t) => {
  const { service, calls } = fixture(t);
  await service.setPlanMode('chat', true);
  assert.deepEqual(calls, [
    {
      method: 'thread/settings/update',
      params: {
        threadId: 'chat',
        collaborationMode: {
          mode: 'plan',
          settings: {
            model: 'existing-model',
            reasoning_effort: 'xhigh',
            developer_instructions: null
          }
        }
      }
    }
  ]);
  await service.setPlanMode('chat', false);
  assert.equal(calls[1].params.collaborationMode.settings.reasoning_effort, 'xhigh');
  assert.equal(calls[1].params.collaborationMode.mode, 'default');
  assert.equal(
    calls.some((c) => c.params.approvalPolicy || c.params.sandboxPolicy),
    false
  );
});
test('Implement validates the current completed plan before mode or turn mutations', async (t) => {
  const { service, calls } = fixture(t);
  const valid = {
    activeTurn: null,
    turns: [{ id: 'turn', status: 'completed' }],
    items: [{ turnId: 'turn', item: { id: 'plan', type: 'plan', text: 'Synthetic plan' } }]
  };
  let detail = valid;
  service.read = async () => detail;
  for (const changed of [
    { ...valid, activeTurn: { id: 'running' } },
    { ...valid, turns: [{ id: 'newer', status: 'completed' }] },
    { ...valid, items: [] },
    {
      ...valid,
      items: [{ turnId: 'turn', item: { type: 'userMessage', id: 'steer' } }, ...valid.items]
    },
    {
      ...valid,
      items: [{ turnId: 'turn', item: { type: 'plan', id: 'newer_plan' } }, ...valid.items]
    }
  ]) {
    detail = changed;
    await assert.rejects(
      service.implementPlan('chat', { planId: 'plan', turnId: 'turn', requestId: 'request' }),
      /plan changed/
    );
  }
  assert.equal(calls.length, 0);
  detail = valid;
  service.send = async (id, body) => {
    calls.push({ method: 'send', id, body });
    return { turnId: 'implementation' };
  };
  assert.deepEqual(
    await service.implementPlan('chat', {
      planId: 'plan',
      turnId: 'turn',
      requestId: 'original_request'
    }),
    { turnId: 'implementation' }
  );
  assert.equal(calls[0].params.collaborationMode.mode, 'default');
  assert.equal(calls[1].method, 'send');
  assert.equal(calls[1].body.text, 'Please implement the plan.');
  assert.equal(calls[1].body.mode, 'start');
  assert.match(calls[1].body.requestId, /^plan_[a-f0-9]{64}$/);
});

test('one plan has one durable implementation across concurrent browser identities and uncertain delivery', async (t) => {
  const { service } = fixture(t),
    detail = {
      activeTurn: null,
      turns: [{ id: 'turn', status: 'completed' }],
      items: [{ turnId: 'turn', item: { id: 'plan', type: 'plan', text: 'Synthetic plan' } }]
    };
  service.read = async () => detail;
  let sends = 0;
  service.send = async () => {
    sends++;
    await new Promise((resolve) => setTimeout(resolve, 10));
    return { turnId: 'implementation' };
  };
  const invoke = (requestId) =>
    service.implementPlan('chat', { planId: 'plan', turnId: 'turn', requestId });
  assert.deepEqual(
    await Promise.all([invoke('browser_request_one'), invoke('browser_request_two')]),
    [{ turnId: 'implementation' }, { turnId: 'implementation' }]
  );
  assert.equal(sends, 1);
  service.journal = new Journal(service.journal.file, {
    cipher: service.journal.cipher,
    autoCompact: false
  });
  service.read = async () => {
    throw Error('Completed receipt must not replay validation or delivery');
  };
  assert.deepEqual(await invoke('browser_request_three'), { turnId: 'implementation' });
  assert.equal(sends, 1);
  const other = fixture(t).service;
  other.read = async () => detail;
  let failedSends = 0;
  other.send = async () => {
    failedSends++;
    throw Error('Lost acknowledgement');
  };
  await assert.rejects(
    other.implementPlan('chat', {
      planId: 'plan',
      turnId: 'turn',
      requestId: 'first_browser_request'
    })
  );
  await assert.rejects(
    other.implementPlan('chat', {
      planId: 'plan',
      turnId: 'turn',
      requestId: 'another_browser_request'
    }),
    (error) => error.code === 'delivery_unknown'
  );
  assert.equal(failedSends, 1);
});

test('cold resumed and newly created Plan chats retain native model and reasoning choices', async (t) => {
  const { service, calls } = fixture(t);
  service.subscribed.clear();
  service.settings.clear();
  service.rpc.request = async (method, params) => {
    calls.push({ method, params });
    if (method === 'thread/resume') return { model: 'native-resumed', reasoningEffort: 'high' };
    return {};
  };
  await service.setPlanMode('chat', true);
  assert.equal(calls.at(-1).params.collaborationMode.settings.model, 'native-resumed');
  assert.equal(calls.at(-1).params.collaborationMode.settings.reasoning_effort, 'high');
  calls.length = 0;
  service.config.workspaces = [path.dirname(service.journal.file)];
  service.rpc.request = async (method, params) => {
    calls.push({ method, params });
    if (method === 'thread/start')
      return { thread: { id: 'new_chat' }, model: 'native-new', reasoningEffort: 'medium' };
    if (method === 'turn/start') return { turn: { id: 'new_turn', status: 'inProgress' } };
    return {};
  };
  await service.create({
    workspace: service.config.workspaces[0],
    text: 'Prepare a plan only',
    planMode: true
  });
  assert.deepEqual(
    calls.map((c) => c.method),
    ['thread/start', 'thread/settings/update', 'turn/start']
  );
  assert.deepEqual(calls.at(-1).params.collaborationMode, {
    mode: 'plan',
    settings: { model: 'native-new', reasoning_effort: 'medium', developer_instructions: null }
  });
});
test('native settings notifications win the cache while Implement pins its own normal turn mode', async (t) => {
  const { service, calls } = fixture(t);
  service.activeTurn = async () => null;
  service.read = async () => ({
    activeTurn: null,
    turns: [{ id: 'turn', status: 'completed' }],
    items: [{ turnId: 'turn', item: { type: 'plan', id: 'plan' } }]
  });
  service.rpc.request = async (method, params) => {
    calls.push({ method, params });
    if (method === 'thread/settings/update')
      service.rpc.emit('notification', {
        method: 'thread/settings/updated',
        params: {
          threadId: 'chat',
          threadSettings: {
            model: 'later-native',
            collaborationMode: {
              mode: 'plan',
              settings: { model: 'later-native', reasoning_effort: 'high' }
            }
          }
        }
      });
    if (method === 'turn/start') return { turn: { id: 'implementation', status: 'inProgress' } };
    return {};
  };
  await service.implementPlan('chat', {
    planId: 'plan',
    turnId: 'turn',
    requestId: 'browser_request_1'
  });
  assert.equal(service.settings.get('chat').model, 'later-native');
  assert.equal(calls.at(-1).params.collaborationMode.mode, 'default');
  assert.equal(calls.at(-1).params.collaborationMode.settings.model, 'existing-model');
  assert.equal(calls.at(-1).params.collaborationMode.settings.reasoning_effort, 'xhigh');
  assert.equal(calls.at(-1).params.approvalPolicy, undefined);
  assert.equal(calls.at(-1).params.sandboxPolicy, undefined);
  calls.length = 0;
  await service.send('chat', {
    text: 'Ordinary message',
    mode: 'start',
    collaborationMode: { mode: 'plan', settings: { model: 'forged' } }
  });
  assert.equal(
    calls.at(-1).params.collaborationMode,
    undefined,
    'Untrusted browser bodies cannot supply the private turn override'
  );
});

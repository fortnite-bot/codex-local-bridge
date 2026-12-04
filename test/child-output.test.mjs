import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { ChildOutputVisibility, visibleChildEvent } from '../src/child-output.mjs';
import { BridgeService } from '../src/service.mjs';
const frame = (method, child, id, extra = {}) => ({
  method,
  params: {
    threadId: child,
    turnId: 'turn',
    ...extra,
    ...(method.startsWith('item/') && !['item/started', 'item/completed'].includes(method)
      ? { itemId: id }
      : { item: { id, type: 'agentMessage', text: 'Public prefix', ...extra.item } })
  }
});
const started = (child, id, item = {}) => frame('item/started', child, id, { item });
const delta = (child, id, text = ' public delta', extra = {}) =>
  frame('item/agentMessage/delta', child, id, { delta: text, ...extra });

test('phase-less deltas and unlabelled completions never revive a rejected analysis identity', () => {
  const visibility = new ChildOutputVisibility();
  assert.equal(
    visibility.event(started('child', 'private', { phase: 'analysis', text: 'PRIVATE_REASONING' })),
    null
  );
  assert.equal(visibility.event(delta('child', 'private', 'PRIVATE_REASONING')), null);
  assert.equal(
    visibility.event(
      frame('item/completed', 'child', 'private', { item: { text: 'PRIVATE_REASONING' } })
    ),
    null
  );
  assert.deepEqual(
    visibility.snapshot('child', [
      { item: { id: 'private', type: 'agentMessage', text: 'PRIVATE_REASONING' } }
    ]),
    []
  );
  assert.deepEqual(visibility.current('child'), []);
});

test('unknown identities fail closed; passive public history enables only subsequent deltas for that child', () => {
  const visibility = new ChildOutputVisibility();
  assert.equal(visibleChildEvent(delta('child', 'reply', 'PRIVATE_UNKNOWN')), null);
  assert.equal(visibility.event(delta('child', 'reply', 'PRIVATE_UNKNOWN')), null);
  const snapshot = visibility.snapshot('child', [
    {
      turnId: 'turn',
      privateRequest: 'PRIVATE_CALLBACK',
      item: { id: 'reply', type: 'agentMessage', text: 'Public prefix' }
    }
  ]);
  assert.doesNotMatch(JSON.stringify(snapshot), /PRIVATE/);
  assert.equal(visibility.event(delta('other', 'reply')), null);
  assert.equal(visibility.event(delta('child', 'reply')).params.delta, ' public delta');
  assert.equal(visibility.current('child')[0].item.text, 'Public prefix public delta');
  assert.doesNotMatch(JSON.stringify(visibility.current('child')), /PRIVATE/);
});

test('accepted public type and turn cannot be substituted; callbacks never become output', () => {
  const visibility = new ChildOutputVisibility();
  assert.ok(visibility.event(started('child', 'reply')));
  assert.equal(
    visibility.event({
      ...delta('child', 'reply'),
      params: { ...delta('child', 'reply').params, turnId: 'other_turn' }
    }),
    null
  );
  assert.equal(visibility.event({ ...delta('child', 'reply'), method: 'item/plan/delta' }), null);
  assert.equal(
    visibility.event(
      frame('item/permissions/requestApproval', 'child', 'reply', { request: 'PRIVATE_CALLBACK' })
    ),
    null
  );
  assert.equal(
    visibility.event(delta('child', 'reply', 'PRIVATE_REASONING', { channel: 'analysis' })),
    null
  );
  assert.equal(visibility.event(delta('child', 'reply', 'PRIVATE_REASONING')), null);
});

test('canonical and legacy aliases share rejection tombstones', () => {
  const visibility = new ChildOutputVisibility();
  visibility.snapshot(
    'child',
    [{ turnId: 'turn', item: { id: 'legacy', type: 'agentMessage', text: 'Public' } }],
    (item) => ({ ...item, id: 'canonical', bridgeLegacyId: item.id })
  );
  assert.equal(
    visibility.event(delta('child', 'legacy', 'PRIVATE_REASONING', { phase: 'analysis' })),
    null
  );
  assert.equal(visibility.event(delta('child', 'canonical', 'PRIVATE_REASONING')), null);
  assert.deepEqual(
    visibility.snapshot('child', [
      {
        item: {
          id: 'canonical',
          bridgeLegacyId: 'legacy',
          type: 'agentMessage',
          text: 'PRIVATE_REASONING'
        }
      }
    ]),
    []
  );
});

test('shared supervisor/native projection applies a source delta once and rejects late completed-item deltas', () => {
  const visibility = new ChildOutputVisibility();
  visibility.event(started('child', 'reply'));
  const update = delta('child', 'reply');
  assert.equal(visibility.event(update), visibility.event(update));
  assert.equal(visibility.current('child')[0].item.text, 'Public prefix public delta');
  assert.ok(
    visibility.event(frame('item/completed', 'child', 'reply', { item: { text: 'Public final' } }))
  );
  assert.equal(visibility.event(delta('child', 'reply', 'PRIVATE_LATE')), null);
  assert.equal(visibility.current('child')[0].item.text, 'Public final');
});

test('bounded tracking retains existing rejection decisions and resets to unknown on owner changes', () => {
  const visibility = new ChildOutputVisibility({ maxChildren: 1, maxItems: 2 });
  visibility.event(started('child', 'private', { phase: 'analysis' }));
  visibility.event(started('child', 'public'));
  visibility.event(started('child', 'overflow'));
  assert.equal(visibility.event(delta('child', 'private', 'PRIVATE_REASONING')), null);
  assert.equal(visibility.event(delta('child', 'overflow')), null);
  visibility.forget('child');
  assert.equal(visibility.event(delta('child', 'public')), null);
  visibility.snapshot('child', [
    { item: { id: 'public', type: 'agentMessage', text: 'Recovered' } }
  ]);
  assert.ok(visibility.event(delta('child', 'public')));
});

test('passive child snapshots cannot launder previously unknown live-cache deltas into public output', async (t) => {
  const rpc = new EventEmitter();
  let history = [];
  rpc.epoch = 1;
  rpc.request = async (method, params) =>
    method === 'thread/read'
      ? { thread: { id: params.threadId } }
      : { data: history, nextCursor: null };
  const service = new BridgeService(rpc, { workspaces: [] });
  t.after(() => service.dispose());
  const projected = [];
  service.on('event', (event) => {
    if (event.method === 'bridge/agentOutput') projected.push(event);
  });
  service.publicItem('parent', {
    id: 'tool',
    type: 'collabAgentToolCall',
    receiverThreadIds: ['child']
  });
  rpc.emit('notification', delta('child', 'unknown', 'PRIVATE_UNKNOWN'));
  rpc.emit(
    'notification',
    started('child', 'private', { channel: 'analysis', text: 'PRIVATE_REASONING' })
  );
  rpc.emit('notification', delta('child', 'private', 'PRIVATE_REASONING'));
  rpc.emit(
    'notification',
    frame('item/completed', 'child', 'private', { item: { text: 'PRIVATE_REASONING' } })
  );
  assert.equal(projected.length, 0);
  assert.deepEqual((await service.transcript('child')).items, []);
  history = [
    {
      turnId: 'turn',
      item: { id: 'unknown', type: 'agentMessage', text: 'Public recovered prefix' }
    }
  ];
  assert.equal((await service.transcript('child')).items[0].item.text, 'Public recovered prefix');
  rpc.emit('notification', delta('child', 'unknown', ' public suffix'));
  const recovered = await service.transcript('child');
  assert.equal(recovered.items[0].item.text, 'Public recovered prefix public suffix');
  assert.doesNotMatch(JSON.stringify([...projected, recovered]), /PRIVATE/);
});

test('seeding a multi-message child history preserves native order without duplicating snapshot entries', async (t) => {
  const rpc = new EventEmitter();
  rpc.epoch = 1;
  rpc.request = async (method, params) =>
    method === 'thread/read'
      ? { thread: { id: params.threadId } }
      : {
          data: ['latest', 'middle', 'first'].map((id) => ({
            turnId: 'turn',
            item: { id, type: 'agentMessage', text: id }
          })),
          nextCursor: null
        };
  const service = new BridgeService(rpc, { workspaces: [] });
  t.after(() => service.dispose());
  const first = await service.transcript('child');
  assert.deepEqual(
    first.items.map((entry) => entry.item.id),
    ['latest', 'middle', 'first']
  );
  rpc.emit('notification', delta('child', 'latest', ' visible'));
  const next = await service.transcript('child');
  assert.deepEqual(
    next.items.map((entry) => entry.item.id),
    ['latest', 'middle', 'first']
  );
  assert.equal(next.items[0].item.text, 'latest visible');
});

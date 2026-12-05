import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { EventEmitter } from 'node:events';
import { parse } from 'acorn';

const source = fs.readFileSync(new URL('../scripts/chat-supervisor.mjs', import.meta.url), 'utf8');
const declaration = parse(source, { ecmaVersion: 'latest', sourceType: 'module' }).body.find(
  (node) =>
    node.type === 'ExportNamedDeclaration' && node.declaration?.id?.name === 'supervisorMain'
).declaration;
const turn = () => new Promise((resolve) => setImmediate(resolve));

function fixture() {
  let release,
    handshakes = 0,
    opens = 0,
    socket;
  const gate = new Promise((resolve) => {
      release = resolve;
    }),
    logs = [],
    diagnostics = [],
    timers = new Set();
  class Channel {
    constructor() {
      this.ready = false;
    }
    async offer() {
      return { kind: 'offer' };
    }
    async handshake(frame) {
      handshakes++;
      if (frame.kind !== 'hello') throw Error('SECRET_MUST_NOT_BE_PRINTED');
      await gate;
      this.ready = true;
    }
    async seal(frame) {
      return frame;
    }
    async open(frame) {
      opens++;
      if (frame.invalid) throw Error('SECRET_MUST_NOT_BE_PRINTED');
      return frame;
    }
  }
  class Socket extends EventEmitter {
    constructor(url, protocol, options) {
      super();
      Object.assign(this, { url, protocol, options, sent: [], closeCalls: 0, closing: false });
      socket = this;
    }
    emit(name, ...args) {
      if (name === 'message' && args[0] && args[0].byteLength === undefined)
        args[0].byteLength = 128;
      return super.emit(name, ...args);
    }
    send(frame) {
      if (this.closing) throw Error('Send after close');
      this.sent.push(frame);
    }
    close() {
      if (this.closing) return;
      this.closing = true;
      this.closeCalls++;
      queueMicrotask(() => this.emit('close'));
    }
  }
  const context = vm.createContext({
    fs: {
      realpathSync: (value) => value,
      readFileSync: (file) =>
        path.basename(file) === 'config.json'
          ? JSON.stringify({ webHost: '127.0.0.1', webPort: 12345 })
          : 'synthetic-token-only'
    },
    path,
    WebSocket: Socket,
    SecureChannel: Channel,
    encryptedProtocol: 'fixture-encrypted',
    structuredClone,
    setTimeout(callback, delay) {
      const timer = { callback, delay };
      timers.add(timer);
      return timer;
    },
    clearTimeout(timer) {
      timers.delete(timer);
    },
    console: {
      log: (value) => logs.push(String(value)),
      error: (value) => diagnostics.push(JSON.parse(value))
    }
  });
  vm.runInContext(
    source.slice(declaration.start, declaration.end) + '\nglobalThis.run=supervisorMain;',
    context
  );
  const watching = context.run([
    'watch',
    '--runtime',
    path.resolve('synthetic-runtime'),
    '--parent',
    'main_chat'
  ]);
  let outcome = 'pending';
  watching.then(
    () => (outcome = 'closed'),
    () => (outcome = 'failed')
  );
  return {
    watching,
    logs,
    diagnostics,
    timers,
    release,
    get socket() {
      return socket;
    },
    get handshakes() {
      return handshakes;
    },
    get opens() {
      return opens;
    },
    get outcome() {
      return outcome;
    }
  };
}

test('supervisor watch serializes a hello and immediate live events while key derivation is pending', async () => {
  const f = fixture();
  f.socket.emit('open');
  await turn();
  f.socket.emit('message', { kind: 'hello' });
  f.socket.emit('message', {
    id: 2,
    result: {
      data: [{ parentThreadId: 'main_chat', closed: false, workers: [{ threadId: 'child_one' }] }]
    }
  });
  f.socket.emit('message', {
    event: {
      method: 'bridge/supervisorActivity',
      params: {
        threadId: 'main_chat',
        childThreadId: 'child_one',
        output: { method: 'item/agentMessage/delta', text: 'PRIVATE_PROMPT_MUST_STAY_HIDDEN' }
      }
    }
  });
  f.socket.emit('message', {
    event: {
      method: 'bridge/supervisorChanged',
      params: {
        threadId: 'main_chat',
        group: {
          parentThreadId: 'main_chat',
          closed: false,
          workers: [
            {
              threadId: 'child_one',
              state: 'running',
              taskText: 'PRIVATE_TASK_MUST_STAY_HIDDEN',
              pendingTask: 'PRIVATE_PENDING_MUST_STAY_HIDDEN'
            }
          ]
        }
      }
    }
  });
  await turn();
  assert.equal(f.handshakes, 1);
  assert.equal(f.socket.closeCalls, 0);
  assert.equal(f.opens, 0);
  f.release();
  await turn();
  await turn();
  assert.equal(f.handshakes, 1);
  assert.equal(f.opens, 3);
  assert.equal(f.socket.closeCalls, 0);
  assert.equal(
    f.outcome,
    'pending',
    'A healthy stream stays open instead of being replaced by polling'
  );
  assert.deepEqual(
    f.socket.sent.slice(1).map((frame) => JSON.parse(JSON.stringify(frame))),
    [
      { id: 1, subscribe: 'main_chat' },
      { id: 2, path: '/api/supervisors?parentThreadId=main_chat' },
      { id: 3, path: '/api/attention' }
    ]
  );
  const text = f.logs.join('\n');
  assert.match(text, /"stream":"connected"/);
  assert.match(text, /item\/agentMessage\/delta/);
  for (const secret of ['PRIVATE_PROMPT', 'PRIVATE_TASK', 'PRIVATE_PENDING', 'SECRET_MUST_NOT'])
    assert.equal(text.includes(secret), false);
  f.socket.close();
  await f.watching;
  assert.equal(f.timers.size, 0);
});

test('a malformed encrypted frame closes once without dispatching queued events or exposing error content', async () => {
  const f = fixture();
  f.socket.emit('open');
  f.socket.emit('message', { kind: 'hello' });
  f.release();
  await turn();
  f.socket.emit('message', { invalid: true });
  f.socket.emit('message', {
    event: {
      method: 'bridge/supervisorActivity',
      params: { threadId: 'main_chat', output: { method: 'MUST_NOT_DISPATCH' } }
    }
  });
  await assert.rejects(f.watching, /Invalid supervisor stream/);
  await turn();
  assert.equal(f.socket.closeCalls, 1);
  assert.equal(f.logs.join('\n').includes('MUST_NOT_DISPATCH'), false);
  assert.equal(f.logs.join('\n').includes('SECRET_MUST_NOT'), false);
  assert.equal(JSON.stringify(f.diagnostics).includes('SECRET_MUST_NOT'), false);
  assert.equal(f.diagnostics[0].reason, 'channel_open_failed');
  assert.equal(f.timers.size, 0);
});

test('closing a watch during handshake prevents late subscriptions and late connected output', async () => {
  const f = fixture();
  f.socket.emit('open');
  await turn();
  f.socket.emit('message', { kind: 'hello' });
  await turn();
  f.socket.close();
  await f.watching;
  f.release();
  await turn();
  assert.equal(f.socket.sent.length, 1);
  assert.equal(f.logs.length, 0);
  assert.equal(f.handshakes, 1);
  assert.equal(f.timers.size, 0);
});

test('pending stream frames remain bounded while a handshake cannot finish', async () => {
  const f = fixture();
  f.socket.emit('message', { kind: 'hello' });
  await turn();
  for (let n = 0; n < 260; n++)
    f.socket.emit('message', {
      event: { method: 'bridge/supervisorActivity', params: { threadId: 'main_chat' } }
    });
  await assert.rejects(f.watching, /Invalid supervisor stream/);
  f.release();
  await turn();
  assert.equal(f.handshakes, 1);
  assert.equal(f.socket.closeCalls, 1);
  assert.equal(f.opens, 0);
  assert.equal(f.logs.length, 0);
  assert.equal(f.timers.size, 0);
});

test('a normal short-event burst above32 frames drains without losing supervision', async () => {
  const f = fixture();
  f.socket.emit('open');
  f.socket.emit('message', { kind: 'hello' });
  f.release();
  await turn();
  for (let n = 0; n < 100; n++)
    f.socket.emit('message', {
      event: {
        method: 'bridge/supervisorActivity',
        params: {
          threadId: 'main_chat',
          childThreadId: 'child_one',
          output: { method: 'item/agentMessage/delta', text: 'PRIVATE_BURST_CONTENT' }
        }
      }
    });
  await turn();
  await turn();
  assert.equal(f.outcome, 'pending');
  assert.equal(f.socket.closeCalls, 0);
  assert.equal(f.opens, 100);
  assert.equal(f.logs.filter((line) => line.includes('bridge/supervisorActivity')).length, 100);
  assert.equal(f.logs.join('\n').includes('PRIVATE_BURST_CONTENT'), false);
  assert.equal(f.diagnostics.length, 0);
  f.socket.close();
  await f.watching;
});

test('pending encrypted bytes stay bounded even below the frame-count limit', async () => {
  const f = fixture();
  f.socket.emit('message', { kind: 'hello' });
  await turn();
  for (let n = 0; n < 9; n++)
    f.socket.emit('message', {
      byteLength: 4 * 1024 * 1024,
      event: { method: 'bridge/attention', params: { data: [] } }
    });
  await assert.rejects(f.watching, /pending_byte_limit/);
  f.release();
  await turn();
  assert.equal(f.socket.closeCalls, 1);
  assert.equal(f.diagnostics[0].reason, 'pending_byte_limit');
  assert.ok(f.diagnostics[0].queuedBytes <= 32 * 1024 * 1024);
  assert.ok(f.diagnostics[0].queued < 256);
  assert.equal(f.opens, 0);
  assert.equal(f.logs.length, 0);
});

test('transport diagnostics expose a fixed code without logging arbitrary errors', async () => {
  const f = fixture();
  f.socket.emit(
    'error',
    Object.assign(Error('PRIVATE_TRANSPORT_ERROR'), { code: 'WS_ERR_UNSUPPORTED_MESSAGE_LENGTH' })
  );
  await assert.rejects(f.watching, /frame_too_large/);
  assert.equal(f.diagnostics[0].reason, 'frame_too_large');
  assert.equal(JSON.stringify(f.diagnostics).includes('PRIVATE_TRANSPORT_ERROR'), false);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { once } from 'node:events';
import { NativeQueueHost } from '../editor-owner/native-queue-host.cjs';
import { EditorHostClient } from '../editor-owner/editor-host-client.cjs';
import { EditorHostHub } from '../src/editor-host-hub.mjs';
import { SecureChannel, encryptedProtocol } from '../public/channel-crypto.js';
import { installLiveSocket } from '../src/live-socket.mjs';
import auth from '../editor-owner/editor-channel-auth.cjs';

const queuePath = path.join(os.tmpdir(), 'independent-draft-fixture', 'queued-follow-ups.json');
const revision = '11111111-2222-4333-8444-555555555555:1';
function draftPort() {
  return {
    installed: 0,
    closed: 0,
    calls: [],
    install() {
      this.installed++;
    },
    close() {
      this.closed++;
    },
    async snapshot(threadId) {
      return {
        draft: {
          threadId,
          text: 'Synthetic buffered draft',
          revision,
          canWriteText: true,
          hasRichContext: false
        },
        preservesNativeContext: true
      };
    },
    async compareAndSet(request) {
      this.calls.push(request);
      return { applied: true, conflict: false, revision };
    }
  };
}

test('standalone draft capability, snapshot and validated CAS never require native queue discovery', async () => {
  const port = draftPort();
  let acquisitions = 0,
    discoveryClosed = 0;
  const host = new NativeQueueHost({
    queuePath,
    getDraftHost: async () => {
      acquisitions++;
      return port;
    },
    closeDraftDiscovery() {
      discoveryClosed++;
    }
  });
  host.discovery.discover = () => {
    throw Error('Unsupported queue discovery must not gate drafts');
  };
  assert.deepEqual(await host.draftCapabilities(), { nativeDraftVersion: 1 });
  assert.equal((await host.draftSnapshot('owned')).draft.text, 'Synthetic buffered draft');
  const request = {
    threadId: 'owned',
    expectedRevision: revision,
    text: 'Updated multiline\ndraft'
  };
  await host.draftCompareAndSet(request);
  await assert.rejects(host.draftCompareAndSet({ ...request, bypass: true }), {
    code: 'invalid_native_queue_operation'
  });
  assert.deepEqual(port.calls, [request]);
  assert.equal(acquisitions, 1);
  assert.equal(port.installed, 1);
  host.close();
  host.close();
  assert.equal(port.closed, 1);
  assert.equal(discoveryClosed, 1);
});

test('retirement closes a late owned draft acquisition exactly once', async () => {
  const port = draftPort();
  let resolve;
  const host = new NativeQueueHost({
    queuePath,
    getDraftHost: () =>
      new Promise((done) => {
        resolve = done;
      })
  });
  const pending = host.draftCapabilities();
  await Promise.resolve();
  host.close();
  resolve(port);
  await assert.rejects(pending, /closed/);
  assert.equal(port.closed, 1);
  assert.equal(port.installed, 0);
});

test('borrowed bootstrap draft facade survives retiring a queue host', async () => {
  const shared = draftPort();
  const facade = () => ({
    install() {},
    close() {},
    snapshot: (id) => shared.snapshot(id),
    compareAndSet: (body) => shared.compareAndSet(body)
  });
  for (let n = 0; n < 2; n++) {
    const host = new NativeQueueHost({ queuePath, getDraftHost: async () => facade() });
    assert.equal((await host.draftSnapshot('owned')).draft.threadId, 'owned');
    host.close();
  }
  assert.equal(shared.closed, 0);
});

test('encrypted editor channel keeps standalone drafts when queue capability discovery fails', async (t) => {
  const token = 'synthetic-only',
    server = http.createServer();
  const hub = new EditorHostHub(server, token, { allowedQueueFiles: () => [queuePath] });
  installLiveSocket(server, {
    localUpgradePaths: ['/api/owner', auth.endpoint],
    validate() {
      throw Error('Wrong channel');
    },
    authorized: () => false,
    clients: new Set(),
    threadStreams: {},
    streamId: 'fixture',
    dispatch: async () => {
      throw Error('Wrong channel');
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = draftPort();
  let closed = 0;
  const native = {
    snapshot: async () => {
      throw Error('Native queue contract unavailable');
    },
    draftCapabilities: async () => ({ nativeDraftVersion: 1 }),
    draftSnapshot: (id) => port.snapshot(id),
    draftCompareAndSet: (body) => port.compareAndSet(body),
    close() {
      closed++;
    }
  };
  const client = new EditorHostClient({
    getConnection: async () => ({
      url: `ws://127.0.0.1:${server.address().port}${auth.endpoint}`,
      token,
      queuePath,
      version: 'fixture'
    }),
    getNativeHost: async () => native,
    loadChannel: async () => ({ SecureChannel, encryptedProtocol }),
    retryMs: 100000
  });
  t.after(() => {
    client.stop();
    hub.close();
    server.close();
  });
  const online = once(client, 'online');
  client.start();
  await online;
  assert.equal(hub.status(queuePath).writable, false);
  assert.equal([...hub.hosts.values()][0].nativeDraftVersion, 1);
  assert.equal(closed, 0);
  assert.equal(
    (await hub.request(queuePath, 'draftSnapshot', { threadId: 'owned' })).draft.threadId,
    'owned'
  );
  await hub.request(queuePath, 'draftCompareAndSet', {
    threadId: 'owned',
    expectedRevision: revision,
    text: 'Phone draft'
  });
  assert.equal(port.calls.length, 1);
  await assert.rejects(
    hub.request(queuePath, 'mutate', {
      threadId: 'owned',
      kind: 'remove',
      id: 'one',
      expectedRevision: 'a'.repeat(64)
    })
  );
  native.snapshot = async () => ({
    queueEditingVersion: 2,
    revision: 'a'.repeat(64),
    ids: [],
    count: 0
  });
  native.mutate = async () => {
    throw Object.assign(Error('Queue interface retired'), { code: 'native_queue_unsupported' });
  };
  const refreshed = once(client, 'online');
  client.refresh();
  await refreshed;
  assert.equal(closed, 1);
  assert.equal(hub.status(queuePath).writable, true);
  const changed = once(hub, 'changed');
  await assert.rejects(
    hub.request(queuePath, 'mutate', {
      threadId: 'owned',
      kind: 'remove',
      id: 'one',
      expectedRevision: 'a'.repeat(64)
    }),
    { code: 'native_queue_unsupported' }
  );
  await changed;
  assert.equal(hub.status(queuePath).writable, false);
  assert.equal(closed, 1, 'Queue-only incompatibility must not retire the live draft port');
  assert.equal(
    (await hub.request(queuePath, 'draftSnapshot', { threadId: 'owned' })).draft.threadId,
    'owned'
  );
  client.stop();
  assert.equal(closed, 2);
});

async function independentChannel(t, native, ChannelClass = SecureChannel) {
  const server = http.createServer(),
    token = 'synthetic-only';
  const hub = new EditorHostHub(server, token, { allowedQueueFiles: () => [queuePath] });
  installLiveSocket(server, {
    localUpgradePaths: ['/api/owner', auth.endpoint],
    validate() {
      throw Error('Wrong channel');
    },
    authorized: () => false,
    clients: new Set(),
    threadStreams: {},
    streamId: 'fixture',
    dispatch: async () => {}
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const client = new EditorHostClient({
    getConnection: async () => ({
      url: `ws://127.0.0.1:${server.address().port}${auth.endpoint}`,
      token,
      queuePath,
      version: 'fixture'
    }),
    getNativeHost: async () => native,
    loadChannel: async () => ({ SecureChannel: ChannelClass, encryptedProtocol }),
    retryMs: 100000
  });
  t.after(() => {
    client.stop();
    hub.close();
    server.close();
  });
  const online = once(client, 'online');
  client.start();
  await online;
  return { hub, client };
}

test(
  'a pending queue probe upgrades all named capabilities on the existing authenticated draft channel',
  { timeout: 3000 },
  async (t) => {
    let resolve;
    const pending = new Promise((done) => {
      resolve = done;
    });
    const port = draftPort();
    const native = {
      draftCapabilities: async () => ({ nativeDraftVersion: 1 }),
      draftSnapshot: (id) => port.snapshot(id),
      draftCompareAndSet: (body) => port.compareAndSet(body),
      snapshot: () => pending,
      serverQueueInfo() {},
      observeServerQueue() {},
      dispatch() {},
      admit() {},
      close() {}
    };
    const { hub, client } = await independentChannel(t, native);
    const socket = client.socket;
    assert.equal(hub.status(queuePath).writable, false);
    assert.equal(
      (await hub.request(queuePath, 'draftSnapshot', { threadId: 'owned' })).draft.threadId,
      'owned'
    );
    const changed = once(hub, 'changed');
    resolve({
      queueEditingVersion: 2,
      serverQueueVersion: 1,
      nativeDispatchVersion: 1,
      nativeAdmissionVersion: 2,
      protectedUploadsVersion: 1
    });
    await changed;
    assert.equal(client.socket, socket);
    const host = [...hub.hosts.values()][0];
    assert.equal(host.writable, true);
    assert.deepEqual(
      [
        host.queueEditingVersion,
        host.serverQueueVersion,
        host.nativeDispatchVersion,
        host.nativeAdmissionVersion,
        host.protectedUploadsVersion,
        host.nativeDraftVersion
      ],
      [2, 1, 1, 2, 1, 1]
    );
  }
);

test(
  'late queue results after stop cannot publish capabilities or restart the retired channel',
  { timeout: 3000 },
  async (t) => {
    let resolve,
      published = 0;
    const pending = new Promise((done) => {
      resolve = done;
    });
    class TrackingChannel extends SecureChannel {
      seal(frame) {
        if (frame.type === 'capabilities') published++;
        return super.seal(frame);
      }
    }
    const port = draftPort();
    const native = {
      draftCapabilities: async () => ({ nativeDraftVersion: 1 }),
      draftSnapshot: (id) => port.snapshot(id),
      draftCompareAndSet: (body) => port.compareAndSet(body),
      snapshot: () => pending,
      close() {}
    };
    const { client } = await independentChannel(t, native, TrackingChannel);
    client.stop();
    resolve({ queueEditingVersion: 2 });
    await new Promise((done) => setImmediate(done));
    assert.equal(published, 0);
    assert.equal(client.socket, null);
  }
);

test(
  'authenticated capability updates reject unknown versions, hidden fields and partial grants',
  { timeout: 5000 },
  async (t) => {
    for (const kind of ['version', 'extra', 'partial', 'draft-upgrade']) {
      await t.test(kind, async (t) => {
        let resolve;
        const pending = new Promise((done) => {
          resolve = done;
        });
        class InvalidCapabilities extends SecureChannel {
          seal(frame) {
            if (frame.type === 'capabilities') {
              frame = { ...frame };
              if (kind === 'version') frame.serverQueueVersion = 2;
              if (kind === 'extra') frame.execute = 'never accepted';
              if (kind === 'partial') frame = { type: 'capabilities', writable: true };
              if (kind === 'draft-upgrade') frame.nativeDraftVersion = 0;
            }
            return super.seal(frame);
          }
        }
        const port = draftPort();
        const native = {
          draftCapabilities: async () => ({ nativeDraftVersion: 1 }),
          draftSnapshot: (id) => port.snapshot(id),
          draftCompareAndSet: (body) => port.compareAndSet(body),
          snapshot: () => pending,
          close() {}
        };
        const { hub, client } = await independentChannel(t, native, InvalidCapabilities);
        const offline = once(client, 'offline'),
          retired = once(hub, 'changed');
        resolve({ queueEditingVersion: 2 });
        await offline;
        await retired;
        assert.equal(hub.hosts.size, 0);
      });
    }
  }
);

function readinessHost(probe) {
  const port = draftPort();
  let notify,
    disposed = 0;
  port.subscribeQueueReadiness = (listener) => {
    notify = listener;
    listener({ status: 'ready' });
    return {
      dispose() {
        disposed++;
      }
    };
  };
  const host = new NativeQueueHost({ queuePath, getDraftHost: async () => port });
  host.snapshot = probe;
  return { host, port, notify: (state) => notify(state), disposed: () => disposed };
}

test(
  'ready-before-initial-failure retries once and upgrades the same draft socket',
  { timeout: 3000 },
  async (t) => {
    let reject,
      calls = 0;
    const first = new Promise((_resolve, fail) => {
      reject = fail;
    });
    const f = readinessHost(async () => (++calls === 1 ? first : { queueEditingVersion: 2 }));
    const { hub, client } = await independentChannel(t, f.host);
    const socket = client.socket,
      changed = once(hub, 'changed');
    await hub.request(queuePath, 'draftCompareAndSet', {
      threadId: 'owned',
      expectedRevision: revision,
      text: 'Pending draft remains usable'
    });
    reject(Object.assign(Error('Initializing'), { code: 'native_queue_unavailable', status: 503 }));
    await changed;
    assert.equal(calls, 2);
    assert.equal(client.socket, socket);
    assert.equal(hub.status(queuePath).writable, true);
    assert.equal(f.port.calls.length, 1);
  }
);

test(
  'a later connection-ready edge recovers transient queue failure without progress polling',
  { timeout: 3000 },
  async (t) => {
    let calls = 0;
    const f = readinessHost(async () => {
      if (++calls <= 2)
        throw Object.assign(Error('Initializing'), { code: 'native_queue_unavailable' });
      return { queueEditingVersion: 2 };
    });
    const { hub, client } = await independentChannel(t, f.host);
    await new Promise((done) => setImmediate(done));
    const socket = client.socket;
    assert.equal(calls, 2, 'Only one initial retry is allowed for the current readiness epoch');
    for (let n = 0; n < 20; n++) {
      f.notify({ status: 'ready' });
      f.notify({ status: 'streaming' });
    }
    await new Promise((done) => setImmediate(done));
    assert.equal(calls, 2);
    const changed = once(hub, 'changed');
    f.notify({ status: 'disconnected' });
    f.notify({ status: 'ready' });
    await changed;
    assert.equal(calls, 3);
    assert.equal(client.socket, socket);
    assert.equal(hub.status(queuePath).writable, true);
    client.stop();
    assert.equal(f.disposed(), 1);
    f.notify({ status: 'disconnected' });
    f.notify({ status: 'ready' });
    await new Promise((done) => setImmediate(done));
    assert.equal(calls, 3);
  }
);

test(
  'permanent queue incompatibility ignores subsequent readiness edges',
  { timeout: 3000 },
  async (t) => {
    let calls = 0;
    const f = readinessHost(async () => {
      calls++;
      throw Object.assign(Error('Unsupported'), { code: 'native_queue_unsupported' });
    });
    const { hub } = await independentChannel(t, f.host);
    for (let n = 0; n < 10; n++) {
      f.notify({ status: 'disconnected' });
      f.notify({ status: 'ready' });
    }
    await new Promise((done) => setImmediate(done));
    assert.equal(calls, 1);
    assert.equal(hub.status(queuePath).writable, false);
    assert.equal(
      (await hub.request(queuePath, 'draftSnapshot', { threadId: 'owned' })).draft.threadId,
      'owned'
    );
  }
);

test(
  'readiness recovery keeps an in-flight draft CAS and never replays it',
  { timeout: 3000 },
  async (t) => {
    let probes = 0,
      writes = 0,
      finish,
      entered;
    const began = new Promise((done) => {
      entered = done;
    });
    const pending = new Promise((done) => {
      finish = done;
    });
    const f = readinessHost(async () => {
      if (++probes <= 2)
        throw Object.assign(Error('Initializing'), { code: 'native_queue_unavailable' });
      return { queueEditingVersion: 2 };
    });
    f.port.compareAndSet = async () => {
      writes++;
      entered();
      return pending;
    };
    const { hub, client } = await independentChannel(t, f.host);
    const socket = client.socket;
    const writing = hub.request(queuePath, 'draftCompareAndSet', {
      threadId: 'owned',
      expectedRevision: revision,
      text: 'Single draft change'
    });
    await began;
    const changed = once(hub, 'changed');
    f.notify({ status: 'unavailable' });
    f.notify({ status: 'ready' });
    await changed;
    finish({ applied: true, conflict: false, revision });
    assert.equal((await writing).applied, true);
    assert.equal(writes, 1);
    assert.equal(client.socket, socket);
  }
);

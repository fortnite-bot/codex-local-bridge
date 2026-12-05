import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Session } from 'node:inspector';
import { NativeViewDiscovery } from '../editor-owner/native-view-discovery.cjs';

// Real same-process inspector, renamed provider and no queue/coordinator objects.
class ComposerProviderFixture {
  constructor(root) {
    this.extensionUri = {
      scheme: 'file',
      authority: '',
      path: (process.platform === 'win32' ? '/' : '') + root.replaceAll('\\', '/'),
      query: '',
      fragment: ''
    };
    this.editorPanels = new Map();
    this.sidebarViews = new Set();
    this.buffer = 'UNSENT_NATIVE_BUFFER';
  }
  initializeWebview() {}
  getReadySidebarView() {}
  resolveWebviewView() {}
  openCustomDocument() {}
}
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-view-discovery-'));
  t.after(() => {
    const resolved = fs.realpathSync(root);
    assert.equal(path.dirname(resolved), fs.realpathSync(os.tmpdir()));
    assert.ok(path.basename(resolved).startsWith('bridge-view-discovery-'));
    fs.rmSync(resolved, { recursive: true, force: true });
  });
  const extension = {
    id: 'openai.chatgpt',
    extensionPath: root,
    packageJSON: { publisher: 'openai', name: 'chatgpt', version: '26.1201.41126' }
  };
  return { root, extension };
}
const handoffs = () =>
  Object.getOwnPropertyNames(globalThis).filter((key) =>
    key.startsWith('__codexBridgeNativeView_')
  );

test('a standalone native view is discovered without any queue, manager, lock or coordinator', async (t) => {
  const f = fixture(t),
    view = new ComposerProviderFixture(f.root);
  let connects = 0,
    disconnects = 0,
    releases = 0,
    queries = 0;
  class CountedSession extends Session {
    connect() {
      connects++;
      return super.connect();
    }
    disconnect() {
      disconnects++;
      return super.disconnect();
    }
    post(method, ...rest) {
      if (method === 'Runtime.releaseObjectGroup') releases++;
      if (method === 'Runtime.queryObjects') queries++;
      return super.post(method, ...rest);
    }
  }
  const discovery = new NativeViewDiscovery({
    extension: f.extension,
    SessionClass: CountedSession
  });
  t.after(() => discovery.close());
  const [a, b] = await Promise.all([discovery.discover(), discovery.discover()]);
  assert.equal(a, view);
  assert.equal(b, view);
  assert.equal(view.buffer, 'UNSENT_NATIVE_BUFFER');
  assert.equal(connects, 1);
  assert.equal(disconnects, 1);
  assert.equal(releases, 1);
  assert.equal(queries, 2);
  assert.deepEqual(handoffs(), []);
});

test('two live providers for the official path are ambiguous and leave both native buffers intact', async (t) => {
  const f = fixture(t),
    views = [new ComposerProviderFixture(f.root), new ComposerProviderFixture(f.root)];
  const discovery = new NativeViewDiscovery({ extension: f.extension });
  t.after(() => discovery.close());
  await assert.rejects(discovery.discover(), (error) => error.code === 'native_draft_unavailable');
  assert.ok(views.every((v) => v.buffer === 'UNSENT_NATIVE_BUFFER'));
  assert.deepEqual(handoffs(), []);
});

test('similar providers from other extension roots and wrong URI formats cannot establish ownership', async (t) => {
  const f = fixture(t),
    outside = fixture(t),
    unrelated = new ComposerProviderFixture(outside.root);
  const discovery = new NativeViewDiscovery({ extension: f.extension });
  t.after(() => discovery.close());
  await assert.rejects(discovery.discover());
  const view = new ComposerProviderFixture(f.root);
  view.extensionUri.scheme = 'https';
  await assert.rejects(discovery.discover());
  view.extensionUri.scheme = 'file';
  view.extensionUri.authority = 'untrusted-host';
  await assert.rejects(discovery.discover());
  view.extensionUri.authority = '';
  view.sidebarViews = [];
  await assert.rejects(discovery.discover());
  assert.equal(unrelated.buffer, 'UNSENT_NATIVE_BUFFER');
  assert.deepEqual(handoffs(), []);
});

test('trusted official metadata is required before connecting an inspector', async (t) => {
  const f = fixture(t);
  let connections = 0;
  class ForbiddenSession {
    connect() {
      connections++;
      throw Error('Must not connect');
    }
  }
  for (const extension of [
    { ...f.extension, id: 'other.chatgpt' },
    { ...f.extension, extensionPath: 'relative' },
    {
      ...f.extension,
      packageJSON: { publisher: 'other', name: 'chatgpt', version: '26.1201.41126' }
    },
    { ...f.extension, packageJSON: { publisher: 'openai', name: 'chatgpt', version: 'unknown' } }
  ]) {
    const discovery = new NativeViewDiscovery({ extension, SessionClass: ForbiddenSession });
    await assert.rejects(discovery.discover());
    discovery.close();
  }
  assert.equal(connections, 0);
  assert.deepEqual(handoffs(), []);
});

test('matching raw path still requires the exact real installed extension directory', async (t) => {
  const f = fixture(t),
    view = new ComposerProviderFixture(f.root);
  let reads = 0;
  const discovery = new NativeViewDiscovery({
    extension: f.extension,
    realpath: (value) => {
      reads++;
      return reads === 1 ? value : path.join(value, 'changed-target');
    }
  });
  t.after(() => discovery.close());
  await assert.rejects(discovery.discover());
  assert.equal(reads, 2);
  assert.equal(view.buffer, 'UNSENT_NATIVE_BUFFER');
  assert.deepEqual(handoffs(), []);
});

test('a hung inspector command times out and releases its object group and session', async (t) => {
  const f = fixture(t);
  let disconnects = 0,
    releases = 0;
  class HungSession extends Session {
    post(method, ...rest) {
      if (method === 'Runtime.queryObjects') return;
      if (method === 'Runtime.releaseObjectGroup') releases++;
      return super.post(method, ...rest);
    }
    disconnect() {
      disconnects++;
      return super.disconnect();
    }
  }
  const discovery = new NativeViewDiscovery({
    extension: f.extension,
    SessionClass: HungSession,
    timeoutMs: 25
  });
  t.after(() => discovery.close());
  await assert.rejects(discovery.discover());
  assert.equal(disconnects, 1);
  assert.equal(releases, 1);
  assert.deepEqual(handoffs(), []);
});

test('close cancels a pending discovery and never retains a provider handoff', async (t) => {
  const f = fixture(t);
  let query, started;
  const began = new Promise((resolve) => (started = resolve));
  let disconnects = 0;
  class PendingSession extends Session {
    post(method, ...rest) {
      if (method === 'Runtime.queryObjects') {
        query = rest.at(-1);
        started();
        return;
      }
      return super.post(method, ...rest);
    }
    disconnect() {
      disconnects++;
      return super.disconnect();
    }
  }
  const discovery = new NativeViewDiscovery({
    extension: f.extension,
    SessionClass: PendingSession
  });
  const pending = discovery.discover();
  await began;
  discovery.close();
  await assert.rejects(pending);
  query(null, { objects: { objectId: 'LATE_HANDLE' } });
  assert.equal(disconnects, 1);
  assert.deepEqual(handoffs(), []);
  await assert.rejects(discovery.discover());
});

test('missing inspector support fails closed and clears the private handoff', async (t) => {
  const f = fixture(t);
  class MissingSession {
    connect() {
      throw Error('Unavailable internal inspector');
    }
  }
  const discovery = new NativeViewDiscovery({
    extension: f.extension,
    SessionClass: MissingSession
  });
  await assert.rejects(discovery.discover());
  discovery.close();
  assert.deepEqual(handoffs(), []);
});

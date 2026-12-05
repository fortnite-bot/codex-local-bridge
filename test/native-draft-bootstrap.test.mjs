import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { captureNativeDraftStartup } from '../editor-owner/native-draft-bootstrap.cjs';

function fixture(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-native-bootstrap-'));
  const root = path.join(base, 'official'),
    outside = path.join(base, 'official-other');
  fs.mkdirSync(path.join(root, 'out'), { recursive: true });
  fs.mkdirSync(outside);
  const entry = path.join(root, 'out', 'extension.cjs'),
    peer = path.join(outside, 'extension.cjs');
  fs.writeFileSync(entry, '// synthetic native entry');
  fs.writeFileSync(peer, '// unrelated extension');
  t.after(() => {
    const actual = fs.realpathSync(base);
    assert.equal(path.dirname(actual), fs.realpathSync(os.tmpdir()));
    assert.ok(path.basename(actual).startsWith('bridge-native-bootstrap-'));
    fs.rmSync(actual, { recursive: true, force: true });
  });
  const events = [],
    calls = [],
    hosts = [];
  const window = {
    identity() {
      return this;
    },
    registerWebviewViewProvider(type, provider, ...args) {
      events.push('register-view');
      calls.push({ type, provider, args, receiver: this });
      return { dispose() {} };
    },
    registerCustomEditorProvider(type, provider, ...args) {
      events.push('register-editor');
      calls.push({ type, provider, args, receiver: this });
      return { dispose() {} };
    }
  };
  class Uri {}
  const api = Object.freeze({
    window: Object.freeze(window),
    Uri,
    commands: Object.freeze({ executeCommand() {} })
  });
  const sentinel = { unrelated: true };
  const original = function (request, parent, ...args) {
    calls.push({ request, parent, args, loaderReceiver: this });
    return request === 'vscode' ? api : sentinel;
  };
  const ModuleClass = { _load: original };
  const provider = {
    editorPanels: new Map(),
    getReadySidebarView() {
      return null;
    },
    initializeWebview(view) {
      events.push('native-initialize');
      view.initialized = true;
    },
    resolveWebviewView() {},
    openCustomDocument() {},
    resolveCustomEditor() {}
  };
  let release, fail;
  const activation = new Promise((resolve, reject) => {
    release = resolve;
    fail = reject;
  });
  const extension = {
    id: 'openai.chatgpt',
    extensionPath: root,
    packageJSON: { publisher: 'openai', name: 'chatgpt' },
    isActive: false,
    activate() {
      events.push('activate');
      return activation;
    }
  };
  const createDraftHost = (value) => {
    assert.equal(value, provider);
    const before = value.initializeWebview;
    const wrapper = function (...args) {
      events.push('instrument');
      return Reflect.apply(before, this, args);
    };
    const host = {
      install() {
        events.push('install');
        value.initializeWebview = wrapper;
      },
      close() {
        events.push('close');
        if (value.initializeWebview === wrapper) value.initializeWebview = before;
      }
    };
    hosts.push(host);
    return host;
  };
  return {
    base,
    root,
    entry,
    peer,
    api,
    window,
    provider,
    ModuleClass,
    original,
    sentinel,
    events,
    calls,
    hosts,
    extension,
    release,
    fail,
    createDraftHost
  };
}

test('capture precedes the first native initialization and reuses one host for all expected registrations', async (t) => {
  const f = fixture(t),
    existing = { html: 'UNSENT_NATIVE_BUFFER' };
  f.provider.editorPanels.set({ webview: existing }, { initialRoute: '/local/synthetic' });
  const h = captureNativeDraftStartup(f);
  assert.equal(h.status, 'capturing');
  const api = f.ModuleClass._load('vscode', { filename: f.entry }, false);
  assert.notEqual(api, f.api);
  assert.equal(api.Uri, f.api.Uri);
  assert.equal(api.commands, f.api.commands);
  assert.equal(api.window.identity(), f.window);
  const options = { webviewOptions: { retainContextWhenHidden: true } };
  api.window.registerWebviewViewProvider('chatgpt.sidebarView', f.provider, options);
  const newView = {};
  f.provider.initializeWebview(newView);
  api.window.registerWebviewViewProvider('chatgpt.sidebarSecondaryView', f.provider, options);
  api.window.registerCustomEditorProvider('chatgpt.conversationEditor', f.provider, options);
  assert.deepEqual(f.events, [
    'activate',
    'install',
    'register-view',
    'instrument',
    'native-initialize',
    'register-view',
    'register-editor'
  ]);
  assert.equal(f.hosts.length, 1);
  assert.equal(h.get(f.provider), f.hosts[0]);
  assert.equal(existing.html, 'UNSENT_NATIVE_BUFFER');
  assert.equal(existing.initialized, undefined);
  assert.equal(
    f.calls
      .filter((call) => call.provider)
      .every((call) => call.receiver === f.window && call.args[0] === options),
    true
  );
  f.release();
  assert.equal(await h.ready, 'captured');
  assert.equal(f.ModuleClass._load, f.original);
  assert.equal(h.capturedCount, 1);
  h.close();
  assert.equal(h.get(f.provider), null);
});

test('only vscode loads from the exact real official directory are wrapped', async (t) => {
  const f = fixture(t),
    h = captureNativeDraftStartup(f);
  assert.equal(
    f.ModuleClass._load('vscode', { filename: f.peer }),
    f.api,
    'A similar directory name is not the official extension'
  );
  assert.equal(
    f.ModuleClass._load('vscode', { filename: path.join(f.root, 'missing.cjs') }),
    f.api,
    'Unresolvable parent origin stays unchanged'
  );
  assert.equal(f.ModuleClass._load('node:fs', { filename: f.entry }), f.sentinel);
  const a = f.ModuleClass._load('vscode', { filename: f.entry });
  assert.equal(
    f.ModuleClass._load('vscode', { filename: f.entry }),
    a,
    'The native API facade is stable during activation'
  );
  a.window.registerWebviewViewProvider('unrelated.sidebar', f.provider);
  a.window.registerCustomEditorProvider('chatgpt.sidebarView', f.provider);
  assert.equal(h.capturedCount, 0);
  assert.equal(f.provider.initializeWebview.name, 'initializeWebview');
  f.release();
  assert.equal(await h.ready, 'provider_not_captured');
  h.close();
});

test('realpath origins escaping the official root cannot use the facade', async (t) => {
  const f = fixture(t),
    realpath = (file) => (file === f.entry ? fs.realpathSync(f.peer) : fs.realpathSync(file));
  const h = captureNativeDraftStartup({ ...f, realpath });
  assert.equal(f.ModuleClass._load('vscode', { filename: f.entry }), f.api);
  f.release();
  await h.ready;
  h.close();
});

test('failed activation restores its loader and retires only captured adapters', async (t) => {
  const f = fixture(t),
    h = captureNativeDraftStartup(f);
  const api = f.ModuleClass._load('vscode', { filename: f.entry });
  api.window.registerWebviewViewProvider('chatgpt.sidebarView', f.provider);
  assert.equal(h.capturedCount, 1);
  f.fail(Error('Synthetic activation failure'));
  assert.equal(await h.ready, 'activation_failed');
  assert.equal(f.ModuleClass._load, f.original);
  assert.equal(h.capturedCount, 0);
  assert.equal(h.get(f.provider), null);
  assert.equal(f.events.filter((value) => value === 'close').length, 1);
  h.close();
});

test('a later loader hook keeps ownership and the settled bootstrap becomes a passthrough', async (t) => {
  const f = fixture(t),
    h = captureNativeDraftStartup(f),
    ours = f.ModuleClass._load;
  const later = function (...args) {
    return Reflect.apply(ours, this, args);
  };
  f.ModuleClass._load = later;
  f.release();
  await h.ready;
  assert.equal(f.ModuleClass._load, later);
  assert.equal(f.ModuleClass._load('vscode', { filename: f.entry }), f.api);
  h.close();
  assert.equal(f.ModuleClass._load, later);
});

test('already-active, missing and nonofficial extensions leave every loader and native view unchanged', async (t) => {
  const f = fixture(t);
  f.extension.isActive = true;
  let h = captureNativeDraftStartup(f);
  assert.equal(await h.ready, 'already_active');
  assert.equal(f.ModuleClass._load, f.original);
  assert.deepEqual(f.events, []);
  h.close();
  h = captureNativeDraftStartup({ ...f, extension: null });
  assert.equal(await h.ready, 'extension_missing');
  h.close();
  h = captureNativeDraftStartup({ ...f, extension: { ...f.extension, id: 'other.extension' } });
  assert.equal(await h.ready, 'extension_contract_unavailable');
  h.close();
  assert.equal(f.ModuleClass._load, f.original);
  assert.deepEqual(f.events, []);
});

test('adapter failures and unsupported provider shapes cannot prevent native registration', async (t) => {
  const f = fixture(t);
  let close = 0;
  const h = captureNativeDraftStartup({
    ...f,
    createDraftHost: () => ({
      install() {
        throw Error('Synthetic unsupported adapter');
      },
      close() {
        close++;
      }
    })
  });
  const api = f.ModuleClass._load('vscode', { filename: f.entry });
  api.window.registerWebviewViewProvider('chatgpt.sidebarView', f.provider);
  api.window.registerWebviewViewProvider('chatgpt.sidebarView', { resolveWebviewView() {} });
  assert.equal(f.calls.filter((call) => call.type === 'chatgpt.sidebarView').length, 2);
  assert.equal(h.failureCount, 1);
  assert.equal(h.capturedCount, 0);
  assert.equal(close, 1);
  f.release();
  await h.ready;
  h.close();
});

test('synchronous activation failure and close during activation restore the hook without touching views', async (t) => {
  const f = fixture(t),
    failed = captureNativeDraftStartup({
      ...f,
      extension: {
        ...f.extension,
        activate() {
          throw Error('Synthetic synchronous failure');
        }
      }
    });
  assert.equal(await failed.ready, 'activation_failed');
  assert.equal(f.ModuleClass._load, f.original);
  failed.close();
  const h = captureNativeDraftStartup(f);
  h.close();
  assert.equal(f.ModuleClass._load, f.original);
  f.release();
  assert.equal(await h.ready, 'closed');
  assert.equal(f.events.includes('native-initialize'), false);
});

test('a nonwritable module loader refuses capture without invoking the native activation', async (t) => {
  const f = fixture(t);
  Object.defineProperty(f.ModuleClass, '_load', { value: f.original, writable: false });
  const h = captureNativeDraftStartup(f);
  assert.equal(await h.ready, 'loader_hook_unavailable');
  assert.equal(f.ModuleClass._load, f.original);
  assert.deepEqual(f.events, []);
  h.close();
});

test('native registration facades remain safe after loader restoration and become inert on close', async (t) => {
  const f = fixture(t),
    h = captureNativeDraftStartup(f);
  const api = f.ModuleClass._load('vscode', { filename: f.entry });
  f.release();
  assert.equal(await h.ready, 'provider_not_captured');
  api.window.registerWebviewViewProvider('chatgpt.sidebarView', f.provider);
  assert.equal(
    h.capturedCount,
    1,
    'A saved native API may register its provider after activation resolves'
  );
  h.close();
  api.window.registerWebviewViewProvider('chatgpt.sidebarSecondaryView', f.provider);
  assert.equal(h.capturedCount, 0);
  assert.equal(f.hosts.length, 1);
  assert.equal(f.calls.filter((call) => call.provider).length, 2);
});

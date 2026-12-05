import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { captureNativeDraftStartup } from '../editor-owner/native-draft-bootstrap.cjs';

function setup({ active, loadedApi }) {
  const events = [],
    root = path.resolve('synthetic-official'),
    entry = path.join(root, 'out/extension.cjs');
  const nativeWindow = {
    registerWebviewViewProvider(type, provider) {
      events.push('register');
      return { dispose() {} };
    }
  };
  const api = { window: nativeWindow };
  const moduleClass = { _load: () => api };
  const provider = {
    editorPanels: new Map(),
    getReadySidebarView() {},
    initializeWebview(view) {
      events.push('initialize');
      view.buffer = 'UNSENT_NATIVE_TEXT';
    },
    resolveWebviewView() {}
  };
  const view = { buffer: 'UNSENT_NATIVE_TEXT' };
  let installs = 0;
  let preloaded = loadedApi ? moduleClass._load('vscode', { filename: entry }) : null;
  const extension = {
    id: 'openai.chatgpt',
    extensionPath: root,
    packageJSON: { publisher: 'openai', name: 'chatgpt' },
    isActive: active,
    activate() {
      const loaded = preloaded || moduleClass._load('vscode', { filename: entry });
      loaded.window.registerWebviewViewProvider('chatgpt.sidebarView', provider);
      provider.initializeWebview(view);
      return Promise.resolve();
    }
  };
  const createDraftHost = () => ({
    install() {
      installs++;
    },
    close() {}
  });
  return {
    extension,
    createDraftHost,
    moduleClass,
    view,
    events,
    get installs() {
      return installs;
    }
  };
}

test('already-restored native activation is not treated as an instrumented composer', async () => {
  const f = setup({ active: true, loadedApi: true });
  const handle = captureNativeDraftStartup({
    extension: f.extension,
    createDraftHost: f.createDraftHost,
    ModuleClass: f.moduleClass,
    realpath: (value) => value
  });
  assert.equal(await handle.ready, 'already_active');
  assert.equal(handle.capturedCount, 0);
  assert.equal(f.installs, 0);
  assert.equal(f.view.buffer, 'UNSENT_NATIVE_TEXT');
  assert.equal(handle.get({}), null);
  handle.close();
});

test('native API acquired during earlier activation cannot be retroactively wrapped by eager activation', async () => {
  const f = setup({ active: false, loadedApi: true });
  const handle = captureNativeDraftStartup({
    extension: f.extension,
    createDraftHost: f.createDraftHost,
    ModuleClass: f.moduleClass,
    realpath: (value) => value
  });
  assert.equal(await handle.ready, 'provider_not_captured');
  assert.equal(handle.capturedCount, 0);
  assert.equal(f.installs, 0);
  assert.deepEqual(f.events, ['register', 'initialize']);
  assert.equal(f.view.buffer, 'UNSENT_NATIVE_TEXT');
  handle.close();
});

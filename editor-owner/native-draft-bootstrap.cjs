const fs = require('node:fs');
const path = require('node:path');
const NodeModule = require('node:module');

const registrations = {
  registerWebviewViewProvider: new Set(['chatgpt.sidebarView', 'chatgpt.sidebarSecondaryView']),
  registerCustomEditorProvider: new Set(['chatgpt.conversationEditor'])
};

// Install before activating the official extension. The native API factory still
// runs with its original parent module, preserving that extension's identity.
// Only its returned registration facade is wrapped; no native file is changed.
function captureNativeDraftStartup({
  extension,
  createDraftHost,
  ModuleClass = NodeModule,
  realpath = fs.realpathSync,
  platform = process.platform
}) {
  const hosts = new WeakMap();
  const retained = new Set();
  const facades = new WeakMap();
  let state = 'not_started';
  let failures = 0;
  let loaderActive = false;
  let closed = false;
  let originalLoad, wrapper;
  const normalize = (value) => {
    const resolved = path.resolve(value);
    return platform === 'win32' ? resolved.toLowerCase() : resolved;
  };
  let root;
  const releaseLoader = () => {
    loaderActive = false;
    // A subsequently installed hook owns its own lifetime, even if it chains us.
    if (typeof wrapper === 'function' && ModuleClass?._load === wrapper)
      ModuleClass._load = originalLoad;
  };
  const handle = {
    get status() {
      return state;
    },
    get failureCount() {
      return failures;
    },
    get capturedCount() {
      return retained.size;
    },
    get(provider) {
      const host = hosts.get(provider);
      return retained.has(host) ? host : null;
    },
    ready: null,
    close() {
      if (closed) return;
      closed = true;
      releaseLoader();
      for (const host of retained) {
        try {
          host.close();
        } catch {}
      }
      retained.clear();
      state = 'closed';
    }
  };
  const finishWithoutActivation = (reason) => {
    state = reason;
    handle.ready = Promise.resolve(reason);
    return handle;
  };
  if (!extension) return finishWithoutActivation('extension_missing');
  if (
    extension.id !== 'openai.chatgpt' ||
    extension.packageJSON?.name !== 'chatgpt' ||
    extension.packageJSON?.publisher !== 'openai' ||
    typeof extension.activate !== 'function' ||
    typeof extension.extensionPath !== 'string' ||
    !path.isAbsolute(extension.extensionPath) ||
    typeof createDraftHost !== 'function' ||
    typeof ModuleClass?._load !== 'function'
  )
    return finishWithoutActivation('extension_contract_unavailable');
  if (extension.isActive) return finishWithoutActivation('already_active');
  try {
    root = normalize(realpath(extension.extensionPath));
  } catch {
    return finishWithoutActivation('extension_path_unavailable');
  }

  function fromOfficialExtension(parent) {
    if (typeof parent?.filename !== 'string' || !path.isAbsolute(parent.filename)) return false;
    try {
      return normalize(realpath(parent.filename)).startsWith(root + path.sep);
    } catch {
      return false;
    }
  }
  function capture(method, type, provider) {
    if (
      closed ||
      state === 'activation_failed' ||
      !registrations[method].has(type) ||
      !provider ||
      typeof provider !== 'object' ||
      typeof provider.initializeWebview !== 'function' ||
      !(provider.editorPanels instanceof Map) ||
      typeof provider.getReadySidebarView !== 'function' ||
      (method === 'registerWebviewViewProvider' &&
        typeof provider.resolveWebviewView !== 'function') ||
      (method === 'registerCustomEditorProvider' &&
        (typeof provider.resolveCustomEditor !== 'function' ||
          typeof provider.openCustomDocument !== 'function')) ||
      hosts.has(provider)
    )
      return;
    if (retained.size >= 3) {
      failures++;
      return;
    }
    let host;
    try {
      host = createDraftHost(provider);
      if (!host || typeof host.install !== 'function' || typeof host.close !== 'function')
        throw Error('Unsupported draft host');
      host.install();
      hosts.set(provider, host);
      retained.add(host);
      if (state === 'provider_not_captured') state = 'captured';
    } catch {
      failures++;
      try {
        host?.close?.();
      } catch {}
      // Registration must still proceed: adapter failure cannot break Codex UI.
    }
  }
  function facade(api) {
    if (!api || typeof api !== 'object') return api;
    if (facades.has(api)) return facades.get(api);
    const nativeWindow = api.window;
    if (!nativeWindow || typeof nativeWindow !== 'object') return api;
    const windowDescriptors = Object.getOwnPropertyDescriptors(nativeWindow);
    for (const [key, descriptor] of Object.entries(windowDescriptors)) {
      // Window API functions are methods, not constructors. Preserve their
      // native receiver, while root API classes (Uri, Position, ...) stay exact.
      if (typeof descriptor.value === 'function')
        descriptor.value = descriptor.value.bind(nativeWindow);
      if (!Object.hasOwn(registrations, key)) continue;
      const original = nativeWindow[key];
      if (typeof original !== 'function') continue;
      windowDescriptors[key] = {
        configurable: descriptor.configurable,
        enumerable: descriptor.enumerable,
        writable: 'writable' in descriptor ? descriptor.writable : false,
        value: function (type, provider, ...args) {
          capture(key, type, provider);
          return Reflect.apply(original, nativeWindow, [type, provider, ...args]);
        }
      };
    }
    const wrappedWindow = Object.create(Object.getPrototypeOf(nativeWindow), windowDescriptors);
    const apiDescriptors = Object.getOwnPropertyDescriptors(api);
    const originalWindow = apiDescriptors.window;
    if (!originalWindow) return api;
    apiDescriptors.window = {
      configurable: originalWindow.configurable,
      enumerable: originalWindow.enumerable,
      writable: 'writable' in originalWindow ? originalWindow.writable : false,
      value: wrappedWindow
    };
    const result = Object.create(Object.getPrototypeOf(api), apiDescriptors);
    if (Object.isFrozen(nativeWindow)) Object.freeze(wrappedWindow);
    if (Object.isFrozen(api)) Object.freeze(result);
    facades.set(api, result);
    return result;
  }
  originalLoad = ModuleClass._load;
  wrapper = function (request, parent, ...args) {
    const value = Reflect.apply(originalLoad, this, [request, parent, ...args]);
    if (!loaderActive || closed || request !== 'vscode' || !fromOfficialExtension(parent))
      return value;
    try {
      return facade(value);
    } catch {
      failures++;
      return value;
    }
  };
  loaderActive = true;
  state = 'capturing';
  ModuleClass._load = wrapper;
  if (ModuleClass._load !== wrapper) {
    loaderActive = false;
    return finishWithoutActivation('loader_hook_unavailable');
  }
  let activation;
  try {
    activation = extension.activate();
  } catch {
    activation = Promise.reject(Error('Native activation failed'));
  }
  handle.ready = Promise.resolve(activation).then(
    () => {
      releaseLoader();
      if (!closed) state = retained.size ? 'captured' : 'provider_not_captured';
      return state;
    },
    () => {
      releaseLoader();
      if (!closed) {
        for (const host of retained) {
          try {
            host.close();
          } catch {}
        }
        retained.clear();
        state = 'activation_failed';
      }
      return state;
    }
  );
  return handle;
}

module.exports = { captureNativeDraftStartup };

import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { installLateDraftBootstrap } from '../editor-owner/live-draft-late-bootstrap.cjs';

const origin = 'vscode-webview://synthetic-preload',
  token = 'a'.repeat(64),
  epoch = '11111111-2222-4333-8444-555555555555';

function fixture() {
  const listeners = new Set(),
    calls = [],
    writes = [],
    buffer = {
      text: 'SYNTHETIC_UNPERSISTED_TEXT',
      attachments: ['photo_identity'],
      selection: [3, 5]
    };
  let acquisitions = 0;
  const inner = {
      location: { origin },
      buffer,
      acquireVsCodeApi() {
        acquisitions++;
        throw Error('Native API already acquired');
      },
      addEventListener(type, handler, capture) {
        assert.equal(type, 'message');
        assert.equal(capture, true);
        listeners.add(handler);
      },
      removeEventListener(type, handler, capture) {
        assert.equal(type, 'message');
        assert.equal(capture, true);
        listeners.delete(handler);
      }
    },
    frame = { contentWindow: inner };
  Object.defineProperties(inner, {
    parent: { value: inner },
    top: { value: inner },
    html: {
      set() {
        writes.push('html');
        throw Error('No HTML mutation');
      }
    },
    options: {
      set() {
        writes.push('options');
        throw Error('No options mutation');
      }
    }
  });
  Object.defineProperty(frame, 'src', {
    set() {
      writes.push('src');
      throw Error('No navigation');
    }
  });
  const outer = {
    location: { origin },
    document: { getElementById: (name) => (name === 'active-frame' ? frame : null) },
    __vscode_post_message__(channel, value) {
      assert.equal(this, outer);
      calls.push({ channel, value });
    }
  };
  const send = (data, overrides = {}) => {
    const event = {
      source: outer,
      origin,
      data,
      stopped: false,
      stopImmediatePropagation() {
        this.stopped = true;
      },
      ...overrides
    };
    for (const listener of [...listeners]) listener(event);
    return event;
  };
  return {
    outer,
    inner,
    frame,
    buffer,
    calls,
    writes,
    listeners,
    send,
    acquisitions: () => acquisitions
  };
}
const challenge = () => ({ type: 'codex-phone-control-draft-bootstrap', token, epoch });

test('late bootstrap preserves the existing native buffer and API and acknowledges only the host challenge', () => {
  const f = fixture();
  let installed,
    disposals = 0;
  const controller = installLateDraftBootstrap(f.outer, (inner, config) => {
    assert.equal(inner, f.inner);
    installed = config;
    return {
      dispose() {
        disposals++;
      }
    };
  });
  assert.equal(controller.state, 'waiting');
  assert.equal(f.calls.length, 0);
  assert.equal(f.listeners.size, 1);
  const event = f.send(challenge());
  assert.equal(event.stopped, true);
  assert.equal(controller.state, 'ready');
  assert.equal(installed.token, token);
  assert.equal(installed.epoch, epoch);
  assert.equal(f.listeners.size, 0);
  assert.equal(f.acquisitions(), 0);
  assert.deepEqual(f.writes, []);
  assert.equal(f.inner.buffer, f.buffer);
  assert.deepEqual(f.buffer, {
    text: 'SYNTHETIC_UNPERSISTED_TEXT',
    attachments: ['photo_identity'],
    selection: [3, 5]
  });
  assert.deepEqual(f.calls, [
    {
      channel: 'onmessage',
      value: { message: { type: 'codex-phone-control-draft-ready', token, epoch }, transfer: [] }
    }
  ]);
  installed.api.postMessage({ type: 'synthetic-result' });
  assert.equal(f.calls[1].channel, 'onmessage');
  assert.deepEqual(f.calls[1].value, { message: { type: 'synthetic-result' }, transfer: [] });
  controller.dispose();
  controller.dispose();
  assert.equal(disposals, 1);
  assert.equal(controller.state, 'disposed');
});

test('wrong source/origin, malformed challenges and executable fields neither bind nor consume the listener', () => {
  const f = fixture();
  let installs = 0;
  const controller = installLateDraftBootstrap(f.outer, () => {
    installs++;
    return { dispose() {} };
  });
  for (const [value, overrides] of [
    [challenge(), { source: f.inner }],
    [challenge(), { origin: 'https://unrelated.invalid' }],
    [{ ...challenge(), token: 'bad' }, {}],
    [{ ...challenge(), epoch: 'bad' }, {}],
    [{ ...challenge(), operation: 'execute', code: 'never execute' }, {}],
    [{ ...challenge(), type: 'codex-phone-control-draft' }, {}],
    [null, {}],
    [[], {}]
  ]) {
    assert.equal(f.send(value, overrides).stopped, false);
  }
  assert.equal(controller.state, 'waiting');
  assert.equal(installs, 0);
  assert.equal(f.calls.length, 0);
  assert.equal(f.listeners.size, 1);
  f.send(challenge());
  assert.equal(installs, 1);
  assert.equal(controller.state, 'ready');
  controller.dispose();
});

test('the bootstrap is idempotent and a later frame cannot inherit an older queued challenge', () => {
  const f = fixture();
  let installs = 0;
  const install = () => {
    installs++;
    return { dispose() {} };
  };
  const first = installLateDraftBootstrap(f.outer, install);
  assert.equal(installLateDraftBootstrap(f.outer, install), first);
  assert.equal(f.listeners.size, 1);
  f.outer.document.getElementById = () => ({ contentWindow: f.inner });
  f.send(challenge());
  assert.equal(first.state, 'disposed');
  assert.equal(installs, 0);
  assert.equal(f.calls.length, 0);
  assert.equal(f.listeners.size, 0);
});

test('cross-origin or missing preload contracts fail without touching native state', () => {
  for (const change of [
    (f) => {
      f.inner.location.origin = 'https://other.invalid';
    },
    (f) => {
      f.outer.__vscode_post_message__ = undefined;
    },
    (f) => {
      f.outer.document.getElementById = () => null;
    },
    (f) => {
      f.outer.location.origin = 'null';
    }
  ]) {
    const f = fixture();
    change(f);
    assert.throws(
      () => installLateDraftBootstrap(f.outer, () => {}),
      /late_draft_preload_unavailable/
    );
    assert.equal(f.listeners.size, 0);
    assert.equal(f.acquisitions(), 0);
    assert.deepEqual(f.writes, []);
  }
});

test('failed installation or a lost ready acknowledgement never leaves a writable partial actor', () => {
  const failed = fixture();
  const bad = installLateDraftBootstrap(failed.outer, () => {
    throw Error('Do not leak SYNTHETIC_PRIVATE_TEXT');
  });
  failed.send(challenge());
  assert.equal(bad.state, 'failed');
  assert.equal(failed.calls.length, 0);
  assert.equal(failed.listeners.size, 0);
  bad.dispose();
  const lost = fixture();
  let disposed = 0;
  lost.outer.__vscode_post_message__ = () => {
    throw Error('Channel gone');
  };
  const pending = installLateDraftBootstrap(lost.outer, () => ({
    dispose() {
      disposed++;
    }
  }));
  lost.send(challenge());
  assert.equal(pending.state, 'failed');
  assert.equal(disposed, 1);
  pending.dispose();
  assert.equal(disposed, 1);
});

test('serialization has no module captures and disposal preserves a later marker owner', () => {
  const f = fixture();
  const controller = vm.runInNewContext(
    '(' + installLateDraftBootstrap.toString() + ')(outer, installRenderer)',
    {
      outer: f.outer,
      installRenderer: () => ({ dispose() {} })
    }
  );
  f.send(challenge());
  assert.equal(controller.state, 'ready');
  const marker = '__codexPhoneControlLateDraftBootstrap_v1',
    replacement = { protocol: 'new-owner' };
  Object.defineProperty(f.inner, marker, { configurable: true, value: replacement });
  controller.dispose();
  assert.equal(f.inner[marker], replacement);
});

test('disposal during installation cannot acknowledge a disposed renderer', () => {
  const f = fixture();
  let controller,
    disposals = 0;
  controller = installLateDraftBootstrap(f.outer, () => {
    controller.dispose();
    return {
      dispose() {
        disposals++;
      }
    };
  });
  f.send(challenge());
  assert.equal(controller.state, 'disposed');
  assert.equal(disposals, 1);
  assert.equal(f.calls.length, 0);
  assert.equal(f.listeners.size, 0);
});

test('disposal tolerates a detached or inaccessible inner frame without touching a replacement', () => {
  const f = fixture(),
    controller = installLateDraftBootstrap(f.outer, () => ({ dispose() {} }));
  Object.defineProperty(f.inner, 'removeEventListener', {
    get() {
      throw Error('Frame detached');
    }
  });
  assert.doesNotThrow(() => controller.dispose());
  assert.equal(controller.state, 'disposed');
});
import { validateNativeResourceEntry } from '../editor-owner/native-resource-entry.cjs';
import { installLiveDraftRenderer } from '../editor-owner/live-draft-renderer.cjs';
const resourceRoot =
  'https://file%2B.vscode-resource.vscode-cdn.net/c%3A/synthetic/extensions/openai.chatgpt-future/webview';
const entry = resourceRoot + '/assets/future-entry.js';

test('late bootstrap forwards only a validated host resource pair with the existing authenticated challenge', () => {
  const f = fixture();
  let config;
  const controller = installLateDraftBootstrap(
    f.outer,
    (_inner, value) => {
      config = value;
      return { dispose() {} };
    },
    () => {},
    { resourceRoot, entry },
    validateNativeResourceEntry
  );
  for (const bad of [
    { resourceRoot },
    { entry },
    { resourceRoot, entry: 'https://untrusted.invalid/app.js' },
    { resourceRoot, entry, source: 'execute()' }
  ]) {
    const event = f.send({ ...challenge(), ...bad });
    assert.equal(event.stopped, false);
    assert.equal(controller.state, 'waiting');
  }
  f.send({ ...challenge(), resourceRoot, entry });
  assert.equal(controller.state, 'ready');
  assert.equal(config.resourceRoot, resourceRoot);
  assert.equal(config.entry, entry);
  assert.equal(config.validateNativeResource, validateNativeResourceEntry);
  assert.deepEqual(f.writes, []);
  controller.dispose();
});

test('a resource-bound late bootstrap cannot accept an omitted or different valid entry', () => {
  const f = fixture();
  let installs = 0;
  const controller = installLateDraftBootstrap(
    f.outer,
    () => {
      installs++;
      return { dispose() {} };
    },
    () => {},
    { resourceRoot, entry },
    validateNativeResourceEntry
  );
  f.send(challenge());
  f.send({ ...challenge(), resourceRoot, entry: resourceRoot + '/assets/other.js' });
  assert.equal(installs, 0);
  assert.equal(controller.state, 'waiting');
  f.send({ ...challenge(), resourceRoot, entry });
  assert.equal(installs, 1);
  controller.dispose();
});

test('the real renderer passes authenticated resource metadata to lazy context capture without reacquiring native API', async () => {
  const f = fixture(),
    document = new EventTarget();
  let observed;
  document.querySelectorAll = () => [{}];
  f.inner.document = document;
  const capture = async (window, options) => {
    assert.equal(window, f.inner);
    observed = options;
    throw Error('composer_fixture_unavailable');
  };
  const controller = installLateDraftBootstrap(
    f.outer,
    installLiveDraftRenderer,
    capture,
    {},
    validateNativeResourceEntry
  );
  f.send({ ...challenge(), resourceRoot, entry });
  f.send({ type: 'codex-phone-control-draft', token, epoch, id: 1, operation: 'snapshot' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(observed.resourceRoot, resourceRoot);
  assert.equal(observed.entry, entry);
  assert.equal(observed.validateResource, validateNativeResourceEntry);
  assert.equal(f.calls.at(-1).value.message.error, 'composer_fixture_unavailable');
  assert.equal(f.acquisitions(), 0);
  assert.deepEqual(f.writes, []);
  controller.dispose();
});

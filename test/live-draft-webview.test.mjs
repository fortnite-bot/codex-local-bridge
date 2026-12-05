import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { LiveDraftWebviews } from '../editor-owner/live-draft-webview.cjs';

const html =
  '<html><head><meta http-equiv="Content-Security-Policy" content="default-src none; script-src self;"><script type="module" src="native.js"></script></head><body></body></html>';
class Webview {
  constructor() {
    this.value = html;
    this.events = new EventEmitter();
    this.options = { enableScripts: true, localResourceRoots: ['native-root'] };
    this.sent = [];
  }
  get html() {
    return this.value;
  }
  set html(value) {
    this.value = value;
  }
  onDidReceiveMessage(callback) {
    this.events.on('message', callback);
    return { dispose: () => this.events.off('message', callback) };
  }
  postMessage(frame) {
    this.sent.push(frame);
    return Promise.resolve(true);
  }
}
function fixture() {
  const provider = {
      initializeWebview(webview) {
        webview.html = html;
      }
    },
    original = provider.initializeWebview;
  const host = new LiveDraftWebviews({
    provider,
    rendererRoot: 'adapter-root',
    rendererUri: () => 'adapter.js'
  });
  return { host, provider, original };
}
test('future view instrumentation preserves CSP, never reloads existing views, and does not duplicate its script', async () => {
  const { host, provider, original } = fixture(),
    existing = new Webview(),
    view = new Webview();
  host.install();
  assert.equal(existing.html, html);
  await provider.initializeWebview(view);
  assert.match(view.html, /data-codex-phone-control-draft="1"/);
  assert.ok(view.html.includes('content="default-src none; script-src self;"'));
  assert.ok(view.html.indexOf('adapter.js') < view.html.indexOf('native.js'));
  assert.deepEqual(view.options.localResourceRoots, ['native-root', 'adapter-root']);
  const firstEpoch = host.views.get(view).epoch;
  view.html = view.html;
  assert.equal((view.html.match(/data-codex-phone-control-draft/g) || []).length, 1);
  assert.notEqual(host.views.get(view).epoch, firstEpoch);
  host.close();
  assert.equal(provider.initializeWebview, original);
  assert.equal(view.events.listenerCount('message'), 0);
});
test('only the exact webview token and epoch acknowledge a request; closing rejects pending work', async () => {
  const { host, provider } = fixture(),
    view = new Webview();
  host.install();
  await provider.initializeWebview(view);
  const pending = host.request(view, 'snapshot'),
    frame = view.sent.at(-1);
  let settled = false;
  pending.then(() => (settled = true));
  view.events.emit('message', {
    ...frame,
    type: 'codex-phone-control-draft-reply',
    token: 'wrong',
    result: { draft: 'forged' }
  });
  await Promise.resolve();
  assert.equal(settled, false);
  view.events.emit('message', {
    ...frame,
    type: 'codex-phone-control-draft-reply',
    result: { threadId: 'fixture' }
  });
  assert.deepEqual(await pending, { threadId: 'fixture' });
  const rejected = assert.rejects(host.request(view, 'snapshot'), /unavailable/);
  host.close();
  await rejected;
});
test('native disposal releases adapters and a later owner of an HTML descriptor is preserved', async () => {
  const { host, provider } = fixture(),
    view = new Webview();
  host.install();
  let disposed;
  await provider.initializeWebview(view, 'panel', (callback) => {
    disposed = callback;
    return { dispose() {} };
  });
  const replacement = {
    configurable: true,
    get() {
      return 'new owner';
    },
    set() {}
  };
  Object.defineProperty(view, 'html', replacement);
  disposed();
  assert.equal(host.views.size, 0);
  assert.equal(view.html, 'new owner');
  host.close();
});

test('existing-view bootstrap times out even when native postMessage never settles', async () => {
  const { host } = fixture(),
    view = new Webview();
  host.timeoutMs = 15;
  view.postMessage = () => new Promise(() => {});
  const keepAlive = setTimeout(() => {}, 1000);
  try {
    await assert.rejects(host.bootstrapExisting(view), /unavailable/);
    assert.equal(host.views.get(view).bootstrap, null);
    assert.equal(host.views.get(view).ready, undefined);
    assert.equal(view.html, html);
    assert.deepEqual(view.options.localResourceRoots, ['native-root']);
  } finally {
    clearTimeout(keepAlive);
    host.close();
  }
});

test('native HTML replacement cancels an existing-view handshake and rejects stale readiness', async () => {
  const { host } = fixture(),
    view = new Webview();
  const old = host.bootstrapExisting(view),
    failed = assert.rejects(old, /unavailable/);
  await Promise.resolve();
  const frame = view.sent.at(-1),
    record = host.views.get(view);
  view.html = html;
  await failed;
  assert.equal(record.ready, false);
  view.events.emit('message', { ...frame, type: 'codex-phone-control-draft-ready' });
  assert.equal(record.ready, false);
  const next = host.bootstrapExisting(view);
  await Promise.resolve();
  const fresh = view.sent.at(-1);
  assert.notEqual(fresh.epoch, frame.epoch);
  view.events.emit('message', { ...fresh, type: 'codex-phone-control-draft-ready' });
  await next;
  assert.equal(record.ready, true);
  view.html = html;
  assert.equal(record.ready, false);
  host.close();
});

test('disposal cancels all concurrent existing-view bootstrap waiters without changing native HTML', async () => {
  const { host } = fixture(),
    view = new Webview();
  const a = assert.rejects(host.bootstrapExisting(view), /unavailable/);
  const b = assert.rejects(host.bootstrapExisting(view), /unavailable/);
  await Promise.resolve();
  assert.equal(view.sent.length, 1);
  host.remove(view);
  await Promise.all([a, b]);
  assert.equal(view.html, html);
  assert.equal(view.events.listenerCount('message'), 0);
});

test('synchronous native post failure is observed and does not leave a pending bootstrap', async () => {
  const { host } = fixture(),
    view = new Webview();
  view.postMessage = () => {
    throw Error('transport unavailable');
  };
  await assert.rejects(host.bootstrapExisting(view), /unavailable/);
  assert.equal(host.views.get(view).bootstrap, null);
  host.close();
});
import { validateNativeResourceEntry } from '../editor-owner/native-resource-entry.cjs';

const nativeRoot =
  'https://file%2B.vscode-resource.vscode-cdn.net/c%3A/synthetic/extensions/openai.chatgpt-99.4.0/webview';
const nativeEntry = nativeRoot + '/assets/application-renamed.mjs';
const resourceHtml =
  '<html><head><meta http-equiv="Content-Security-Policy" content="default-src none; script-src self;"><base href="' +
  nativeRoot +
  '/"><script type="module" src="./assets/runtime-renamed.js"></script><script type="module" src="./assets/application-renamed.mjs"></script></head><body>Native UI</body></html>';
function resourceFixture(overrides = {}) {
  const provider = {
    initializeWebview(webview) {
      webview.html = resourceHtml;
    }
  };
  const host = new LiveDraftWebviews({
    provider,
    rendererRoot: 'adapter-root',
    rendererUri: () => 'adapter.js',
    contextUri: () => 'context.js',
    resourceUri: () => 'resource-validator.js',
    nativeResourceRoot: () => nativeRoot,
    ...overrides
  });
  return { host, provider };
}

test('host selects the trusted renamed native entry and injects three ordered classic scripts without changing CSP', async (t) => {
  const { host, provider } = resourceFixture(),
    view = new Webview();
  t.after(() => host.close());
  host.install();
  await provider.initializeWebview(view);
  const bound = host.views.get(view).resource;
  assert.equal(
    validateNativeResourceEntry(bound).identity,
    validateNativeResourceEntry({ resourceRoot: nativeRoot, entry: nativeEntry }).identity
  );
  assert.ok(view.html.includes('content="default-src none; script-src self;"'));
  assert.ok(view.html.indexOf('resource-validator.js') < view.html.indexOf('context.js'));
  assert.ok(view.html.indexOf('context.js') < view.html.indexOf('adapter.js'));
  assert.ok(view.html.indexOf('adapter.js') < view.html.indexOf('runtime-renamed.js'));
  assert.ok(view.html.includes('data-resource-root="' + bound.resourceRoot + '"'));
  assert.ok(view.html.includes('data-entry="' + bound.entry + '"'));
  view.html = view.html;
  for (const name of ['resource', 'context', 'draft'])
    assert.equal(
      (view.html.match(new RegExp('data-codex-phone-control-' + name + '="1"', 'g')) || []).length,
      1
    );
  assert.deepEqual(view.options.localResourceRoots, ['native-root', 'adapter-root']);
});

test('resource parsing and URI callback failures preserve the clean native document and disable requests immediately', async (t) => {
  for (const kind of ['root', 'uri', 'html', 'options']) {
    const { host, provider } = resourceFixture(
      kind === 'root'
        ? { nativeResourceRoot: () => 'https://untrusted.invalid/webview' }
        : kind === 'uri'
          ? {
              resourceUri() {
                throw Error('Synthetic private path');
              }
            }
          : {}
    );
    t.after(() => host.close());
    const view = new Webview();
    host.install();
    let clean = resourceHtml;
    if (kind === 'html')
      clean = resourceHtml.replace(
        'src="./assets/application-renamed.mjs"',
        'src="https://untrusted.invalid/application.js"'
      );
    if (kind === 'options')
      Object.defineProperty(view, 'options', {
        get() {
          return { localResourceRoots: ['native-root'] };
        },
        set() {
          throw Error('Unsupported native resource options');
        }
      });
    assert.doesNotThrow(() => {
      view.html = 'before';
    });
    host.instrument(view);
    assert.doesNotThrow(() => {
      view.html = clean;
    });
    assert.equal(view.html, clean);
    assert.equal(host.views.get(view).unavailable, true);
    await assert.rejects(host.request(view, 'snapshot'), /unavailable/);
    assert.equal(view.sent.length, 0);
  }
});

test('existing view challenge carries only the host-derived native resource pair without HTML or options changes', async (t) => {
  const { host } = resourceFixture({
      resourceUri() {
        throw Error('Existing views do not load scripts');
      }
    }),
    view = new Webview();
  t.after(() => host.close());
  view.value = resourceHtml;
  const beforeOptions = view.options;
  const pending = host.bootstrapExisting(view);
  await Promise.resolve();
  const frame = view.sent.at(-1);
  assert.deepEqual(
    Object.keys(frame).sort(),
    ['type', 'token', 'epoch', 'resourceRoot', 'entry'].sort()
  );
  assert.equal(
    validateNativeResourceEntry(frame).identity,
    validateNativeResourceEntry({ resourceRoot: nativeRoot, entry: nativeEntry }).identity
  );
  assert.equal(view.html, resourceHtml);
  assert.equal(view.options, beforeOptions);
  view.events.emit('message', {
    type: 'codex-phone-control-draft-ready',
    token: frame.token,
    epoch: frame.epoch
  });
  await pending;
});

test('an unsupported existing native document is refused before a challenge without changing its UI', async (t) => {
  const { host } = resourceFixture(),
    view = new Webview();
  t.after(() => host.close());
  const before = view.html,
    options = view.options;
  await assert.rejects(host.bootstrapExisting(view), /unavailable/);
  assert.equal(view.html, before);
  assert.equal(view.options, options);
  assert.equal(view.sent.length, 0);
});

test('unknown malformed adapter markup is preserved without deleting text or reconstructing executable tags', async (t) => {
  const { host } = resourceFixture(),
    view = new Webview();
  t.after(() => host.close());
  host.instrument(view);
  const roots = view.options;
  const raw =
    '<html><head><scr<script data-codex-phone-control-draft="1">discard</script>ipt>unexpected()</script></head><body>Native UI</body></html>';
  view.html = raw;
  assert.equal(view.html, raw);
  assert.equal(view.options, roots);
  assert.equal(host.views.get(view).unavailable, true);
  await assert.rejects(host.request(view, 'snapshot'), /unavailable/);
});

test('only the current exact generated document can be unwrapped, and stale outputs stay byte-identical and unavailable', async (t) => {
  const { host, provider } = resourceFixture(),
    view = new Webview();
  t.after(() => host.close());
  host.install();
  await provider.initializeWebview(view);
  const previous = view.html;
  view.html = previous;
  const current = view.html;
  assert.notEqual(current, previous);
  assert.equal(host.views.get(view).unavailable, false);
  assert.equal((current.match(/data-codex-phone-control-draft="1"/g) || []).length, 1);
  view.html = previous;
  assert.equal(view.html, previous);
  assert.equal(host.views.get(view).unavailable, true);
  await assert.rejects(host.request(view, 'snapshot'), /unavailable/);
});

test('late bootstrap refuses unknown adapter markup without changing native HTML or options', async (t) => {
  const { host } = resourceFixture(),
    view = new Webview();
  t.after(() => host.close());
  view.value = resourceHtml.replace(
    '</head>',
    '<script data-codex-phone-control-context="1" src="unknown.js"></script></head>'
  );
  const before = view.html,
    options = view.options;
  await assert.rejects(host.bootstrapExisting(view), /unavailable/);
  assert.equal(view.html, before);
  assert.equal(view.options, options);
  assert.equal(view.sent.length, 0);
  assert.equal(host.views.get(view).unavailable, true);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { LiveDraftWebviews } from '../editor-owner/live-draft-webview.cjs';

const nativeHtml =
  '<html><head><script type="module" src="native.js"></script></head><body>Native UI</body></html>';
class Webview {
  constructor() {
    this.value = nativeHtml;
    this.options = { localResourceRoots: ['native-root'] };
  }
  get html() {
    return this.value;
  }
  set html(value) {
    this.value = value;
  }
  onDidReceiveMessage() {
    return { dispose() {} };
  }
  postMessage() {
    return Promise.resolve(true);
  }
}
function fixture(t) {
  const host = new LiveDraftWebviews({
    provider: {},
    rendererRoot: 'adapter-root',
    rendererUri: () => 'adapter.js'
  });
  const view = new Webview();
  host.instrument(view);
  t.after(() => host.close());
  return { host, view };
}

for (const [name, document] of [
  [
    'unknown adapter-looking script',
    '<html><head><script data-codex-phone-control-draft="1" src="foreign.js"></script><script src="native.js"></script></head></html>'
  ],
  [
    'nested malformed script syntax',
    '<html><head><script data-codex-phone-control-context="1"><scr<script>ipt>native()</script></script></head><body>Native UI</body></html>'
  ],
  [
    'marker inside native script contents',
    '<html><head><script>const text = "<script data-codex-phone-control-resource=\'1\'>native text</script>";</script></head></html>'
  ]
]) {
  test(`${name} is preserved exactly and cannot be sanitized into another native document`, (t) => {
    const { host, view } = fixture(t);
    view.html = document;
    assert.equal(view.html, document);
    assert.equal(host.views.get(view).unavailable, true);
    assert.deepEqual(view.options.localResourceRoots, ['native-root']);
  });
}

test('only the exact generated document can roundtrip; a changed generated document remains untouched', (t) => {
  const { host, view } = fixture(t);
  view.html = nativeHtml;
  const generated = view.html;
  assert.notEqual(generated, nativeHtml);
  view.html = generated;
  assert.equal((view.html.match(/data-codex-phone-control-draft=/g) || []).length, 1);
  const changed = view.html.replace('Native UI', 'Changed native UI');
  view.html = changed;
  assert.equal(view.html, changed);
  assert.equal(host.views.get(view).unavailable, true);
});

test('an earlier generated document cannot be stripped after a newer document replaces it', (t) => {
  const { host, view } = fixture(t);
  view.html = nativeHtml;
  const earlier = view.html;
  view.html = nativeHtml.replace('Native UI', 'New native UI');
  view.html = earlier;
  assert.equal(view.html, earlier);
  assert.equal(host.views.get(view).unavailable, true);
});

test('existing-view bootstrap refuses unknown adapter markup without posting a challenge or changing HTML', async (t) => {
  const { host, view } = fixture(t);
  const unknown =
    '<html><head><script data-codex-phone-control-draft="1" src="unknown.js"></script></head></html>';
  view.value = unknown;
  let sent = 0;
  view.postMessage = () => {
    sent++;
    return Promise.resolve(true);
  };
  await assert.rejects(host.bootstrapExisting(view), { code: 'native_draft_unavailable' });
  assert.equal(sent, 0);
  assert.equal(view.html, unknown);
  assert.equal(host.views.get(view).unavailable, true);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { EventEmitter } from 'node:events';
import { setImmediate as nextEventLoopTurn } from 'node:timers/promises';
import { NativeQueueHost } from '../editor-owner/native-queue-host.cjs';
import { EditorHostClient } from '../editor-owner/editor-host-client.cjs';
import { Schema } from 'prosemirror-model';
import { EditorState, Plugin, PluginKey } from 'prosemirror-state';
import { installLiveDraftRenderer } from '../editor-owner/live-draft-renderer.cjs';
import { captureNativeContext } from '../editor-owner/native-composer-context.cjs';
import { LiveDraftWebviews } from '../editor-owner/live-draft-webview.cjs';
import { EditorHostHub } from '../src/editor-host-hub.mjs';
import { EditorLiveDrafts } from '../src/editor-live-drafts.mjs';
import { BridgeDrafts } from '../src/editor-drafts.mjs';
import { StorageCipher } from '../src/protected-storage.mjs';
import { ComposerDrafts } from '../public/composer-drafts.js';

// Synthetic buffers and real immutable ProseMirror states; no editor discovery,
// installed profile, browser process, account, or live native state is used.
const thread = '11111111-2222-4333-8444-555555555555';
const otherThread = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const epoch = '66666666-7777-4888-8999-aaaaaaaaaaaa';
const schema = new Schema({
  nodes: {
    doc: { content: 'paragraph+' },
    paragraph: { content: 'inline*', attrs: { paragraphGap: { default: false } } },
    text: { group: 'inline' },
    fileReference: { group: 'inline', inline: true, atom: true, attrs: { id: {} } }
  },
  marks: { strong: {} }
});
function plainDocument(text) {
  return schema.node(
    'doc',
    null,
    text
      .split('\n')
      .map((line) => schema.node('paragraph', null, line ? schema.text(line) : undefined))
  );
}
function rendererFixture({
  text = 'Native buffer',
  doc = plainDocument(text),
  threadId = thread,
  rendererEpoch = epoch,
  plugins = [],
  contextReader = ({ threadId }) => ({
    threadId,
    hasContext: false,
    pending: false,
    canWrite: true,
    revision: 'synthetic-context-1'
  }),
  post = () => {}
} = {}) {
  const document = new EventTarget();
  const window = new EventTarget();
  const attrs = new Map([['data-thread-id', threadId]]);
  const element = { parentElement: null, getAttribute: (name) => attrs.get(name) ?? null };
  const replies = [];
  let flushEdit = null,
    dispatches = 0;
  const view = {
    dom: element,
    editable: true,
    composing: false,
    isDestroyed: false,
    state: EditorState.create({ schema, doc, plugins }),
    domObserver: {
      flush() {
        const edit = flushEdit;
        flushEdit = null;
        edit?.();
      }
    },
    dispatch(transaction) {
      dispatches++;
      this.state = this.state.apply(transaction);
      this.docView.node = this.state.doc;
    }
  };
  element.pmViewDesc = view.docView = { view, dom: element, node: view.state.doc };
  document.querySelectorAll = () => [element];
  window.document = document;
  window.acquireVsCodeApi = () => ({
    postMessage(reply) {
      replies.push(reply);
      post(reply);
    }
  });
  const actor = installLiveDraftRenderer(window, {
    epoch: rendererEpoch,
    token: 'fixture-token',
    contextReader
  });
  window.acquireVsCodeApi();
  return {
    actor,
    view,
    attrs,
    document,
    window,
    replies,
    get dispatches() {
      return dispatches;
    },
    buffer(text) {
      flushEdit = () => {
        view.state = EditorState.create({ schema, doc: plainDocument(text), plugins });
        view.docView.node = view.state.doc;
      };
    },
    send(frame) {
      window.dispatchEvent(new MessageEvent('message', { data: frame }));
    }
  };
}

const html = '<html><head><script src="native.js"></script></head><body></body></html>';
class SyntheticWebview {
  constructor(options) {
    this.fixtureOptions = options;
    this.events = new EventEmitter();
    this.options = { localResourceRoots: [] };
    this.value = html;
    this.sent = [];
  }
  get html() {
    return this.value;
  }
  set html(value) {
    this.value = value;
  }
  onDidReceiveMessage(listener) {
    this.events.on('message', listener);
    return { dispose: () => this.events.off('message', listener) };
  }
  startRenderer() {
    const rendererEpoch = /data-epoch="([^"]+)"/.exec(this.html)[1];
    const token = /data-token="([^"]+)"/.exec(this.html)[1];
    this.renderer = rendererFixture({
      ...this.fixtureOptions,
      rendererEpoch,
      post: (reply) => this.events.emit('message', { ...reply, token })
    });
  }
  postMessage(frame) {
    this.sent.push(frame);
    this.renderer.send({ ...frame, token: 'fixture-token' });
    return Promise.resolve(true);
  }
}
async function webviewsFixture(t, settings) {
  const provider = {
    editorPanels: new Map(),
    initializeWebview(webview) {
      webview.html = html;
      webview.startRenderer();
    }
  };
  const host = new LiveDraftWebviews({
    provider,
    rendererRoot: 'synthetic-root',
    rendererUri: () => 'synthetic-renderer.js'
  });
  host.install();
  const views = [];
  t.after(() => {
    host.close();
    for (const view of views) view.renderer.actor.dispose();
  });
  for (const setting of settings) {
    const view = new SyntheticWebview(setting);
    views.push(view);
    provider.editorPanels.set(
      { webview: view },
      { initialRoute: '/local/' + (setting.threadId || thread) }
    );
    await provider.initializeWebview(view);
  }
  return { host, provider, views };
}

function hubFixture(t) {
  const server = http.createServer();
  const hub = new EditorHostHub(server, 'synthetic-only');
  t.after(() => {
    hub.close();
    server.close();
  });
  const calls = [];
  function addHost(
    file,
    nativeDraftVersion,
    draft = { threadId: thread, revision: epoch + ':1', text: 'Native' }
  ) {
    const host = {
      id: String(hub.hosts.size),
      file: process.platform === 'win32' ? path.resolve(file).toLowerCase() : path.resolve(file),
      nativeDraftVersion,
      queueEditingVersion: 2,
      writable: true,
      ws: { readyState: 1, terminate() {} },
      pending: new Map()
    };
    host.send = async (frame) => {
      calls.push({ host: host.id, method: frame.method, params: frame.params });
      const pending = host.pending.get(frame.id);
      host.pending.delete(frame.id);
      clearTimeout(pending.timer);
      pending.resolve(
        frame.method === 'draftSnapshot'
          ? { draft, preservesNativeContext: true }
          : { applied: true, conflict: false, revision: epoch + ':2' }
      );
    };
    hub.hosts.set(host.id, host);
    return host;
  }
  return { hub, calls, addHost };
}
function storageFixture(t, native) {
  const parent = path.dirname(fileURLToPath(import.meta.url));
  const runtime = fs.mkdtempSync(path.join(parent, '.native-draft-contract-review-'));
  t.after(() => {
    const resolved = fs.realpathSync(runtime);
    assert.equal(path.dirname(resolved), fs.realpathSync(parent));
    assert.ok(path.basename(resolved).startsWith('.native-draft-contract-review-'));
    fs.rmSync(resolved, { recursive: true });
  });
  return new BridgeDrafts({ runtime, cipher: new StorageCipher(Buffer.alloc(32, 19)), native });
}

test('a DOM buffer edit is flushed before CAS and cannot be overwritten by an acknowledged older state', (t) => {
  const f = rendererFixture();
  t.after(() => f.actor.dispose());
  const before = f.actor.snapshot();
  f.buffer('Native typing not yet persisted');
  const reply = f.actor.compareAndSet({
    threadId: thread,
    expectedRevision: before.revision,
    text: 'Phone'
  });
  assert.equal(reply.conflict, true);
  assert.equal(reply.snapshot.text, 'Native typing not yet persisted');
  assert.equal(f.dispatches, 0);
});

test('IME start/end invalidates the earlier acknowledgement even when the document object is unchanged', (t) => {
  const f = rendererFixture();
  t.after(() => f.actor.dispose());
  const before = f.actor.snapshot();
  f.document.dispatchEvent(new Event('compositionstart'));
  assert.throws(
    () =>
      f.actor.compareAndSet({ threadId: thread, expectedRevision: before.revision, text: 'Phone' }),
    /composer_composition_active/
  );
  f.document.dispatchEvent(new Event('compositionend'));
  assert.equal(
    f.actor.compareAndSet({ threadId: thread, expectedRevision: before.revision, text: 'Phone' })
      .conflict,
    true
  );
  assert.equal(f.dispatches, 0);
});

test('conflicting ancestor chat identities and a chat switch invalidate the exact target', (t) => {
  const f = rendererFixture();
  t.after(() => f.actor.dispose());
  const before = f.actor.snapshot();
  f.view.dom.parentElement = {
    parentElement: null,
    getAttribute: (key) => (key === 'data-thread-id' ? otherThread : null)
  };
  assert.throws(() => f.actor.snapshot(), /composer_chat_identity_unavailable/);
  f.view.dom.parentElement = null;
  f.attrs.set('data-thread-id', otherThread);
  const reply = f.actor.compareAndSet({
    threadId: thread,
    expectedRevision: before.revision,
    text: 'Wrong chat'
  });
  assert.equal(reply.conflict, true);
  assert.equal(f.dispatches, 0);
});

test('rich marks and inline attachment identities survive a refused plain-text replacement', (t) => {
  const docs = [
    schema.node('doc', null, [
      schema.node('paragraph', null, [
        schema.text('Caption'),
        schema.node('fileReference', { id: 'synthetic-file' })
      ])
    ]),
    schema.node('doc', null, [
      schema.node('paragraph', null, [schema.text('Marked', [schema.mark('strong')])])
    ])
  ];
  for (const doc of docs) {
    const f = rendererFixture({ doc });
    t.after(() => f.actor.dispose());
    const before = f.actor.snapshot();
    assert.throws(
      () =>
        f.actor.compareAndSet({
          threadId: thread,
          expectedRevision: before.revision,
          text: 'Flatten'
        }),
      /composer_context_unsupported/
    );
    assert.deepEqual(f.view.state.doc.toJSON(), doc.toJSON());
    assert.equal(f.dispatches, 0);
  }
});

test('the renderer treats code-like input as exact message text and rejects unauthenticated or executable operations', (t) => {
  const f = rendererFixture();
  t.after(() => f.actor.dispose());
  const frame = {
    type: 'codex-phone-control-draft',
    token: 'fixture-token',
    epoch,
    id: 1,
    operation: 'compareAndSet',
    request: {
      threadId: thread,
      expectedRevision: f.actor.snapshot().revision,
      text: '<script>globalThis.__draftMustNotRun = true</script>\n$(not-a-command)\n\n'
    }
  };
  f.send({ ...frame, token: 'foreign' });
  f.send({ ...frame, epoch: 'old-renderer' });
  f.send({ ...frame, operation: 'eval' });
  assert.equal(f.dispatches, 0);
  assert.equal(f.replies.length, 0);
  f.send(frame);
  assert.equal(f.actor.snapshot().text, frame.request.text);
  assert.equal(f.dispatches, 1);
  f.send({ ...frame, request: { ...frame.request, text: 'Altered replay' } });
  assert.equal(f.dispatches, 1);
  assert.deepEqual(f.replies[1], f.replies[0]);
  assert.equal(f.actor.snapshot().text, frame.request.text);
});

test('two readable native composers for one chat refuse every write', async (t) => {
  const { host, views } = await webviewsFixture(t, [{}, {}]);
  await assert.rejects(
    host.compareAndSet({
      threadId: thread,
      expectedRevision: views[0].renderer.actor.snapshot().revision,
      text: 'Phone'
    }),
    (error) => error.code === 'native_queue_conflict'
  );
  assert.deepEqual(
    views.map((view) => view.renderer.dispatches),
    [0, 0]
  );
});

test('a competing instrumented composer in IME must remain an ambiguity and prevent writes', async (t) => {
  const { host, views } = await webviewsFixture(t, [{}, {}]);
  const expectedRevision = views[0].renderer.actor.snapshot().revision;
  views[1].renderer.document.dispatchEvent(new Event('compositionstart'));
  let result, failure;
  try {
    result = await host.compareAndSet({ threadId: thread, expectedRevision, text: 'Phone' });
  } catch (error) {
    failure = error;
  }
  assert.equal(
    views[0].renderer.dispatches,
    0,
    'A failed competing snapshot must not disappear from ownership checks: ' +
      JSON.stringify(result)
  );
  assert.ok(failure || result?.conflict);
});

test('a legacy companion on the same native profile must not be hidden by capability filtering', async (t) => {
  const { hub, calls, addHost } = hubFixture(t);
  const file = path.resolve('synthetic-profile', 'queued-follow-ups.json');
  addHost(file, 1);
  addHost(file, 0);
  let result, failure;
  try {
    result = await hub.draftCompareAndSet(thread, {
      expectedRevision: epoch + ':1',
      text: 'Phone'
    });
  } catch (error) {
    failure = error;
  }
  assert.equal(
    calls.filter((call) => call.method === 'draftCompareAndSet').length,
    0,
    'An unreadable competing native host must block the selected writer: ' + JSON.stringify(result)
  );
  assert.ok(failure);
});

test('a live rich document without a persisted mirror must not be imported as a plain phone draft', async (t) => {
  const doc = schema.node('doc', null, [
    schema.node('paragraph', null, [
      schema.text('Caption with buffered attachment'),
      schema.node('fileReference', { id: 'buffered-file' })
    ])
  ]);
  const { host } = await webviewsFixture(t, [{ doc }]);
  const native = new EditorLiveDrafts({
    mirror: { read: () => null },
    hosts: () => ({ draftSnapshot: (id) => host.snapshot(id) })
  });
  const value = { draft: null, ...(await native.snapshot(thread)) };
  let content;
  const composer = new ComposerDrafts({
    api: async () => value,
    capture: () => content,
    restore: (next) => {
      content = next;
    },
    notice() {}
  });
  composer.prepare(thread);
  await composer.open(thread);
  assert.equal(
    content.text,
    '',
    'Import must preserve the attachment/context boundary instead of copying only its caption'
  );
  assert.equal(value.nativeDraft.hasRichContext, true);
});

test('a plain live text document must retain the mirror’s external attachment warning', async (t) => {
  const { host } = await webviewsFixture(t, [{ text: 'Caption' }]);
  const native = new EditorLiveDrafts({
    mirror: {
      read: () => ({
        text: 'Caption',
        hasRichContext: true,
        hasAttachments: true,
        revision: 'persisted-only'
      })
    },
    hosts: () => ({ draftSnapshot: (id) => host.snapshot(id) })
  });
  const value = { draft: null, ...(await native.snapshot(thread)) };
  assert.equal(
    value.nativeDraft.hasRichContext,
    true,
    'Live text classification cannot clear attachment state held outside the ProseMirror document'
  );
  assert.equal(value.nativeDraft.hasAttachments, true);
  let content;
  const composer = new ComposerDrafts({
    api: async () => value,
    capture: () => content,
    restore: (next) => {
      content = next;
    },
    notice() {}
  });
  composer.prepare(thread);
  await composer.open(thread);
  assert.equal(content.text, '');
});

test('an uncertain native draft write remains fenced across a temporary adapter outage and later edits', async (t) => {
  let online = true,
    writes = 0;
  const native = {
    read: () => ({ text: 'Native', revision: epoch + ':1' }),
    snapshot: async () => ({
      nativeDraft: native.read(),
      nativeWritable: online,
      nativePreservesContext: true
    }),
    compareAndSet: async () => {
      writes++;
      throw Object.assign(Error('Lost acknowledgement'), { code: 'delivery_unknown' });
    }
  };
  const store = storageFixture(t, native);
  const body = {
    text: 'Phone one',
    attachments: [],
    expectedRevision: null,
    nativeRevision: epoch + ':1'
  };
  const first = await store.save(thread, body);
  assert.equal(first.draft.nativeSync, 'uncertain');
  online = false;
  const offline = await store.save(thread, {
    ...body,
    text: 'Phone two',
    expectedRevision: first.draft.revision
  });
  online = true;
  const later = await store.save(thread, {
    ...body,
    text: 'Phone three',
    expectedRevision: offline.draft.revision
  });
  assert.equal(writes, 1, 'Losing the adapter must not erase the durable uncertain-write fence');
  assert.equal(offline.draft.nativeSync, 'uncertain');
  assert.equal(later.draft.nativeSync, 'uncertain');
  assert.equal(later.draft.text, 'Phone three');
});

test('phone attachment identities remain encrypted locally and block text-only native replacement', async (t) => {
  let writes = 0;
  const store = storageFixture(t, {
    read: () => ({ text: 'Native', revision: epoch + ':1' }),
    compareAndSet: async () => {
      writes++;
      throw Error('Must not discard phone attachments');
    }
  });
  const attachment = '99999999-aaaa-4bbb-8ccc-dddddddddddd';
  const saved = await store.save(thread, {
    text: 'Phone caption',
    attachments: [attachment],
    expectedRevision: null,
    nativeRevision: epoch + ':1'
  });
  assert.equal(saved.draft.nativeSync, 'unsupported_context');
  assert.deepEqual(saved.draft.attachments, [attachment]);
  assert.equal(writes, 0);
  const bytes = fs.readFileSync(store.file(thread));
  assert.equal(bytes.includes(Buffer.from('Phone caption')), false);
  assert.equal(bytes.includes(Buffer.from(attachment)), false);
});

test('an older uninstrumented panel already routed to this chat remains a competing buffer', async (t) => {
  const { host, provider, views } = await webviewsFixture(t, [{}]);
  const older = rendererFixture({ text: 'Older native buffer' });
  t.after(() => older.actor.dispose());
  provider.editorPanels.set({ webview: {} }, { initialRoute: '/local/' + thread });
  await assert.rejects(
    host.compareAndSet({
      threadId: thread,
      expectedRevision: views[0].renderer.actor.snapshot().revision,
      text: 'Phone'
    }),
    (error) => error.code === 'native_queue_conflict'
  );
  assert.equal(views[0].renderer.dispatches, 0);
  assert.equal(older.actor.snapshot().text, 'Older native buffer');
});

test('an older panel navigated from another initial route must not disappear from ownership checks', async (t) => {
  const { host, provider, views } = await webviewsFixture(t, [{}]);
  const older = rendererFixture({ threadId: thread, text: 'Unpersisted second native buffer' });
  t.after(() => older.actor.dispose());
  // Its current renderer is on thread, but the only host-side route evidence is
  // the route on which this uninstrumented panel was originally initialized.
  provider.editorPanels.set(
    { webview: { nativeBuffer: older } },
    { initialRoute: '/local/' + otherThread }
  );
  let result, failure;
  try {
    result = await host.compareAndSet({
      threadId: thread,
      expectedRevision: views[0].renderer.actor.snapshot().revision,
      text: 'Phone'
    });
  } catch (error) {
    failure = error;
  }
  assert.equal(
    views[0].renderer.dispatches,
    0,
    'Initial route is not proof of an uninstrumented panel’s current chat: ' +
      JSON.stringify(result)
  );
  assert.ok(failure || result?.conflict);
  assert.equal(older.actor.snapshot().threadId, thread);
});

test('an existing sidebar outside editorPanels must be accounted for before a panel write', async (t) => {
  const { host, provider, views } = await webviewsFixture(t, [{}]);
  const older = rendererFixture({ threadId: thread, text: 'Buffered sidebar draft' });
  t.after(() => older.actor.dispose());
  // NativeDiscovery selects this provider using getReadySidebarView, but the
  // live-draft adapter currently never inventories its already-existing sidebar.
  const sidebar = { webview: { nativeBuffer: older } };
  provider.getReadySidebarView = async () => sidebar;
  let result, failure;
  try {
    result = await host.compareAndSet({
      threadId: thread,
      expectedRevision: views[0].renderer.actor.snapshot().revision,
      text: 'Phone'
    });
  } catch (error) {
    failure = error;
  }
  assert.equal(
    views[0].renderer.dispatches,
    0,
    'A readable panel does not exclude an uninstrumented sidebar: ' + JSON.stringify(result)
  );
  assert.ok(failure || result?.conflict);
  assert.equal(older.actor.snapshot().threadId, thread);
});

test('rich native documents expose read-only text capability throughout the projection', async (t) => {
  const doc = schema.node('doc', null, [
    schema.node('paragraph', null, [
      schema.text('Caption'),
      schema.node('fileReference', { id: 'existing-native-file' })
    ])
  ]);
  const { host, views } = await webviewsFixture(t, [{ doc }]);
  assert.equal(views[0].renderer.actor.snapshot().canWriteText, false);
  const projection = new EditorLiveDrafts({
    mirror: { read: () => null },
    hosts: () => ({ draftSnapshot: (id) => host.snapshot(id) })
  });
  const value = await projection.snapshot(thread);
  assert.equal(value.nativeWritable, false);
  assert.equal(value.nativeDraft.hasRichContext, true);
});

test('text-only CAS preserves existing external plugin state when the native transaction handler preserves it', (t) => {
  const context = {
    imageAttachments: [{ id: 'existing-image', bytes: new Uint8Array([19, 20, 21]) }],
    fileAttachments: [{ id: 'existing-file', path: 'synthetic-only.txt' }],
    attachmentOrder: ['existing-file', 'existing-image'],
    retainedDocument: { identity: 'retained-native-input' }
  };
  const key = new PluginKey('synthetic-native-context');
  const plugin = new Plugin({
    key,
    state: { init: () => context, apply: (_tr, previous) => previous }
  });
  const f = rendererFixture({ plugins: [plugin] });
  t.after(() => f.actor.dispose());
  const before = f.actor.snapshot();
  assert.equal(before.canWriteText, true);
  assert.equal(f.view.state.doc.toJSON().content[0].content[0].text, 'Native buffer');
  const caption = f.actor.compareAndSet({
    threadId: thread,
    expectedRevision: before.revision,
    text: 'Updated caption\nSecond line'
  });
  assert.equal(caption.applied, true);
  assert.strictEqual(
    key.getState(f.view.state),
    context,
    'The text writer must not replace the native editor state or reset its context plugin'
  );
  const clear = f.actor.compareAndSet({
    threadId: thread,
    expectedRevision: caption.snapshot.revision,
    text: ''
  });
  assert.equal(clear.applied, true);
  assert.strictEqual(key.getState(f.view.state), context);
  assert.deepEqual(context.attachmentOrder, ['existing-file', 'existing-image']);
  assert.deepEqual(context.imageAttachments[0].bytes, new Uint8Array([19, 20, 21]));
});

// Exercise the real version-specific context reader and renderer together.
// This models committed native atoms plus React attachment props, never SQLite.
async function liveContextFixture(t) {
  const contextLists = [
    'attachmentOrder',
    'imageAttachments',
    'imageCommentDrafts',
    'appshotContexts',
    'fileAttachments',
    'pastedTextAttachments',
    'uploadedFileAttachments',
    'addedFiles',
    'mcpAppModelContextAttachments',
    'selectedTextAttachments',
    'responseTextAnnotations'
  ];
  const projectionLists = [
    'appshotContexts',
    'pastedTextAttachments',
    'uploadedFileAttachments',
    'sharedThreadAttachments',
    'pendingFileAttachments',
    'pendingPastes',
    'mcpAppModelContextAttachments',
    'responseTextAnnotations',
    'selectedTextAttachments',
    'pullRequestChecks',
    'addedFiles',
    'shownImages',
    'shownFiles',
    'imageCommentGroups',
    'commentAttachments'
  ];
  const context = Object.fromEntries(contextLists.map((key) => [key, []]));
  const props = {
    ...Object.fromEntries(projectionLists.map((key) => [key, []])),
    chromeExtensionPageSelection: null,
    pullRequestMergeConflict: null,
    priorConversation: null,
    conversationId: thread,
    appshotCaptureState: {
      pendingCaptures: [],
      appshotCaptureRequestIds: [],
      appshotCaptureKeysByImageName: {},
      hasPendingCaptures: false
    }
  };
  const atom = {},
    operationAtom = {},
    queuedAtom = {},
    scopeType = {};
  const values = new Map([
    [atom, context],
    [operationAtom, false],
    [queuedAtom, false]
  ]);
  const scope = {
    scope: scopeType,
    node: {},
    chain: {},
    value: { kind: 'local', clientThreadId: 'local:' + thread, conversationId: thread },
    get(key) {
      assert.ok(values.has(key), 'Only verified native atoms may be read');
      return values.get(key);
    }
  };
  const ComposerContent = function verifiedNativeComposer() {};
  const nativeFiber = {
    type: ComposerContent,
    memoizedState: { memoizedState: [scope], next: null },
    return: null
  };
  let reader;
  const f = rendererFixture({ contextReader: (request) => reader(request) });
  t.after(() => f.actor.dispose());
  const element = f.view.dom;
  const projection = {
    editor: { composerController: { view: f.view } },
    attachments: { props },
    hasVisibleAttachments: false
  };
  const hostFiber = (element.__reactFiber$review = {
    memoizedProps: { viewProps: projection },
    return: nativeFiber
  });
  const committedRoot = { tag: 3, stateNode: {}, child: nativeFiber, return: null };
  committedRoot.stateNode.current = committedRoot;
  nativeFiber.return = committedRoot;
  nativeFiber.child = hostFiber;
  const runtime = () => {
    throw Error('A read-only snapshot must never require native factories');
  };
  runtime.c = Object.fromEntries(
    Object.entries({
      TSib: { np: atom, zq: () => false },
      Sd8U: { PR: scopeType },
      uIyc: { cf: operationAtom, $X: queuedAtom },
      gtou: { ComposerContent }
    }).map(([id, exports]) => [id, { id, exports }])
  );
  const script = {
    src: 'https://file%2B.vscode-resource.vscode-cdn.net/c%3A/Users/example/.vscode/extensions/openai.chatgpt-26.1201.41126-win32-x64/webview/assets/348410.770663f5ac.js'
  };
  f.window.location = { protocol: 'vscode-webview:' };
  f.document.querySelectorAll = (selector) =>
    selector.startsWith('script') ? [script] : [element];
  reader = await captureNativeContext(f.window, {
    importModule: async () => ({ __webpack_require__: runtime })
  });
  assert.equal(
    reader({ element, threadId: thread }).canWrite,
    true,
    'The unmodified committed fixture must affirmatively establish empty native context'
  );
  async function importPhone(mirrored = null) {
    const native = new EditorLiveDrafts({
      mirror: { read: () => mirrored },
      hosts: () => ({
        draftSnapshot: async () => ({ draft: f.actor.snapshot(), preservesNativeContext: true })
      })
    });
    const value = { draft: null, ...(await native.snapshot(thread)) };
    let content;
    const phone = new ComposerDrafts({
      api: async () => value,
      capture: () => content,
      restore: (next) => {
        content = next;
      },
      notice() {}
    });
    phone.prepare(thread);
    await phone.open(thread);
    return { value, content };
  }
  return {
    ...f,
    element,
    context,
    contextLists,
    props,
    projection,
    hostFiber,
    nativeFiber,
    scope,
    values,
    operationAtom,
    queuedAtom,
    importPhone,
    reader
  };
}

test('buffered native context atoms prevent caption-only import before any persisted mirror exists', async (t) => {
  for (const key of [
    'imageAttachments',
    'fileAttachments',
    'selectedTextAttachments',
    'mcpAppModelContextAttachments'
  ]) {
    const f = await liveContextFixture(t);
    const before = f.actor.snapshot();
    const item = { id: 'synthetic-buffered-' + key };
    f.context[key].push(item);
    const after = f.actor.snapshot();
    assert.equal(after.hasRichContext, true, key);
    assert.equal(after.canWriteText, false, key);
    assert.notEqual(after.revision, before.revision, key);
    assert.equal(
      f.actor.compareAndSet({ threadId: thread, expectedRevision: before.revision, text: 'Phone' })
        .conflict,
      true
    );
    const imported = await f.importPhone();
    assert.equal(imported.content.text, '', key);
    assert.strictEqual(f.context[key][0], item);
    assert.equal(f.dispatches, 0);
  }
});

test('pending native operations and projected paste/file/capture buffers invalidate plain import and CAS', async (t) => {
  for (const kind of [
    'operation',
    'submit',
    'pendingFileAttachments',
    'pendingPastes',
    'capture'
  ]) {
    const f = await liveContextFixture(t);
    const before = f.actor.snapshot();
    if (kind === 'operation') f.values.set(f.operationAtom, true);
    else if (kind === 'submit') f.values.set(f.queuedAtom, true);
    else if (kind === 'capture') f.props.appshotCaptureState.hasPendingCaptures = true;
    else f.props[kind].push({ id: 'synthetic-pending' });
    const after = f.actor.snapshot();
    assert.equal(after.hasRichContext, true, kind);
    assert.equal(after.canWriteText, false, kind);
    assert.notEqual(after.revision, before.revision, kind);
    assert.equal(
      f.actor.compareAndSet({ threadId: thread, expectedRevision: before.revision, text: 'Phone' })
        .conflict,
      true
    );
    assert.equal((await f.importPhone()).content.text, '', kind);
    assert.equal(f.dispatches, 0);
  }
});

test('a stale DOM fiber cannot hide a committed alternate attachment projection', async (t) => {
  const f = await liveContextFixture(t);
  const currentProjection = {
    ...f.projection,
    attachments: {
      props: { ...f.props, pendingFileAttachments: [{ id: 'buffered-current-file' }] }
    },
    hasVisibleAttachments: true
  };
  const rootState = {};
  const staleRoot = { tag: 3, stateNode: rootState, return: null };
  const currentRoot = { tag: 3, stateNode: rootState, return: null, alternate: staleRoot };
  staleRoot.alternate = currentRoot;
  rootState.current = currentRoot;
  f.nativeFiber.return = staleRoot;
  f.nativeFiber.tag = 0;
  staleRoot.child = f.nativeFiber;
  f.nativeFiber.child = f.hostFiber;
  f.hostFiber.tag = 5;
  f.hostFiber.stateNode = f.element;
  const currentNative = { ...f.nativeFiber, return: currentRoot, alternate: f.nativeFiber };
  f.nativeFiber.alternate = currentNative;
  const currentHost = {
    memoizedProps: { viewProps: currentProjection },
    return: currentNative,
    alternate: f.hostFiber
  };
  f.hostFiber.alternate = currentHost;
  currentHost.tag = 5;
  currentHost.stateNode = f.element;
  currentNative.child = currentHost;
  currentRoot.child = currentNative;
  let observed, failure;
  try {
    observed = f.actor.snapshot();
  } catch (error) {
    failure = error;
  }
  assert.ok(
    failure || observed?.hasRichContext,
    'The DOM expando can still point at an older fiber after root.current commits its alternate: ' +
      JSON.stringify(observed)
  );
  assert.equal(f.dispatches, 0);
});

test('unknown populated native context fields cannot establish an empty-context snapshot', async (t) => {
  const f = await liveContextFixture(t);
  f.context.futureBufferedAttachments = [{ id: 'unknown-native-context' }];
  let observed, failure;
  try {
    observed = f.actor.snapshot();
  } catch (error) {
    failure = error;
  }
  assert.ok(
    failure || observed?.hasRichContext,
    'An unsupported populated native field must fail closed instead of authorizing plain import: ' +
      JSON.stringify(observed)
  );
});

test('malformed native attachment visibility cannot be treated as an empty projection', async (t) => {
  const f = await liveContextFixture(t);
  f.projection.hasVisibleAttachments = 'pending';
  let observed, failure;
  try {
    observed = f.actor.snapshot();
  } catch (error) {
    failure = error;
  }
  assert.ok(
    failure || observed?.hasRichContext,
    'A nonboolean visibility contract must not silently become false: ' + JSON.stringify(observed)
  );
});

test('an unreadable live context must not fall back to caption-only import from a stale plain mirror', async (t) => {
  const f = await liveContextFixture(t);
  f.props.pendingFileAttachments.push({ id: 'live-file-not-persisted' });
  f.props.newUnsupportedContext = [];
  assert.throws(() => f.actor.snapshot(), /context_projection_unsupported/);
  const imported = await f.importPhone({
    text: 'Persisted caption from before the live attachment',
    revision: 'persisted-before-buffer',
    hasRichContext: false,
    readOnly: true
  });
  assert.equal(imported.value.nativeWritable, false);
  assert.equal(
    imported.content.text,
    '',
    'Live context failure is not proof that the stale persisted caption has no current attachments'
  );
  assert.equal(f.dispatches, 0);
});

test('a rejected cached queue discovery leaves the independently acquired live draft port usable', async (t) => {
  const { host: port, views } = await webviewsFixture(t, [{}]);
  let queueDiscoveries = 0,
    draftAcquisitions = 0;
  const native = new NativeQueueHost({
    queuePath: path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      'synthetic-profile',
      'queued-follow-ups.json'
    ),
    getDraftHost: async () => {
      draftAcquisitions++;
      return port;
    }
  });
  t.after(() => native.close());
  native.discovery.discover = async () => {
    queueDiscoveries++;
    throw Object.assign(Error('Synthetic unsupported queue'), { code: 'native_queue_unsupported' });
  };
  await assert.rejects(native.snapshot('bridge_queue_capabilities'), {
    code: 'native_queue_unsupported'
  });
  assert.deepEqual(await native.draftCapabilities(), { nativeDraftVersion: 1 });
  const before = await native.draftSnapshot(thread);
  assert.equal(before.draft.threadId, thread);
  const request = {
    threadId: thread,
    expectedRevision: before.draft.revision,
    text: 'Independent draft\nExact second line'
  };
  const result = await native.draftCompareAndSet(request);
  assert.equal(result.applied, true);
  assert.equal((await native.draftSnapshot(thread)).draft.text, request.text);
  assert.equal(
    (await native.draftCompareAndSet({ ...request, text: 'Stale must not overwrite' })).conflict,
    true
  );
  await assert.rejects(native.snapshot('bridge_queue_capabilities'), {
    code: 'native_queue_unsupported'
  });
  assert.equal(queueDiscoveries, 1);
  assert.equal(draftAcquisitions, 1);
  assert.equal(views[0].renderer.dispatches, 1);
});

test('a ready independent draft port can start its channel while the native queue capability probe is unresolved', async (t) => {
  let beginQueue, rejectQueue;
  const queueStarted = new Promise((resolve) => {
    beginQueue = resolve;
  });
  const blockedQueue = new Promise((_resolve, reject) => {
    rejectQueue = reject;
  });
  const sockets = [];
  class SyntheticSocket extends EventEmitter {
    constructor() {
      super();
      this.readyState = 0;
      this.bufferedAmount = 0;
      sockets.push(this);
    }
    send() {
      throw Error('This fixture must not send a real native request');
    }
    terminate() {
      if (this.readyState === 3) return;
      this.readyState = 3;
      this.emit('close');
    }
  }
  const native = {
    draftCapabilities: async () => ({ nativeDraftVersion: 1 }),
    draftSnapshot: async () => ({ draft: null }),
    draftCompareAndSet: async () => {
      throw Error('No writes in this transport readiness fixture');
    },
    snapshot: async () => {
      beginQueue();
      return blockedQueue;
    },
    close() {}
  };
  const client = new EditorHostClient({
    getConnection: async () => ({
      url: 'ws://127.0.0.1:12345/api/editor-host',
      token: 'synthetic-only',
      queuePath: path.join(
        path.dirname(fileURLToPath(import.meta.url)),
        'synthetic-profile',
        'queued-follow-ups.json'
      ),
      version: '26.1201.41126'
    }),
    getNativeHost: async () => native,
    loadChannel: async () => ({
      SecureChannel: class {
        async offer() {
          return new Uint8Array([0]);
        }
      },
      encryptedProtocol: 'synthetic-only'
    }),
    WebSocketClass: SyntheticSocket
  });
  client.started = true;
  const connecting = client.connect();
  t.after(async () => {
    client.stop();
    rejectQueue(
      Object.assign(Error('Synthetic queue remained unavailable'), {
        code: 'native_queue_unavailable'
      })
    );
    await connecting.catch(() => {});
  });
  await queueStarted;
  await nextEventLoopTurn();
  assert.equal(
    sockets.length,
    1,
    'A queue capability probe must not hold an already verified draft channel closed'
  );
});

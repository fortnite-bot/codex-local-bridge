import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Schema } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { installLiveDraftRenderer } from '../editor-owner/live-draft-renderer.cjs';
import { LiveDraftWebviews } from '../editor-owner/live-draft-webview.cjs';

const thread = '11111111-2222-4333-8444-555555555555';
const other = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

// Native-view protocol fixture: a successful transport response is not proof
// that the responding buffer was absent or belonged to another conversation.
class View {
  constructor(reply) {
    this.reply = reply;
    this.events = new EventEmitter();
  }
  get html() {
    return '<html><head></head><body></body></html>';
  }
  set html(value) {
    this.value = value;
  }
  onDidReceiveMessage(callback) {
    this.events.on('message', callback);
    return { dispose: () => this.events.off('message', callback) };
  }
  postMessage(frame) {
    queueMicrotask(() =>
      this.events.emit('message', {
        ...frame,
        type: 'codex-phone-control-draft-reply',
        result: this.reply(frame)
      })
    );
    return Promise.resolve(true);
  }
}
function fixture(t, competingReply) {
  const target = new View((frame) => ({
    threadId: thread,
    revision: frame.epoch + ':1',
    text: 'Native buffer',
    hasRichContext: false,
    canWriteText: true
  }));
  const competitor = new View(() => competingReply);
  const provider = {
    editorPanels: new Map([
      [{ webview: target }, {}],
      [{ webview: competitor }, {}]
    ])
  };
  const host = new LiveDraftWebviews({
    provider,
    rendererRoot: 'fixture',
    rendererUri: () => 'fixture.js'
  });
  host.instrument(target);
  host.instrument(competitor);
  t.after(() => host.close());
  return host;
}

for (const [label, reply] of [
  ['empty response', {}],
  ['unproved other-thread identity', { threadId: other }],
  ['false inactive flag', { inactive: false }],
  ['partial inactive response', { inactive: true, threadId: other }]
]) {
  test(
    'an instrumented competing buffer with ' + label + ' cannot authorize draft ownership',
    async (t) => {
      const host = fixture(t, reply);
      await assert.rejects(
        host.snapshot(thread),
        (error) => error.code === 'native_queue_conflict'
      );
    }
  );
}

test('an exact inactive acknowledgement can exclude a view without a composer', async (t) => {
  const host = fixture(t, { inactive: true });
  assert.equal((await host.snapshot(thread)).draft.text, 'Native buffer');
});

async function contextIdentityProbe(route, provenance = 'native') {
  const { captureNativeContext } = await import('../editor-owner/native-composer-context.cjs');
  const nativeScope = {},
    contextAtom = {},
    pendingAtom = {},
    submitAtom = {},
    uploadAtom = {};
  const context = Object.fromEntries(
    [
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
    ].map((name) => [name, []])
  );
  const values = new Map([
    [contextAtom, context],
    [pendingAtom, false],
    [submitAtom, false],
    [uploadAtom, { disabled: false, files: [] }]
  ]);
  const scope = {
    scope: nativeScope,
    node: {},
    chain: {},
    value: route,
    get: (atom) => values.get(atom)
  };
  const manager = {
    state$: uploadAtom,
    clear() {},
    register() {},
    add() {},
    remove() {},
    connectHomeDraft() {}
  };
  const uploadFactory = {};
  const deps = [scope.chain, uploadFactory, 'actual-upload-key'];
  if (provenance === 'foreign-chain') deps[0] = {};
  if (provenance === 'foreign-factory') deps[1] = {};
  const fiber = {
    memoizedProps: {},
    memoizedState: {
      memoizedState: [scope, [scope.node]],
      next: {
        memoizedState: [
          () => {
            throw Error('Must not execute snapshot closure');
          },
          deps
        ],
        next: { memoizedState: { disposal: undefined, value: manager }, next: null }
      }
    }
  };
  if (provenance === 'foreign-fiber') {
    fiber.memoizedState.next.next = null;
    fiber.return = { memoizedState: { memoizedState: { disposal: undefined, value: manager } } };
  }
  const element = { __reactFiber$review: fiber };
  const rootUrl =
    'https://file+.vscode-resource.vscode-cdn.net/c%3A/fixture/openai.chatgpt-26.1201.41126-win32-x64/webview/assets/348410.770663f5ac.js';
  const runtime = () => {
    throw Error('Must not execute native factories');
  };
  runtime.c = Object.fromEntries(
    Object.entries({
      TSib: { np: contextAtom, zq: () => false },
      Sd8U: { PR: nativeScope },
      uIyc: { cf: pendingAtom, $X: submitAtom },
      xCqv: { Z9: uploadFactory }
    }).map(([id, exports]) => [id, { id, exports }])
  );
  if (provenance.startsWith('native-')) {
    const ComposerContent = function nativeComposerContent() {};
    runtime.c.gtou = { id: 'gtou', exports: { ComposerContent } };
    delete runtime.c.xCqv;
    fiber.type = ComposerContent;
    fiber.memoizedState.next = null;
    const nativeSchema = new Schema({
      nodes: {
        doc: { content: 'paragraph+' },
        paragraph: { content: 'text*' },
        text: {}
      }
    });
    const documentNode = nativeSchema.node('doc', null, [
      nativeSchema.node('paragraph', null, nativeSchema.text('Native context fixture'))
    ]);
    element.pmViewDesc = { dom: element, node: documentNode };
    const view = { dom: element, docView: element.pmViewDesc, state: { doc: documentNode } };
    const attachmentProps = Object.fromEntries(
      [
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
      ].map((key) => [key, []])
    );
    Object.assign(attachmentProps, {
      chromeExtensionPageSelection: null,
      pullRequestMergeConflict: null,
      priorConversation: null,
      conversationId: thread,
      directBrowserConversationId: thread,
      directBrowserTabId: null,
      appshotCaptureState: {
        pendingCaptures: [],
        appshotCaptureRequestIds: [],
        hasPendingCaptures: false,
        appshotCaptureKeysByImageName: {}
      },
      imagePreviewState: undefined,
      filePreviewSettings: {},
      sketchComposer: { current: null },
      openFileCwd: 'synthetic-workspace',
      currentLocalExecutionHostId: 'local',
      fileAttachmentExecutionHostId: 'local'
    });
    if (provenance === 'native-chrome-selection')
      attachmentProps.chromeExtensionPageSelection = { selectedText: 'Synthetic retained context' };
    if (provenance === 'native-prior-conversation')
      attachmentProps.priorConversation = { id: 'synthetic-prior-chat' };
    if (provenance === 'native-pr-checks')
      attachmentProps.pullRequestChecks = [{ id: 'synthetic-check' }];
    if (provenance === 'native-wrong-dom') view.dom = {};
    if (provenance === 'native-equal-doc')
      view.state.doc = nativeSchema.nodeFromJSON(documentNode.toJSON());
    if (provenance === 'native-different-doc')
      view.state.doc = nativeSchema.node('doc', null, [
        nativeSchema.node('paragraph', null, nativeSchema.text('Changed native document'))
      ]);

    const hostFiber = {
      memoizedProps: {
        viewProps: {
          hasVisibleAttachments: false,
          editor: { composerController: { view } },
          attachments: { type: function nativeAttachmentTray() {}, props: attachmentProps }
        }
      },
      return: fiber
    };
    const root = { tag: 3, stateNode: {}, child: fiber, return: null };
    root.stateNode.current = root;
    fiber.return = root;
    fiber.child = hostFiber;
    element.__reactFiber$review = hostFiber;
    if (provenance === 'native-operation') values.set(pendingAtom, true);
    if (provenance === 'native-submit') values.set(submitAtom, true);
    if (provenance === 'native-capture-order')
      context.attachmentOrder.push('pending:synthetic-capture');
  }
  let highest = element.__reactFiber$review;
  while (highest.return) {
    highest.return.child = highest;
    highest = highest.return;
  }
  if (highest.tag !== 3) {
    const root = { tag: 3, stateNode: {}, child: highest, return: null };
    root.stateNode.current = root;
    highest.return = root;
  }
  const read = await captureNativeContext(
    {
      location: { protocol: 'vscode-webview:' },
      document: { querySelectorAll: () => [{ src: rootUrl }] }
    },
    { importModule: async () => ({ __webpack_require__: runtime }) }
  );
  const readContext = () => read({ element, threadId: thread });
  readContext.publishPrompt = (text) => values.set(contextAtom, { ...context, prompt: text });
  return readContext;
}

test('a local scope cannot substitute its conversation alias for a different client thread', async () => {
  const read = await contextIdentityProbe({
    kind: 'local',
    clientThreadId: other,
    conversationId: thread
  });
  assert.throws(read, /context_chat_identity_mismatch/);
});

test('a local scope with the exact client thread accepts a different conversation alias', async () => {
  const read = await contextIdentityProbe({
    kind: 'local',
    clientThreadId: thread,
    conversationId: other
  });
  assert.equal(read().threadId, thread);
});

function rendererProbe({ context, capture } = {}) {
  const schema = new Schema({
    nodes: {
      doc: { content: 'paragraph+' },
      paragraph: { content: 'text*' },
      text: {}
    }
  });
  const doc = schema.node('doc', null, [
    schema.node('paragraph', null, schema.text('Native text'))
  ]);
  const document = new EventTarget(),
    window = new EventTarget(),
    replies = [];
  const element = {
    parentElement: null,
    getAttribute: (name) => (name === 'data-thread-id' ? thread : null)
  };
  let dispatches = 0;
  const view = {
    dom: element,
    editable: true,
    isDestroyed: false,
    composing: false,
    state: EditorState.create({ schema, doc }),
    domObserver: { flush() {} },
    dispatch(transaction) {
      dispatches++;
      this.state = this.state.apply(transaction);
    }
  };
  element.pmViewDesc = view.docView = { view };
  document.querySelectorAll = () => [element];
  window.document = document;
  const value = context || {
    threadId: thread,
    revision: 'plain-context-1',
    hasContext: false,
    pending: false,
    canWrite: true
  };
  const reader = () => ({ ...value });
  const epoch = '66666666-7777-4888-8999-aaaaaaaaaaaa';
  const actor = installLiveDraftRenderer(window, {
    epoch,
    token: 'review-token',
    api: { postMessage: (reply) => replies.push(reply) },
    ...(capture ? { captureNativeContext: capture } : { contextReader: reader })
  });
  function send(id, operation, request) {
    const event = new Event('message');
    event.data = {
      type: 'codex-phone-control-draft',
      epoch,
      token: 'review-token',
      id,
      operation,
      request
    };
    window.dispatchEvent(event);
  }
  return {
    actor,
    view,
    element,
    context: value,
    reader,
    replies,
    send,
    epoch,
    dispatches: () => dispatches
  };
}
const flushTasks = () => new Promise((resolve) => setImmediate(resolve));

test('a pending native context operation invalidates an acknowledged plain text revision', (t) => {
  const f = rendererProbe();
  t.after(() => f.actor.dispose());
  const acknowledged = f.actor.snapshot();
  Object.assign(f.context, { revision: 'pending-context-2', pending: true, canWrite: false });
  const result = f.actor.compareAndSet({
    threadId: thread,
    expectedRevision: acknowledged.revision,
    text: 'Must not overwrite'
  });
  assert.equal(result.conflict, true);
  assert.equal(result.snapshot.canWriteText, false);
  assert.notEqual(result.snapshot.revision, acknowledged.revision);
  assert.equal(f.dispatches(), 0);
  assert.equal(f.view.state.doc.textContent, 'Native text');
});

test('native attachment context blocks replacing its caption even when the text document is plain', (t) => {
  const f = rendererProbe({
    context: {
      threadId: thread,
      revision: 'attachment-context-1',
      hasContext: true,
      pending: false,
      canWrite: false
    }
  });
  t.after(() => f.actor.dispose());
  const read = f.actor.snapshot();
  assert.equal(read.hasRichContext, true);
  assert.equal(read.canWriteText, false);
  assert.throws(
    () => f.actor.compareAndSet({ threadId: thread, expectedRevision: read.revision, text: '' }),
    /composer_context_unsupported/
  );
  assert.equal(f.dispatches(), 0);
  assert.equal(f.view.state.doc.textContent, 'Native text');
});

test('concurrent duplicate writes awaiting native context capture dispatch only once', async (t) => {
  let resolveCapture,
    captures = 0;
  const waiting = new Promise((resolve) => {
    resolveCapture = resolve;
  });
  const f = rendererProbe({
    capture: () => {
      captures++;
      return waiting;
    }
  });
  t.after(() => f.actor.dispose());
  f.send(1, 'snapshot');
  const request = { threadId: thread, expectedRevision: f.epoch + ':1', text: 'Exactly once' };
  f.send(2, 'compareAndSet', request);
  f.send(2, 'compareAndSet', { ...request, text: 'Must not replace first result' });
  await flushTasks();
  assert.equal(captures, 1);
  assert.equal(f.replies.length, 0);
  resolveCapture(f.reader);
  await flushTasks();
  assert.equal(f.dispatches(), 1);
  assert.equal(f.view.state.doc.textContent, 'Exactly once');
  const acknowledgements = f.replies.filter((reply) => reply.id === 2);
  assert.ok(acknowledgements.length >= 1);
  assert.ok(acknowledgements.every((reply) => reply.result?.applied === true));
  for (const reply of acknowledgements) assert.deepEqual(reply, acknowledgements[0]);
  const beforeReplay = f.replies.length;
  f.send(2, 'compareAndSet', { ...request, text: 'Completed replay must not replace' });
  assert.equal(f.replies.length, beforeReplay + 1);
  assert.deepEqual(f.replies.at(-1), acknowledgements[0]);
  assert.equal(f.dispatches(), 1);
});

test('disposing during pending context capture suppresses late replies and writes', async () => {
  let resolveCapture;
  const waiting = new Promise((resolve) => {
    resolveCapture = resolve;
  });
  const f = rendererProbe({ capture: () => waiting });
  f.send(1, 'snapshot');
  f.send(2, 'compareAndSet', {
    threadId: thread,
    expectedRevision: f.epoch + ':1',
    text: 'Late write'
  });
  await flushTasks();
  f.actor.dispose();
  resolveCapture(f.reader);
  await flushTasks();
  assert.equal(f.dispatches(), 0);
  assert.equal(f.replies.length, 0);
  assert.equal(f.view.state.doc.textContent, 'Native text');
});

for (const provenance of ['foreign-chain', 'foreign-factory', 'foreign-fiber']) {
  test(
    'an upload manager with ' + provenance + ' cannot establish empty native context',
    async () => {
      const read = await contextIdentityProbe(
        { kind: 'local', clientThreadId: thread, conversationId: other },
        provenance
      );
      assert.throws(read, /context_upload_scope_unproven/);
    }
  );
}

test('pending native context capture admits at most 128 authenticated requests', async (t) => {
  let resolveCapture,
    captures = 0;
  const waiting = new Promise((resolve) => {
    resolveCapture = resolve;
  });
  const f = rendererProbe({
    capture: () => {
      captures++;
      return waiting;
    }
  });
  t.after(() => f.actor.dispose());
  for (let id = 1; id <= 128; id++) f.send(id, 'snapshot');
  f.send(129, 'compareAndSet', {
    threadId: thread,
    expectedRevision: f.epoch + ':1',
    text: 'Overflow must not write'
  });
  await flushTasks();
  assert.equal(captures, 1);
  assert.equal(f.replies.length, 0);
  resolveCapture(f.reader);
  await flushTasks();
  assert.equal(f.replies.length, 128);
  assert.ok(f.replies.every((reply) => reply.id >= 1 && reply.id <= 128));
  assert.equal(f.dispatches(), 0);
  assert.equal(f.view.state.doc.textContent, 'Native text');
  const current = f.actor.snapshot();
  f.send(130, 'compareAndSet', {
    threadId: thread,
    expectedRevision: current.revision,
    text: 'Fresh admitted write'
  });
  assert.equal(f.replies.at(-1).result.applied, true);
  assert.equal(f.dispatches(), 1);
});

test('failed native context capture cannot dispatch text or leak its diagnostic content', async (t) => {
  const f = rendererProbe({
    capture: async () => {
      throw Error('private diagnostic: native text and paths');
    }
  });
  t.after(() => f.actor.dispose());
  const request = { threadId: thread, expectedRevision: f.epoch + ':1', text: 'Must not write' };
  f.send(1, 'compareAndSet', request);
  await flushTasks();
  assert.equal(f.replies.length, 1);
  assert.equal(f.replies[0].error, 'composer_write_uncertain');
  assert.equal(f.replies[0].result, undefined);
  assert.ok(!JSON.stringify(f.replies).includes('private diagnostic'));
  f.send(2, 'compareAndSet', request);
  await flushTasks();
  assert.equal(f.replies.at(-1).error, 'composer_write_uncertain');
  assert.equal(f.dispatches(), 0);
  assert.equal(f.view.state.doc.textContent, 'Native text');
});

test('a replayed write identity after renderer disposal cannot reach its former native buffer', async () => {
  const f = rendererProbe();
  const before = f.actor.snapshot();
  const request = { threadId: thread, expectedRevision: before.revision, text: 'One real write' };
  f.send(1, 'compareAndSet', request);
  assert.equal(f.dispatches(), 1);
  assert.equal(f.replies.length, 1);
  f.actor.dispose();
  f.send(1, 'compareAndSet', { ...request, text: 'Replayed after disposal' });
  f.send(2, 'compareAndSet', {
    ...request,
    expectedRevision: f.replies[0].result.snapshot.revision,
    text: 'Fresh identity after disposal'
  });
  await flushTasks();
  assert.equal(f.dispatches(), 1);
  assert.equal(f.replies.length, 1);
  assert.equal(f.view.state.doc.textContent, 'One real write');
});

for (const pendingSource of ['native-operation', 'native-submit', 'native-capture-order']) {
  test(
    'actual native composer branch refuses text replacement during ' + pendingSource,
    async () => {
      const read = await contextIdentityProbe(
        { kind: 'local', clientThreadId: 'local:' + thread, conversationId: thread },
        pendingSource
      );
      const snapshot = read();
      assert.equal(snapshot.canWrite, false);
      assert.ok(snapshot.pending || snapshot.hasContext);
    }
  );
}

test('native nearest composerController resolves the exact root without scanning unrelated large ancestors', (t) => {
  const f = rendererProbe();
  t.after(() => f.actor.dispose());
  f.element.pmViewDesc = f.view.docView = {};
  f.element.getAttribute = () => null;
  const terminal = { memoizedProps: { conversationId: thread } };
  Object.defineProperty(terminal, 'memoizedState', {
    get() {
      throw Error('Must not inspect unrelated large component hooks');
    }
  });
  let chain = terminal;
  for (let i = 0; i < 50; i++) chain = { memoizedProps: {}, return: chain };
  f.element.__reactFiber$review = {
    memoizedProps: { composerController: { view: f.view } },
    return: chain
  };
  const before = f.actor.snapshot();
  assert.equal(before.text, 'Native text');
  const result = f.actor.compareAndSet({
    threadId: thread,
    expectedRevision: before.revision,
    text: 'Native controller path'
  });
  assert.equal(result.applied, true);
  assert.equal(f.dispatches(), 1);
});

for (const retainedContext of [
  'native-chrome-selection',
  'native-prior-conversation',
  'native-pr-checks'
]) {
  test(
    'native attachment projection keeps ' +
      retainedContext +
      ' from being treated as plain caption text',
    async () => {
      const read = await contextIdentityProbe(
        { kind: 'local', clientThreadId: 'local:' + thread, conversationId: thread },
        retainedContext
      );
      const snapshot = read();
      assert.equal(snapshot.canWrite, false);
      assert.equal(snapshot.hasContext, true);
    }
  );
}

test('native attachment projection from a different EditorView cannot prove this buffer is plain', async () => {
  const read = await contextIdentityProbe(
    { kind: 'local', clientThreadId: 'local:' + thread, conversationId: thread },
    'native-wrong-dom'
  );
  assert.throws(read, /context_/);
});

test('publishing the text-only native prompt snapshot does not invent an attachment revision change', async () => {
  const read = await contextIdentityProbe(
    { kind: 'local', clientThreadId: 'local:' + thread, conversationId: thread },
    'native-plain'
  );
  const before = read();
  read.publishPrompt('The native text document already supplied its own acknowledged revision');
  const after = read();
  assert.equal(after.canWrite, true);
  assert.equal(after.hasContext, false);
  assert.equal(after.revision, before.revision);
});

for (const clientThreadId of [thread, 'remote:' + thread, 'local:' + other]) {
  test(
    'actual native local scope rejects client identity ' + clientThreadId.split(':')[0],
    async () => {
      const read = await contextIdentityProbe(
        { kind: 'local', clientThreadId, conversationId: thread },
        'native-plain'
      );
      assert.throws(read, /context_chat_identity_mismatch/);
    }
  );
}

test('native prefixed client identity also requires the exact unprefixed conversation identity', async () => {
  const read = await contextIdentityProbe(
    { kind: 'local', clientThreadId: 'local:' + thread, conversationId: other },
    'native-plain'
  );
  assert.throws(read, /context_chat_identity_mismatch/);
});

test('a distinct but structurally equal ProseMirror document remains the native root projection', async () => {
  const read = await contextIdentityProbe(
    { kind: 'local', clientThreadId: 'local:' + thread, conversationId: thread },
    'native-equal-doc'
  );
  assert.equal(read().canWrite, true);
});

test('a ProseMirror root with different contents cannot corroborate the current editor state', async () => {
  const read = await contextIdentityProbe(
    { kind: 'local', clientThreadId: 'local:' + thread, conversationId: thread },
    'native-different-doc'
  );
  assert.throws(read, /context_projection_editor_mismatch/);
});

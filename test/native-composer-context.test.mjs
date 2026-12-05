import { validateNativeResourceEntry } from '../editor-owner/native-resource-entry.cjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const { captureNativeContext } = createRequire(import.meta.url)(
  '../editor-owner/native-composer-context.cjs'
);

const threadId = '12345678-1234-1234-1234-123456789abc';
const url =
  'https://file+.vscode-resource.vscode-cdn.net/c%3A/Users/example/.vscode/extensions/openai.chatgpt-26.1201.41126-win32-x64/webview/assets/348410.770663f5ac.js';
function fixture() {
  const atom = {},
    pending = {},
    queued = {},
    scopeType = {},
    state = {};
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
    ].map((key) => [key, []])
  );
  const uploads = { disabled: false, files: [] };
  const values = new Map([
    [atom, context],
    [pending, false],
    [queued, false],
    [state, uploads]
  ]);
  const scope = {
    scope: scopeType,
    node: {},
    chain: {},
    value: { kind: 'local', clientThreadId: threadId, conversationId: threadId },
    get(key) {
      assert.ok(values.has(key), 'Only verified native atom identities may be read');
      return values.get(key);
    }
  };
  const manager = {
    state$: state,
    clear() {},
    register() {},
    add() {},
    remove() {},
    connectHomeDraft() {}
  };
  const uploadFactory = {};
  const fiber = {
    memoizedState: {
      memoizedState: [scope, [scope.node]],
      next: {
        memoizedState: [
          () => {
            throw Error('Do not invoke native snapshot closures');
          },
          [scope.chain, uploadFactory, 'upload-key']
        ],
        next: { memoizedState: { disposal: undefined, value: manager }, next: null }
      }
    },
    memoizedProps: {}
  };
  const root = { tag: 3, stateNode: {}, child: fiber, return: null };
  root.stateNode.current = root;
  fiber.return = root;
  const element = { __reactFiber$test: fiber };
  const window = {
    location: { protocol: 'vscode-webview:' },
    document: {
      querySelectorAll() {
        return [{ src: url }];
      }
    }
  };
  const runtime = () => {
    throw Error('Must never execute native factories');
  };
  runtime.c = Object.fromEntries(
    Object.entries({
      TSib: { np: atom, zq: () => false },
      Sd8U: { PR: scopeType },
      uIyc: { cf: pending, $X: queued },
      xCqv: { Z9: uploadFactory }
    }).map(([id, exports]) => [id, { id, exports }])
  );
  const imports = [];
  const options = {
    importModule: async (src) => {
      imports.push(src);
      return { __webpack_require__: runtime };
    }
  };
  return {
    window,
    options,
    imports,
    runtime,
    element,
    scope,
    manager,
    context,
    uploads,
    values,
    pending,
    queued
  };
}

test('reads exact live atom identities without invoking runtime or writes', async () => {
  const f = fixture(),
    read = await captureNativeContext(f.window, f.options);
  assert.deepEqual(f.imports, [url]);
  const first = read({ element: f.element, threadId });
  assert.equal(first.canWrite, true);
  assert.equal(first.revision, read({ element: f.element, threadId }).revision);
  f.context.imageAttachments.push({ privateContent: 'never returned' });
  const second = read({ element: f.element, threadId });
  assert.equal(second.canWrite, false);
  assert.notEqual(first.revision, second.revision);
  assert.ok(!JSON.stringify(second).includes('privateContent'));
});

test('accepts actual native percent-encoded resource hostname without changing import URL', async () => {
  const f = fixture();
  const actual = url.replace('file+', 'file%2B');
  f.window.document.querySelectorAll = () => [{ src: actual }];
  const read = await captureNativeContext(f.window, f.options);
  assert.deepEqual(f.imports, [actual]);
  assert.equal(read({ element: f.element, threadId }).canWrite, true);
});

test('classic external script exposes browser capture without requiring CommonJS', () => {
  const window = {};
  vm.runInNewContext(
    readFileSync(new URL('../editor-owner/native-composer-context.cjs', import.meta.url), 'utf8'),
    { window }
  );
  const descriptor = Object.getOwnPropertyDescriptor(
    window,
    '__codexPhoneControlCaptureNativeContext_v1'
  );
  assert.equal(typeof descriptor.value, 'function');
  assert.equal(descriptor.configurable, true);
  assert.equal(descriptor.enumerable, false);
});

test('blocks pending uploads and operations before an attachment exists', async () => {
  for (const kind of ['upload', 'operation', 'submit']) {
    const f = fixture(),
      read = await captureNativeContext(f.window, f.options);
    if (kind === 'upload') f.uploads.files.push({ file: {} });
    else f.values.set(kind === 'operation' ? f.pending : f.queued, true);
    const result = read({ element: f.element, threadId });
    assert.equal(result.hasContext, false);
    assert.equal(result.pending, true);
    assert.equal(result.canWrite, false);
  }
});

test('honors native context predicate for context outside main snapshot arrays', async () => {
  const f = fixture();
  f.runtime.c.TSib.exports.zq = (scope, options) => {
    assert.equal(scope, f.scope);
    assert.equal(options.ignoreModelContext, false);
    return true;
  };
  const read = await captureNativeContext(f.window, f.options);
  assert.equal(read({ element: f.element, threadId }).canWrite, false);
});

test('rejects wrong thread, absent and ambiguous native scopes or upload managers', async () => {
  for (const kind of ['thread', 'scope', 'manager', 'ambiguous']) {
    const f = fixture(),
      read = await captureNativeContext(f.window, f.options);
    if (kind === 'thread') f.scope.value.clientThreadId = '87654321-1234-1234-1234-123456789abc';
    if (kind === 'scope') f.scope.scope = {};
    if (kind === 'manager') delete f.manager.connectHomeDraft;
    if (kind === 'ambiguous') f.element.__reactFiber$test.memoizedProps.other = { ...f.scope };
    assert.throws(() => read({ element: f.element, threadId }), /context_/);
  }
});

test('refuses unloaded module, unknown version, untrusted origin and query-busted root', async () => {
  for (const kind of ['unloaded', 'version', 'origin', 'query', 'duplicate']) {
    const f = fixture();
    if (kind === 'unloaded') delete f.runtime.c.TSib;
    if (kind === 'origin') f.window.location.protocol = 'https:';
    if (kind === 'version')
      f.window.document.querySelectorAll = () => [{ src: url.replace('26.1201', '26.1202') }];
    if (kind === 'query') f.window.document.querySelectorAll = () => [{ src: url + '?reload=1' }];
    if (kind === 'duplicate')
      f.window.document.querySelectorAll = () => [{ src: url }, { src: url }];
    await assert.rejects(captureNativeContext(f.window, f.options), /context_/);
    if (kind !== 'unloaded') assert.equal(f.imports.length, 0);
  }
});

test('refuses malformed native snapshots and exceeds no bounded hook walk', async () => {
  const f = fixture(),
    read = await captureNativeContext(f.window, f.options);
  delete f.context.selectedTextAttachments;
  assert.throws(() => read({ element: f.element, threadId }), /snapshot_unsupported/);
  const g = fixture(),
    readG = await captureNativeContext(g.window, g.options);
  g.element.__reactFiber$test.memoizedState.memoizedState = new Array(401).fill(null);
  assert.throws(() => readG({ element: g.element, threadId }), /inspection_limit/);
});

test('does not silently hide competing composers beyond node or fiber ancestry limits', async () => {
  for (const kind of ['node', 'fiber']) {
    const f = fixture(),
      read = await captureNativeContext(f.window, f.options);
    const competitor = { ...f.scope, value: { ...f.scope.value } };
    if (kind === 'node') {
      let node = f.element;
      for (let n = 0; n < 80; n++) node = node.parentElement = {};
      node.__reactFiber$competitor = { memoizedProps: { scope: competitor } };
    } else {
      let fiber = f.element.__reactFiber$test;
      for (let n = 0; n < 80; n++) {
        const child = fiber;
        fiber = child.return = { child };
      }
      fiber.memoizedProps = { scope: competitor };
      const root = { tag: 3, stateNode: {}, child: fiber, return: null };
      root.stateNode.current = root;
      fiber.return = root;
    }
    assert.throws(() => read({ element: f.element, threadId }), /context_inspection_limit/);
  }
});

test('already inspected shared ancestor fiber is not mistaken for exhausted ancestry', async () => {
  const f = fixture(),
    read = await captureNativeContext(f.window, f.options);
  f.element.parentElement = { __reactFiber$parent: f.element.__reactFiber$test };
  assert.equal(read({ element: f.element, threadId }).canWrite, true);
});

function nativeFixture(hookCount = 2503) {
  const f = fixture();
  f.scope.value = { kind: 'local', clientThreadId: 'local:' + threadId, conversationId: threadId };
  const ComposerContent = function nativeComposerContent() {};
  f.runtime.c.gtou = { id: 'gtou', exports: { ComposerContent } };
  delete f.runtime.c.xCqv;
  const wrappers = Array.from({ length: 28 }, () => ({ ...f.scope }));
  const hooks = Array.from({ length: hookCount }, (_, index) => ({
    memoizedState: index < wrappers.length ? [wrappers[index], [f.scope.node]] : null,
    next: null
  }));
  for (let i = 0; i < hooks.length - 1; i++) hooks[i].next = hooks[i + 1];
  const fiber = {
    type: ComposerContent,
    memoizedState: hooks[0],
    return: { memoizedProps: { foreignScope: { ...f.scope, node: {} } } }
  };
  const doc = {},
    docView = { dom: f.element, node: doc };
  f.element.pmViewDesc = docView;
  const props = Object.fromEntries(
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
  Object.assign(props, {
    chromeExtensionPageSelection: null,
    pullRequestMergeConflict: null,
    priorConversation: null,
    appshotCaptureState: {
      pendingCaptures: [],
      appshotCaptureRequestIds: [],
      hasPendingCaptures: false,
      appshotCaptureKeysByImageName: {}
    }
  });
  const projection = {
    editor: { composerController: { view: { dom: f.element, docView, state: { doc } } } },
    attachments: { props },
    hasVisibleAttachments: false
  };
  let head = { memoizedProps: { viewProps: projection }, return: fiber };
  for (let i = 0; i < 59; i++) head = { return: head };
  for (let child = head; child.return; child = child.return) child.return.child = child;
  let highest = head;
  while (highest.return) highest = highest.return;
  const root = { tag: 3, stateNode: {}, child: highest, return: null };
  root.stateNode.current = root;
  highest.return = root;
  f.element.__reactFiber$test = head;
  return { ...f, wrappers, hooks, fiber, projection };
}

test('actual native branch accepts 2503 hooks and 28 wrappers for one exact node and chain', async () => {
  const f = nativeFixture(),
    read = await captureNativeContext(f.window, f.options);
  assert.equal(read({ element: f.element, threadId }).canWrite, true);
  f.values.set(f.pending, true);
  assert.equal(read({ element: f.element, threadId }).canWrite, false);
});

test('native branch rejects ambiguous scope wrappers and inconsistent live context', async () => {
  for (const kind of ['node', 'chain', 'thread', 'snapshot']) {
    const f = nativeFixture(),
      read = await captureNativeContext(f.window, f.options);
    if (kind === 'node') f.wrappers[27].node = {};
    if (kind === 'chain') f.wrappers[27].chain = {};
    if (kind === 'thread') f.wrappers[27].value = { kind: 'local', clientThreadId: 'other' };
    if (kind === 'snapshot')
      f.wrappers[27].get = (key) => {
        const value = f.scope.get(key);
        return value === f.context ? { ...value } : value;
      };
    assert.throws(() => read({ element: f.element, threadId }), /context_/);
  }
});

test('native branch preserves bounded hook inspection and rejects hook cycles', async () => {
  for (const kind of ['exhaustion', 'cycle']) {
    const f = nativeFixture(kind === 'exhaustion' ? 4097 : 2503);
    if (kind === 'cycle') f.hooks.at(-1).next = f.hooks[0];
    const read = await captureNativeContext(f.window, f.options);
    assert.throws(() => read({ element: f.element, threadId }), /context_inspection_limit/);
  }
});

test('cached native composer export cannot fall back to an unproved generic composer', async () => {
  const f = nativeFixture();
  f.fiber.type = function differentComposer() {};
  const read = await captureNativeContext(f.window, f.options);
  assert.throws(
    () => read({ element: f.element, threadId }),
    /context_native_composer_unavailable/
  );
});

test('native attachment projection corroborates context beyond scope arrays', async () => {
  for (const key of [
    'pullRequestChecks',
    'sharedThreadAttachments',
    'pendingFileAttachments',
    'pendingPastes',
    'shownImages'
  ]) {
    const f = nativeFixture(),
      read = await captureNativeContext(f.window, f.options);
    f.projection.attachments.props[key].push({});
    assert.equal(read({ element: f.element, threadId }).canWrite, false);
  }
});

test('native projection refuses unrecognized fields and mismatched native editor root', async () => {
  for (const kind of ['unknown', 'root', 'capture']) {
    const f = nativeFixture(),
      read = await captureNativeContext(f.window, f.options);
    if (kind === 'unknown') f.projection.attachments.props.newContext = [];
    if (kind === 'root') f.projection.editor.composerController.view.docView = {};
    if (kind === 'capture') f.projection.attachments.props.appshotCaptureState.newCaptures = [];
    assert.throws(() => read({ element: f.element, threadId }), /context_projection_/);
  }
});

test('native capture transitions invalidate plain caption acknowledgement', async () => {
  const f = nativeFixture(),
    read = await captureNativeContext(f.window, f.options);
  const before = read({ element: f.element, threadId });
  f.projection.attachments.props.appshotCaptureState.hasPendingCaptures = true;
  const after = read({ element: f.element, threadId });
  assert.equal(after.canWrite, false);
  assert.equal(after.pending, true);
  assert.notEqual(after.revision, before.revision);
});

test('own text publication and recreated empty context containers preserve context revision', async () => {
  const f = nativeFixture(),
    read = await captureNativeContext(f.window, f.options);
  const before = read({ element: f.element, threadId });
  const contextAtom = [...f.values].find(([, value]) => value === f.context)[0];
  const context = { ...f.context, prompt: 'new native text' };
  for (const key of Object.keys(context)) if (Array.isArray(context[key])) context[key] = [];
  f.values.set(contextAtom, context);
  const props = { ...f.projection.attachments.props };
  for (const key of Object.keys(props)) if (Array.isArray(props[key])) props[key] = [];
  props.appshotCaptureState = {
    ...props.appshotCaptureState,
    pendingCaptures: [],
    appshotCaptureRequestIds: [],
    appshotCaptureKeysByImageName: {}
  };
  let fiber = f.element.__reactFiber$test;
  while (!fiber.memoizedProps?.viewProps) fiber = fiber.return;
  fiber.memoizedProps.viewProps = { ...f.projection, attachments: { props } };
  const after = read({ element: f.element, threadId });
  assert.equal(after.canWrite, true);
  assert.equal(after.revision, before.revision);
  f.values.set(f.pending, true);
  const pending = read({ element: f.element, threadId });
  assert.notEqual(pending.revision, before.revision);
  f.values.set(f.pending, false);
  props.shownImages.push({});
  const rich = read({ element: f.element, threadId });
  assert.notEqual(rich.revision, before.revision);
  assert.equal(rich.canWrite, false);
});

function committedAlternate(f, projection, scopeValue) {
  const state = {};
  const staleRoot = { tag: 3, stateNode: state, return: null };
  const currentRoot = { tag: 3, stateNode: state, return: null, alternate: staleRoot };
  staleRoot.alternate = currentRoot;
  state.current = currentRoot;
  const staleNative = f.fiber;
  staleNative.return = staleRoot;
  const staleHost = {
    tag: 5,
    stateNode: f.element,
    memoizedProps: { viewProps: f.projection },
    return: staleNative
  };
  staleNative.child = staleHost;
  staleRoot.child = staleNative;
  const currentNative = { ...staleNative, return: currentRoot, alternate: staleNative };
  staleNative.alternate = currentNative;
  if (scopeValue)
    currentNative.memoizedState = {
      memoizedState: [{ ...f.scope, value: scopeValue }],
      next: null
    };
  const currentHost = {
    tag: 5,
    stateNode: f.element,
    memoizedProps: { viewProps: projection },
    return: currentNative,
    alternate: staleHost
  };
  staleHost.alternate = currentHost;
  currentNative.child = currentHost;
  currentRoot.child = currentNative;
  f.element.__reactFiber$test = staleHost;
  return { staleHost, currentHost, staleNative, currentNative, staleRoot, currentRoot };
}

test('current root membership selects committed attachment props over a stale DOM expando', async () => {
  const f = nativeFixture();
  const projection = {
    ...f.projection,
    attachments: { props: { ...f.projection.attachments.props, pendingFileAttachments: [{}] } },
    hasVisibleAttachments: true
  };
  committedAlternate(f, projection);
  const read = await captureNativeContext(f.window, f.options);
  const result = read({ element: f.element, threadId });
  assert.equal(result.canWrite, false);
  assert.equal(result.hasContext, true);
});

test('committed alternate chat identity cannot borrow an older matching scope', async () => {
  const f = nativeFixture();
  committedAlternate(f, f.projection, {
    kind: 'local',
    clientThreadId: 'local:87654321-1234-1234-1234-123456789abc',
    conversationId: '87654321-1234-1234-1234-123456789abc'
  });
  const read = await captureNativeContext(f.window, f.options);
  assert.throws(() => read({ element: f.element, threadId }), /context_chat_identity_mismatch/);
});

test('detached fibers and parents without actual child membership cannot authorize writes', async () => {
  for (const kind of ['detached', 'membership']) {
    const f = nativeFixture();
    if (kind === 'detached') f.fiber.return = null;
    else f.fiber.return.child = null;
    const read = await captureNativeContext(f.window, f.options);
    assert.throws(() => read({ element: f.element, threadId }), /context_fiber_uncommitted/);
  }
});

test('unknown native context fields and malformed visibility or booleans fail closed', async () => {
  for (const kind of ['unknown', 'getter', 'visible', 'auto']) {
    const f = nativeFixture();
    let reads = 0;
    if (kind === 'unknown') f.context.futureBufferedAttachments = [{}];
    if (kind === 'getter')
      Object.defineProperty(f.context, 'futureBufferedAttachments', {
        enumerable: true,
        get() {
          reads++;
          throw Error('Must not inspect unknown data');
        }
      });
    if (kind === 'visible') f.projection.hasVisibleAttachments = 'pending';
    if (kind === 'auto') f.context.isAutoContextOn = 'false';
    const read = await captureNativeContext(f.window, f.options);
    assert.throws(() => read({ element: f.element, threadId }), /context_/);
    assert.equal(reads, 0);
  }
});

function dynamicFixture() {
  const f = nativeFixture();
  const resourceRoot = url
    .slice(0, url.lastIndexOf('/assets/'))
    .replace('26.1201.41126', '27.0210.12345');
  const entry = resourceRoot + '/assets/main.changed123.js';
  const dom = entry.replace('file%2B', 'file+').replace('/c%3A/', '/C%3A/');
  const scripts = [{ src: resourceRoot + '/assets/polyfill.changed.js' }, { src: dom }];
  f.window.document.querySelectorAll = () => scripts;
  f.window.__codexPhoneControlValidateNativeResource_v1 = validateNativeResourceEntry;
  return { ...f, resourceRoot, entry, dom, scripts };
}

test('host-derived resource identity follows future module names and imports the exact loaded DOM URL', async () => {
  const f = dynamicFixture();
  const read = await captureNativeContext(f.window, {
    ...f.options,
    resourceRoot: f.resourceRoot,
    entry: f.entry
  });
  assert.deepEqual(f.imports, [f.dom]);
  assert.equal(read({ element: f.element, threadId }).canWrite, true);
});

test('host entry must be unique, last and unchanged under its trusted root before any import', async () => {
  for (const kind of [
    'foreign',
    'query',
    'escape',
    'duplicate',
    'not-last',
    'missing',
    'validator',
    'partial'
  ]) {
    const f = dynamicFixture();
    let config = { ...f.options, resourceRoot: f.resourceRoot, entry: f.entry };
    if (kind === 'foreign') f.scripts.unshift({ src: 'https://example.test/other.js' });
    if (kind === 'query') f.scripts[1].src += '?new=1';
    if (kind === 'escape') f.scripts[1].src = f.resourceRoot + '/../other/main.js';
    if (kind === 'duplicate') f.scripts.push({ src: f.dom });
    if (kind === 'not-last') f.scripts.push({ src: f.resourceRoot + '/assets/other.js' });
    if (kind === 'missing') f.scripts.pop();
    if (kind === 'validator') delete f.window.__codexPhoneControlValidateNativeResource_v1;
    if (kind === 'partial') delete config.entry;
    await assert.rejects(captureNativeContext(f.window, config), /context_entry_/);
    assert.equal(f.imports.length, 0);
  }
});

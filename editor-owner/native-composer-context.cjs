/* Read-only adapter for the verified 26.1201 native composer contracts. */
async function captureNativeContext(window, options = {}) {
  const fail = (code) => {
    throw Error(code);
  };
  const document = window.document;
  if (window.location.protocol !== 'vscode-webview:') fail('context_origin_unsupported');
  const scripts = [...document.querySelectorAll('script[type="module"][src]')];
  let entry;
  if (options.resourceRoot !== undefined || options.entry !== undefined) {
    const validate =
      options.validateResource || window.__codexPhoneControlValidateNativeResource_v1;
    if (
      typeof validate !== 'function' ||
      typeof options.resourceRoot !== 'string' ||
      typeof options.entry !== 'string'
    )
      fail('context_entry_contract_unavailable');
    let expected, candidates;
    try {
      expected = validate({ resourceRoot: options.resourceRoot, entry: options.entry }).identity;
      if (typeof expected !== 'string' || !expected) throw Error();
      if (!scripts.length || scripts.length > 32) throw Error();
      candidates = scripts.map((script) => ({
        script,
        identity: validate({ resourceRoot: options.resourceRoot, entry: script.src }).identity
      }));
    } catch {
      fail('context_entry_contract_unsupported');
    }
    const matches = candidates.filter((candidate) => candidate.identity === expected);
    if (matches.length !== 1 || candidates.at(-1) !== matches[0])
      fail('context_entry_missing_or_ambiguous');
    entry = matches[0].script.src;
  } else {
    // Legacy fixtures and older host bindings retain the inspected pinned
    // contract. Configured production hosts derive both fields themselves.
    const entries = scripts.filter((script) => {
      try {
        const url = new URL(script.src);
        const resource =
          url.protocol === 'https:' &&
          decodeURIComponent(url.hostname).toLowerCase() === 'file+.vscode-resource.vscode-cdn.net';
        return (
          resource &&
          !url.search &&
          !url.hash &&
          /\/openai\.chatgpt-26\.1201\.41126-win32-x64\/webview\/assets\/348410\.770663f5ac\.js$/.test(
            decodeURIComponent(url.pathname)
          )
        );
      } catch {
        return false;
      }
    });
    if (entries.length !== 1) fail('context_entry_missing_or_ambiguous');
    entry = entries[0].src;
  }
  // Import the exact DOM URL already requested by the native document. No
  // chunk, query-busted URL, factory or require(moduleId) is executed here.
  const namespace = await (options.importModule || ((url) => import(url)))(entry);
  const runtime = namespace?.__webpack_require__;
  if (typeof runtime !== 'function' || !runtime.c || typeof runtime.c !== 'object')
    fail('context_runtime_unavailable');
  function cached(id) {
    const descriptor = Object.getOwnPropertyDescriptor(runtime.c, id);
    const entry = descriptor && 'value' in descriptor && descriptor.value;
    if (!entry || entry.id !== id || entry.error || !entry.exports)
      fail('context_module_not_executed');
    return entry.exports;
  }
  const composer = cached('TSib'),
    scopes = cached('Sd8U'),
    operations = cached('uIyc');
  const nativeEntry = Object.getOwnPropertyDescriptor(runtime.c, 'gtou');
  const nativeComposer = nativeEntry ? cached('gtou').ComposerContent : undefined;
  if (nativeEntry && typeof nativeComposer !== 'function') fail('context_contract_unsupported');
  if (
    typeof composer.zq !== 'function' ||
    !composer.np ||
    !scopes.PR ||
    !operations.cf ||
    !operations.$X
  )
    fail('context_contract_unsupported');
  const identities = new WeakMap();
  const primitiveIdentities = new Map();
  let nextIdentity = 0;
  function identity(value) {
    const table =
      value !== null && (typeof value === 'object' || typeof value === 'function')
        ? identities
        : primitiveIdentities;
    if (!table.has(value)) table.set(value, ++nextIdentity);
    return table.get(value);
  }
  function members(values) {
    return [values.length, ...values.map(identity)];
  }
  const arrays = [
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
  function own(value, key) {
    if (!value || typeof value !== 'object') return undefined;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor && 'value' in descriptor ? descriptor.value : undefined;
  }
  function currentFiberResolver() {
    const cache = new WeakMap();
    const contains = (parent, child) => {
      const seen = new Set();
      let member = parent.child,
        count = 0;
      for (; member && count < 512; member = member.sibling, count++) {
        if (seen.has(member)) fail('context_inspection_limit');
        seen.add(member);
        if (member === child) return true;
      }
      if (member) fail('context_inspection_limit');
      return false;
    };
    const committed = (start) => {
      const pending = [start],
        seen = new Set();
      while (pending.length) {
        const fiber = pending.pop();
        if (!fiber || seen.has(fiber)) continue;
        if (seen.size >= 1024) fail('context_inspection_limit');
        seen.add(fiber);
        if (fiber.tag === 3) {
          if (fiber.stateNode?.current === fiber) return true;
          continue;
        }
        const parent = fiber.return;
        // React may share a child between alternates while its return pointer
        // names the work-in-progress parent. Follow only actual child links.
        for (const candidate of [parent, parent?.alternate])
          if (candidate && contains(candidate, fiber)) pending.push(candidate);
      }
      return false;
    };
    return (fiber) => {
      if (!fiber || typeof fiber !== 'object') fail('context_fiber_uncommitted');
      if (cache.has(fiber)) return cache.get(fiber);
      const alternate = fiber.alternate;
      if (alternate && alternate.alternate !== fiber) fail('context_fiber_ambiguous');
      const a = committed(fiber),
        b = alternate ? committed(alternate) : false;
      if (a === b) fail('context_fiber_uncommitted');
      const current = a ? fiber : alternate;
      cache.set(fiber, current);
      if (alternate) cache.set(alternate, current);
      return current;
    };
  }
  function validateProjection(projections, element) {
    if (projections.size !== 1) fail('context_projection_ambiguous');
    const projection = [...projections][0],
      view = projection.editor?.composerController?.view;
    if (
      !view ||
      typeof projection.hasVisibleAttachments !== 'boolean' ||
      view.dom !== element ||
      view.docView !== element.pmViewDesc ||
      view.docView?.dom !== element ||
      (view.docView?.node !== view.state?.doc &&
        (typeof view.docView?.node?.eq !== 'function' || !view.docView.node.eq(view.state?.doc)))
    )
      fail('context_projection_editor_mismatch');
    const props = projection.attachments?.props;
    const lists = [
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
    const nullable = [
      'chromeExtensionPageSelection',
      'pullRequestMergeConflict',
      'priorConversation'
    ];
    const actions = [
      'handleRemoveImage',
      'handleRemoveAppshotContext',
      'handleRemoveFileAttachment',
      'handleRemovePastedTextAttachment',
      'handleRemovePendingFileAttachment',
      'handleRemovePendingPastedTextAttachment',
      'handleShowPastedTextInTextField',
      'handleRemoveFile',
      'handleOpenFile',
      'setComments',
      'editResponseTextAnnotation',
      'setPriorConversation'
    ];
    const metadata = [
      'conversationId',
      'directBrowserConversationId',
      'directBrowserTabId',
      'audioSizeErrors',
      'appshotCaptureState',
      'imagePreviewState',
      'filePreviewSettings',
      'sketchComposer',
      'openFileCwd',
      'currentLocalExecutionHostId',
      'fileAttachmentExecutionHostId'
    ];
    const allowed = new Set([...lists, ...nullable, ...actions, ...metadata]);
    if (
      !props ||
      Object.keys(props).some((key) => !allowed.has(key)) ||
      lists.some((key) => !Array.isArray(props[key])) ||
      nullable.some((key) => !Object.hasOwn(props, key)) ||
      actions.some((key) => props[key] != null && typeof props[key] !== 'function')
    )
      fail('context_projection_unsupported');
    const capture = props.appshotCaptureState;
    const captureCallbacks = [
      'clearPendingCaptures',
      'getAnimationDestinationFrame',
      'handleCaptureAttached',
      'handleCaptureAnimationDuration',
      'handleCaptureFinalSnapshot',
      'handleCaptureSettled',
      'handleCaptureStarted'
    ];
    const captureKeys = new Set([
      ...captureCallbacks,
      'appshotCaptureKeysByImageName',
      'appshotCaptureRequestIds',
      'attachmentsContainerRef',
      'attachmentsRowRef',
      'hasPendingCaptures',
      'pendingCaptures'
    ]);
    if (
      !capture ||
      Object.keys(capture).some((key) => !captureKeys.has(key)) ||
      !Array.isArray(capture.pendingCaptures) ||
      !Array.isArray(capture.appshotCaptureRequestIds) ||
      typeof capture.hasPendingCaptures !== 'boolean' ||
      !capture.appshotCaptureKeysByImageName ||
      typeof capture.appshotCaptureKeysByImageName !== 'object'
    )
      fail('context_projection_unsupported');
    for (const [value, keys] of [
      [props.imagePreviewState, ['getImagePreview', 'onOpenImageEditor', 'onOpenImagePreview']],
      [
        props.filePreviewSettings,
        ['isUploadedFileViewerEnabled', 'isUploadedFileThumbnailPreviewsEnabled']
      ]
    ]) {
      if (
        value != null &&
        (typeof value !== 'object' || Object.keys(value).some((key) => !keys.includes(key)))
      )
        fail('context_projection_unsupported');
    }
    const sketch = props.sketchComposer?.current;
    if (
      sketch != null &&
      (Object.keys(sketch).some(
        (key) => !['openAttachment', 'retainAttachmentForUndo'].includes(key)
      ) ||
        typeof sketch.openAttachment !== 'function' ||
        typeof sketch.retainAttachmentForUndo !== 'function')
    )
      fail('context_projection_unsupported');
    const pending =
      capture.hasPendingCaptures ||
      capture.pendingCaptures.length > 0 ||
      capture.appshotCaptureRequestIds.length > 0 ||
      Object.keys(capture.appshotCaptureKeysByImageName).length > 0;
    const rich =
      lists.some((key) => props[key].length > 0) ||
      nullable.some((key) => props[key] != null) ||
      props.audioSizeErrors != null ||
      projection.hasVisibleAttachments === true;
    return {
      rich,
      pending,
      revision: [
        ...lists.map((key) => members(props[key])),
        ...nullable.map((key) => identity(props[key])),
        members(capture.pendingCaptures),
        members(capture.appshotCaptureRequestIds),
        Object.values(capture.appshotCaptureKeysByImageName).map(identity),
        identity(props.audioSizeErrors),
        pending,
        rich
      ]
    };
  }
  function discoverNative(element) {
    const currentFiber = currentFiberResolver();
    const fibers = new Set(),
      projections = new Set();
    let node = element,
      nodes = 0;
    for (; node && nodes < 80; node = node.parentElement, nodes++) {
      const keys = Object.keys(node).filter((key) => key.startsWith('__reactFiber$'));
      if (keys.length > 1) fail('context_fiber_ambiguous');
      let fiber = keys.length && currentFiber(node[keys[0]]),
        n = 0;
      for (; fiber && n < 80; fiber = fiber.return ? currentFiber(fiber.return) : null, n++) {
        if (fibers.has(fiber)) break;
        fibers.add(fiber);
        const projection = own(fiber.memoizedProps, 'viewProps');
        if (projection?.attachments?.props && projection?.editor?.composerController)
          projections.add(projection);
        if (fiber.type !== nativeComposer) continue;
        const projected = validateProjection(projections, element);
        const wrappers = new Set(),
          seen = new Set();
        let inspected = 0;
        function inspect(value, depth = 0) {
          if (!value || typeof value !== 'object' || seen.has(value)) return;
          if (++inspected > 12000) fail('context_inspection_limit');
          seen.add(value);
          if (
            own(value, 'scope') === scopes.PR &&
            typeof own(value, 'get') === 'function' &&
            own(value, 'node') &&
            own(value, 'chain') &&
            own(value, 'value')
          )
            wrappers.add(value);
          if (depth >= 3) return;
          if (Array.isArray(value)) {
            if (value.length > 400) fail('context_inspection_limit');
            for (let i = 0; i < value.length; i++) inspect(own(value, String(i)), depth + 1);
          } else
            for (const key of ['current', 'value', 'data', 'memoizedState'])
              inspect(own(value, key), depth + 1);
        }
        // Current native Codex ComposerContent has 2,503 hooks. Its repeated
        // gh(PR) wrappers share one native node/chain; no generic ChatGPT upload
        // manager is used. Native file/image work registers uIyc pending state.
        const hooks = new Set();
        let hook = fiber.memoizedState,
          count = 0;
        for (; hook && count < 4096; hook = hook.next, count++) {
          if (hooks.has(hook)) fail('context_inspection_limit');
          hooks.add(hook);
          inspect(hook.memoizedState);
        }
        if (hook) fail('context_inspection_limit');
        const values = [...wrappers],
          scope = values[0];
        if (
          !scope ||
          values.some((value) => value.node !== scope.node || value.chain !== scope.chain)
        )
          fail('context_scope_or_uploads_ambiguous');
        return { scope, wrappers: values, projected, native: true };
      }
      if (fiber && !fibers.has(fiber)) fail('context_inspection_limit');
    }
    if (node) fail('context_inspection_limit');
    fail('context_native_composer_unavailable');
  }
  function discover(element) {
    const currentFiber = currentFiberResolver();
    const uploadFactory = cached('xCqv').Z9;
    if (!uploadFactory) fail('context_contract_unsupported');
    const scopeCandidates = new Set(),
      managerCandidates = new Set(),
      records = [];
    let record;
    let inspected = 0;
    function inspect(value, depth = 0) {
      if (!value || typeof value !== 'object' || record.seen.has(value)) return;
      if (++inspected > 12000) fail('context_inspection_limit');
      record.seen.add(value);
      if (
        own(value, 'scope') === scopes.PR &&
        typeof own(value, 'get') === 'function' &&
        own(value, 'node') &&
        own(value, 'chain') &&
        own(value, 'value')
      ) {
        scopeCandidates.add(value);
        record.scopes.add(value);
      }
      if (
        own(value, 'state$') &&
        ['clear', 'register', 'add', 'remove', 'connectHomeDraft'].every(
          (key) => typeof own(value, key) === 'function'
        )
      ) {
        managerCandidates.add(value);
        record.managers.add(value);
      }
      if (depth >= 3) return;
      if (Array.isArray(value)) {
        if (value.length > 400) fail('context_inspection_limit');
        for (let i = 0; i < value.length; i++) inspect(own(value, String(i)), depth + 1);
      } else {
        for (const key of ['current', 'value', 'data', 'memoizedState'])
          inspect(own(value, key), depth + 1);
      }
    }
    const fibers = new Set();
    let node = element,
      nodes = 0;
    for (; node && nodes < 80; node = node.parentElement, nodes++) {
      const keys = Object.keys(node).filter((key) => key.startsWith('__reactFiber$'));
      if (keys.length > 1) fail('context_fiber_ambiguous');
      let fiber = keys.length && currentFiber(node[keys[0]]),
        n = 0;
      for (; fiber && n < 80; fiber = fiber.return ? currentFiber(fiber.return) : null, n++) {
        if (fibers.has(fiber)) break;
        fibers.add(fiber);
        record = { seen: new Set(), scopes: new Set(), managers: new Set(), dependencies: [] };
        records.push(record);
        const props = fiber.memoizedProps;
        inspect(props);
        if (props && typeof props === 'object') {
          const names = Object.keys(props);
          if (names.length > 100) fail('context_inspection_limit');
          for (const name of names) inspect(own(props, name));
        }
        let hook = fiber.memoizedState,
          count = 0;
        for (; hook && count < 100; hook = hook.next, count++) {
          const memo = hook.memoizedState;
          if (
            Array.isArray(memo) &&
            memo.length === 2 &&
            typeof memo[0] === 'function' &&
            Array.isArray(memo[1]) &&
            memo[1].length === 3
          ) {
            // uO's memo is followed by useCallback, useLayoutEffect, then
            // useSyncExternalStore, whose native snapshot is {disposal,value}.
            // Never invoke the memoized getter: it may recreate disposed state.
            for (let next = hook.next, n = 0; next && n < 3; next = next.next, n++) {
              const snapshot = next.memoizedState;
              if (
                snapshot &&
                typeof snapshot === 'object' &&
                !Array.isArray(snapshot) &&
                Object.hasOwn(snapshot, 'disposal') &&
                own(snapshot, 'value')
              )
                record.dependencies.push({ deps: memo[1], manager: own(snapshot, 'value') });
            }
          }
          inspect(memo);
        }
        if (hook) fail('context_inspection_limit');
      }
      if (fiber && !fibers.has(fiber)) fail('context_inspection_limit');
    }
    if (node) fail('context_inspection_limit');
    if (scopeCandidates.size !== 1 || managerCandidates.size !== 1)
      fail('context_scope_or_uploads_ambiguous');
    const scope = [...scopeCandidates][0],
      manager = [...managerCandidates][0];
    // Native Q840.uO retains [chain, factory, key] beside the resolved manager.
    // Require that provenance in the same composer fiber; a merely similar
    // manager from a surrounding composer cannot establish empty uploads.
    if (
      !records.some(
        (entry) =>
          entry.scopes.has(scope) &&
          entry.managers.has(manager) &&
          entry.dependencies.some(
            ({ deps, manager: bound }) =>
              deps[0] === scope.chain && deps[1] === uploadFactory && bound === manager
          )
      )
    )
      fail('context_upload_scope_unproven');
    return { scope, manager };
  }
  return function readNativeContext({ element, threadId }) {
    if (!element || !/^[a-f0-9-]{36}$/i.test(threadId || ''))
      fail('context_chat_identity_unavailable');
    const {
      scope,
      manager,
      projected,
      wrappers = [scope]
    } = nativeComposer ? discoverNative(element) : discover(element);
    if (
      wrappers.some(
        (value) =>
          value.value.kind !== 'local' ||
          (nativeComposer
            ? value.value.clientThreadId !== 'local:' + threadId ||
              value.value.conversationId !== threadId
            : value.value.clientThreadId !== threadId)
      )
    )
      fail('context_chat_identity_mismatch');
    const context = scope.get(composer.np);
    const contextKeys = new Set([
      ...arrays,
      'prompt',
      'pendingThreadGoalObjective',
      'composerMode',
      'isAutoContextOn',
      'pullRequestMergeConflict',
      'asyncThreadStartingState',
      'defaultBranchSnapshot'
    ]);
    if (
      !context ||
      typeof context !== 'object' ||
      Array.isArray(context) ||
      Reflect.ownKeys(context).some(
        (key) =>
          typeof key !== 'string' ||
          !contextKeys.has(key) ||
          !Object.hasOwn(Object.getOwnPropertyDescriptor(context, key), 'value')
      ) ||
      arrays.some((name) => !Array.isArray(context[name])) ||
      (Object.hasOwn(context, 'prompt') && typeof context.prompt !== 'string') ||
      (Object.hasOwn(context, 'isAutoContextOn') && typeof context.isAutoContextOn !== 'boolean') ||
      (Object.hasOwn(context, 'composerMode') && typeof context.composerMode !== 'string')
    )
      fail('context_snapshot_unsupported');
    const uploads = manager ? scope.get(manager.state$) : null;
    const pending = scope.get(operations.cf),
      queuedSubmit = scope.get(operations.$X);
    const hasContext = composer.zq(scope, { ignoreModelContext: false });
    if (
      (manager &&
        (!uploads || typeof uploads.disabled !== 'boolean' || !Array.isArray(uploads.files))) ||
      typeof pending !== 'boolean' ||
      typeof queuedSubmit !== 'boolean' ||
      typeof hasContext !== 'boolean'
    )
      fail('context_snapshot_unsupported');
    if (
      wrappers.some(
        (value) =>
          value.get(composer.np) !== context ||
          value.get(operations.cf) !== pending ||
          value.get(operations.$X) !== queuedSubmit ||
          composer.zq(value, { ignoreModelContext: false }) !== hasContext
      )
    )
      fail('context_snapshot_ambiguous');
    const uploadCount = uploads ? uploads.files.length : 0;
    const rich =
      hasContext ||
      projected?.rich ||
      arrays.some((name) => context[name].length > 0) ||
      context.pullRequestMergeConflict != null ||
      context.pendingThreadGoalObjective != null;
    return {
      threadId,
      hasContext: rich,
      pending: pending || queuedSubmit || uploadCount > 0 || projected?.pending === true,
      canWrite: !rich && !pending && !queuedSubmit && uploadCount === 0 && !projected?.pending,
      revision: JSON.stringify([
        projected?.revision,
        identity(scope.node),
        identity(scope.chain),
        ...arrays.map((name) => members(context[name])),
        identity(context.pullRequestMergeConflict),
        identity(context.pendingThreadGoalObjective),
        uploads ? members(uploads.files) : null,
        hasContext,
        pending,
        queuedSubmit
      ])
    };
  };
}

if (typeof module !== 'undefined' && module.exports) module.exports = { captureNativeContext };
else
  Object.defineProperty(window, '__codexPhoneControlCaptureNativeContext_v1', {
    value: captureNativeContext,
    configurable: true
  });

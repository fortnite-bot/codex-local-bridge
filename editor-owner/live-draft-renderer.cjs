/* Loaded before the native app in an instrumented webview, never by eval. */
function installLiveDraftRenderer(window, config) {
  const document = window.document;
  const epoch = config.epoch;
  const originalAcquire = window.acquireVsCodeApi;
  let api = config.api,
    revision = 0,
    lastDocument,
    lastThread,
    composing = false,
    contextReader = config.contextReader,
    contextPromise,
    lastContext,
    disposed = false;
  const pending = new Map();
  let waiting = 0;
  function acquire(...args) {
    api = originalAcquire.apply(window, args);
    window.acquireVsCodeApi = originalAcquire;
    return api;
  }
  if (!api) window.acquireVsCodeApi = acquire;
  function ensureContext() {
    if (contextReader) return Promise.resolve();
    if (!contextPromise)
      contextPromise = Promise.resolve().then(async () => {
        const capture =
          config.captureNativeContext || window.__codexPhoneControlCaptureNativeContext_v1;
        if (typeof capture !== 'function') throw Error('composer_context_unavailable');
        const reader = await capture(window, {
          resourceRoot: config.resourceRoot,
          entry: config.entry,
          ...(config.validateNativeResource
            ? { validateResource: config.validateNativeResource }
            : {})
        });
        if (typeof reader !== 'function') throw Error('composer_context_unavailable');
        if (!disposed) contextReader = reader;
      });
    return contextPromise;
  }
  function resolve() {
    const editors = [...document.querySelectorAll('.ProseMirror[contenteditable="true"]')];
    if (editors.length !== 1) throw Error('composer_missing_or_ambiguous');
    const element = editors[0],
      candidates = new Set();
    const inspect = (value, depth = 0) => {
      if (!value || typeof value !== 'object') return;
      if (
        value.dom === element &&
        value.docView === element.pmViewDesc &&
        typeof value.dispatch === 'function' &&
        value.state?.doc
      )
        candidates.add(value);
      if (depth >= 2) return;
      for (const key of [
        'current',
        'view',
        'editorView',
        'value',
        'editor',
        'composerController'
      ]) {
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        if (descriptor && 'value' in descriptor) inspect(descriptor.value, depth + 1);
      }
    };
    inspect(element.pmViewDesc?.view);
    searchView: for (let node = element; node; node = node.parentElement) {
      const key = Object.keys(node).find((name) => name.startsWith('__reactFiber$'));
      for (
        let fiber = key && node[key], depth = 0;
        fiber && depth < 80;
        fiber = fiber.return, depth++
      ) {
        if (depth === 79 && fiber.return) throw Error('composer_inspection_limit');
        inspect(fiber.memoizedProps);
        if (fiber.memoizedProps && typeof fiber.memoizedProps === 'object')
          for (const value of Object.values(fiber.memoizedProps).slice(0, 60)) inspect(value);
        if (candidates.size) break searchView;
        for (let hook = fiber.memoizedState, n = 0; hook && n < 60; hook = hook.next, n++) {
          if (n === 59 && hook.next) throw Error('composer_inspection_limit');
          inspect(hook.memoizedState);
        }
        for (
          let context = fiber.dependencies?.firstContext, n = 0;
          context && n < 40;
          context = context.next, n++
        ) {
          if (n === 39 && context.next) throw Error('composer_inspection_limit');
          inspect(context.memoizedValue);
        }
      }
    }
    if (candidates.size !== 1) throw Error('composer_view_missing_or_ambiguous');
    const [view] = candidates;
    if (view.dom !== element || view.docView !== element.pmViewDesc)
      throw Error('composer_dom_mismatch');
    if (view.isDestroyed) throw Error('composer_destroyed');
    if (!view.editable) throw Error('composer_not_editable');
    if (typeof view.dispatch !== 'function') throw Error('composer_dispatch_missing');
    if (typeof view.state?.doc?.toJSON !== 'function') throw Error('composer_document_missing');
    if (composing || view.composing) throw Error('composer_composition_active');
    // Include pending native DOM edits before comparing state. Never set DOM
    // text directly: dispatch must go through the native editor transaction.
    if (typeof view.domObserver?.flush !== 'function') throw Error('composer_flush_unavailable');
    view.domObserver.flush();
    const ids = new Set();
    for (let node = element; node; node = node.parentElement) {
      for (const name of ['data-thread-id', 'data-conversation-id']) {
        const id = node.getAttribute(name);
        if (typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id)) ids.add(id);
      }
      const key = Object.keys(node).find((name) => name.startsWith('__reactFiber$'));
      let fiber = key && node[key];
      for (let depth = 0; fiber && depth < 512; depth++, fiber = fiber.return) {
        if (depth === 511 && fiber.return) throw Error('composer_inspection_limit');
        const props = fiber.memoizedProps;
        for (const name of ['threadId', 'conversationId']) {
          const id = props?.[name];
          if (typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id)) ids.add(id);
        }
      }
    }
    if (ids.size !== 1) throw Error('composer_chat_identity_unavailable');
    const [threadId] = ids;
    if (typeof contextReader !== 'function') throw Error('composer_context_unavailable');
    const context = contextReader({ element, threadId });
    if (
      context?.threadId !== threadId ||
      typeof context.revision !== 'string' ||
      typeof context.hasContext !== 'boolean' ||
      typeof context.pending !== 'boolean' ||
      typeof context.canWrite !== 'boolean'
    )
      throw Error('composer_context_unsupported');
    if (
      lastDocument !== view.state.doc ||
      lastThread !== threadId ||
      lastContext !== context.revision
    ) {
      lastContext = context.revision;
      revision++;
      lastDocument = view.state.doc;
      lastThread = threadId;
    }
    return { view, threadId, context, revision: epoch + ':' + revision };
  }
  function plainDocument(doc) {
    const plain = doc.toJSON();
    return !(
      plain.type !== 'doc' ||
      Object.keys(plain).some((key) => !['type', 'attrs', 'content'].includes(key)) ||
      Object.values(plain.attrs || {}).some((value) => value != null) ||
      !Array.isArray(plain.content) ||
      plain.content.some(
        (node) =>
          node.type !== 'paragraph' ||
          Object.keys(node).some((key) => !['type', 'attrs', 'content'].includes(key)) ||
          Object.entries(node.attrs || {}).some(
            ([key, value]) =>
              value != null && (key !== 'paragraphGap' || typeof value !== 'boolean')
          ) ||
          (node.content || []).some(
            (child) =>
              child.type !== 'text' ||
              Object.keys(child).some((key) => !['type', 'text'].includes(key))
          )
      )
    );
  }
  function snapshot() {
    if (document.querySelectorAll('.ProseMirror[contenteditable="true"]').length === 0)
      return { inactive: true };
    const value = resolve(),
      doc = value.view.state.doc;
    return {
      threadId: value.threadId,
      revision: value.revision,
      text: doc.textBetween(0, doc.content.size, '\n'),
      document: doc.toJSON(),
      hasRichContext: !plainDocument(doc) || value.context.hasContext || value.context.pending,
      canWriteText: plainDocument(doc) && value.context.canWrite
    };
  }
  function compareAndSet(request) {
    if (
      typeof request.text !== 'string' ||
      request.text.length > 50000 ||
      typeof request.threadId !== 'string' ||
      typeof request.expectedRevision !== 'string'
    )
      throw Error('composer_request_invalid');
    const before = resolve();
    if (before.threadId !== request.threadId || before.revision !== request.expectedRevision)
      return { applied: false, conflict: true, snapshot: snapshot() };
    const doc = before.view.state.doc;
    // Until a complete native attachment snapshot is acknowledged, only
    // plain paragraphs may be replaced. Rich/context-bearing input is kept.
    if (!plainDocument(doc) || !before.context.canWrite)
      throw Error('composer_context_unsupported');
    const state = before.view.state;
    const paragraphs = request.text
      .split('\n')
      .map((line, index) =>
        state.schema.nodes.paragraph.create(
          doc.child(Math.min(index, doc.childCount - 1)).attrs,
          line ? state.schema.text(line) : undefined
        )
      );
    const replacement = state.schema.nodes.doc.create(doc.attrs, paragraphs);
    before.view.dispatch(state.tr.replaceWith(0, doc.content.size, replacement.content));
    const after = snapshot();
    if (after.threadId !== request.threadId || after.text !== request.text)
      throw Error('composer_write_uncertain');
    return { applied: true, conflict: false, snapshot: after };
  }
  const onCompositionStart = () => {
    composing = true;
    revision++;
  };
  const onCompositionEnd = () => {
    composing = false;
    revision++;
  };
  document.addEventListener('compositionstart', onCompositionStart, true);
  document.addEventListener('compositionend', onCompositionEnd, true);
  function receive(event) {
    const value = event.data;
    if (
      !value ||
      value.type !== 'codex-phone-control-draft' ||
      value.token !== config.token ||
      value.epoch !== epoch
    )
      return;
    event.stopImmediatePropagation();
    if (
      !api ||
      !Number.isSafeInteger(value.id) ||
      value.id < 1 ||
      !['snapshot', 'compareAndSet'].includes(value.operation)
    )
      return;
    if (
      !contextReader &&
      document.querySelectorAll('.ProseMirror[contenteditable="true"]').length
    ) {
      if (waiting >= 128) return;
      waiting++;
      ensureContext()
        .then(
          () => finish(value),
          (error) => finish(value, error)
        )
        .catch(() => {
          // A lost native reply leaves the host timeout uncertain, never replays.
        })
        .finally(() => waiting--);
    } else finish(value);
  }
  function finish(value, contextError) {
    if (disposed) return;
    // Replayed write IDs return the original result, never reapply a change.
    if (!pending.has(value.id)) {
      if (pending.size >= 128) pending.delete(pending.keys().next().value);
      try {
        if (contextError) throw contextError;
        pending.set(value.id, {
          result: value.operation === 'snapshot' ? snapshot() : compareAndSet(value.request || {})
        });
      } catch (error) {
        pending.set(value.id, {
          error: /^[a-z_]+$/.test(error.message) ? error.message : 'composer_write_uncertain'
        });
      }
    }
    api.postMessage({
      type: 'codex-phone-control-draft-reply',
      token: config.token,
      epoch,
      id: value.id,
      ...pending.get(value.id)
    });
  }
  window.addEventListener('message', receive, true);
  return {
    snapshot,
    compareAndSet,
    dispose() {
      disposed = true;
      window.removeEventListener('message', receive, true);
      document.removeEventListener('compositionstart', onCompositionStart, true);
      document.removeEventListener('compositionend', onCompositionEnd, true);
      if (window.acquireVsCodeApi === acquire) window.acquireVsCodeApi = originalAcquire;
      pending.clear();
    }
  };
}
if (typeof module !== 'undefined') module.exports = { installLiveDraftRenderer };
else {
  const script = document.currentScript;
  installLiveDraftRenderer(window, {
    token: script.dataset.token,
    epoch: script.dataset.epoch,
    resourceRoot: script.dataset.resourceRoot,
    entry: script.dataset.entry
  });
}

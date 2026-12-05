const crypto = require('node:crypto');
const { selectNativeResourceEntry } = require('./native-resource-entry.cjs');

const unavailable = () =>
  Object.assign(Error('The live composer adapter is unavailable.'), {
    code: 'native_draft_unavailable'
  });
// Recognize only the complete most recent document generated for this view.
// Never remove markup from an arbitrary input: deletion can reconstruct tags.
function nativeDocument(record, html) {
  if (typeof html !== 'string') throw unavailable();
  if (html === record.generatedHTML) return record.nativeHTML;
  if (/data-codex-phone-control-(?:draft|context|resource)\b/i.test(html)) throw unavailable();
  return html;
}
const attr = (value) =>
  String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');

// Hooks only future native webview initialization. Existing views are never
// reloaded to obtain access to a draft that may still exist only in memory.
class LiveDraftWebviews {
  constructor({
    provider,
    rendererUri,
    contextUri,
    resourceUri,
    nativeResourceRoot,
    rendererRoot,
    timeoutMs = 10000
  }) {
    Object.assign(this, {
      provider,
      rendererUri,
      contextUri,
      resourceUri,
      nativeResourceRoot,
      rendererRoot,
      timeoutMs
    });
    this.views = new Map();
    this.sequence = 0;
  }
  install() {
    if (this.original) return;
    const original = this.provider.initializeWebview;
    if (typeof original !== 'function') throw unavailable();
    this.original = original;
    const owner = this;
    this.wrapper = async function (webview, ...args) {
      try {
        owner.instrument(webview);
        const record = owner.views.get(webview);
        if (record && !record.lifecycle && typeof args[1] === 'function')
          record.lifecycle = args[1](() => owner.remove(webview));
      } catch {
        owner.lastError = 'webview_instrumentation_unavailable';
      }
      return original.call(this, webview, ...args);
    };
    this.provider.initializeWebview = this.wrapper;
    if (this.provider.initializeWebview !== this.wrapper) throw unavailable();
  }
  resourceInfo(webview, html) {
    if (this.nativeResourceRoot === undefined && this.resourceUri === undefined) return null;
    if (typeof this.nativeResourceRoot !== 'function' || typeof this.resourceUri !== 'function')
      throw unavailable();
    const selected = selectNativeResourceEntry({
      html,
      resourceRoot: this.nativeResourceRoot(webview)
    });
    return { resourceRoot: selected.resourceRoot, entry: selected.entry };
  }
  instrument(webview) {
    if (this.views.has(webview)) return;
    let prototype = webview,
      descriptor;
    while (prototype && !descriptor) {
      descriptor = Object.getOwnPropertyDescriptor(prototype, 'html');
      prototype = Object.getPrototypeOf(prototype);
    }
    if (
      !descriptor?.get ||
      !descriptor?.set ||
      Object.getOwnPropertyDescriptor(webview, 'html')?.configurable === false
    )
      throw unavailable();
    const record = {
      token: crypto.randomBytes(32).toString('hex'),
      epoch: crypto.randomUUID(),
      pending: new Map(),
      descriptor,
      own: Object.getOwnPropertyDescriptor(webview, 'html')
    };
    record.listener = webview.onDidReceiveMessage((message) => {
      if (
        message?.type === 'codex-phone-control-draft-ready' &&
        message.token === record.token &&
        message.epoch === record.epoch &&
        record.bootstrap
      ) {
        record.ready = true;
        record.bootstrap?.resolve();
        return;
      }
      if (
        message?.type !== 'codex-phone-control-draft-reply' ||
        message.token !== record.token ||
        message.epoch !== record.epoch
      )
        return;
      const request = record.pending.get(message.id);
      if (!request) return;
      record.pending.delete(message.id);
      clearTimeout(request.timer);
      if (message.error)
        request.reject(
          Object.assign(Error('Native composer: ' + String(message.error).slice(0, 100)), {
            code: message.error
          })
        );
      else request.resolve(message.result);
    });
    this.views.set(webview, record);
    const owner = this;
    Object.defineProperty(webview, 'html', {
      configurable: true,
      enumerable: descriptor.enumerable,
      get() {
        return descriptor.get.call(webview);
      },
      set(html) {
        // A renderer reload invalidates all older revisions and operations.
        for (const request of record.pending.values()) {
          clearTimeout(request.timer);
          request.reject(unavailable());
        }
        record.pending.clear();
        record.ready = false;
        record.bootstrap?.reject(unavailable());
        record.epoch = crypto.randomUUID();
        record.resource = null;
        record.unavailable = false;
        let clean = html,
          transformed = html;
        try {
          clean = nativeDocument(record, html);
          if (
            typeof clean !== 'string' ||
            !/<head(?:\s[^>]*)?>/i.test(clean) ||
            !/<\/head>/i.test(clean)
          )
            throw unavailable();
          const resource = owner.resourceInfo(webview, clean);
          if (resource && typeof owner.contextUri !== 'function') throw unavailable();
          const uri = (callback) => {
            if (typeof callback !== 'function') throw unavailable();
            const value = callback(webview);
            if (typeof value !== 'string' || !value || value.length > 16384) throw unavailable();
            return attr(value);
          };
          const helperScript = resource
            ? '<script data-codex-phone-control-resource="1" src="' +
              uri(owner.resourceUri) +
              '"></script>'
            : '';
          const contextScript = owner.contextUri
            ? '<script data-codex-phone-control-context="1" src="' +
              uri(owner.contextUri) +
              '"></script>'
            : '';
          const script =
            helperScript +
            contextScript +
            '<script data-codex-phone-control-draft="1" src="' +
            uri(owner.rendererUri) +
            '" data-token="' +
            record.token +
            '" data-epoch="' +
            record.epoch +
            (resource
              ? '" data-resource-root="' +
                attr(resource.resourceRoot) +
                '" data-entry="' +
                attr(resource.entry)
              : '') +
            '"></script>';
          const firstScript = clean.search(/<script\b/i);
          const index = firstScript >= 0 ? firstScript : clean.search(/<\/head>/i);
          transformed = clean.slice(0, index) + script + clean.slice(index);
          const options = webview.options;
          const roots = options.localResourceRoots || [];
          webview.options = {
            ...options,
            localResourceRoots: roots.some((root) => String(root) === String(owner.rendererRoot))
              ? roots
              : [...roots, owner.rendererRoot]
          };
          record.resource = resource;
        } catch {
          // Adapter parsing, URI resolution, and resource registration must
          // never stop the official UI from receiving its original document.
          record.unavailable = true;
          owner.lastError = 'webview_resource_unavailable';
          transformed = clean;
        }
        // Preserve the native CSP. A blocked adapter is unavailable, rather
        // than broadening script-src or replacing native code.
        const result = descriptor.set.call(webview, transformed);
        record.nativeHTML = record.unavailable ? undefined : clean;
        record.generatedHTML = record.unavailable ? undefined : transformed;
        return result;
      }
    });
    record.installed = Object.getOwnPropertyDescriptor(webview, 'html');
  }
  async bootstrapExisting(webview) {
    this.instrument(webview);
    const record = this.views.get(webview);
    if (record.ready) return;
    if (record.bootstrap) return record.bootstrap.promise;
    try {
      record.resource = this.resourceInfo(
        webview,
        nativeDocument(record, record.descriptor.get.call(webview))
      );
      record.unavailable = false;
    } catch {
      record.unavailable = true;
      this.lastError = 'webview_resource_unavailable';
      throw unavailable();
    }
    let resolve, reject;
    const promise = new Promise((yes, no) => {
      resolve = yes;
      reject = no;
    });
    const timer = setTimeout(() => reject(unavailable()), this.timeoutMs);
    timer.unref?.();
    const bootstrap = { promise, resolve, reject };
    record.bootstrap = bootstrap;
    // Observe the handshake immediately: postMessage may itself never settle.
    // Its outcome cannot extend the bounded wait or leave a rejected promise
    // unobserved while the native message transport is unavailable.
    Promise.resolve()
      .then(() => {
        if (record.bootstrap !== bootstrap || this.views.get(webview) !== record)
          throw unavailable();
        return webview.postMessage({
          type: 'codex-phone-control-draft-bootstrap',
          token: record.token,
          epoch: record.epoch,
          ...(record.resource || {})
        });
      })
      .then(
        (sent) => {
          if (!sent) reject(unavailable());
        },
        () => reject(unavailable())
      );
    try {
      await promise;
    } finally {
      clearTimeout(timer);
      if (record.bootstrap === bootstrap) record.bootstrap = null;
    }
  }
  async request(webview, operation, body = {}) {
    const record = this.views.get(webview);
    if (!record || record.unavailable || !['snapshot', 'compareAndSet'].includes(operation))
      throw unavailable();
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        record.pending.delete(id);
        reject(unavailable());
      }, this.timeoutMs);
      timer.unref?.();
      record.pending.set(id, { resolve, reject, timer });
      Promise.resolve(
        webview.postMessage({
          type: 'codex-phone-control-draft',
          token: record.token,
          epoch: record.epoch,
          id,
          operation,
          request: body
        })
      ).then(
        (sent) => {
          if (!sent) {
            clearTimeout(timer);
            record.pending.delete(id);
            reject(unavailable());
          }
        },
        () => {
          clearTimeout(timer);
          record.pending.delete(id);
          reject(unavailable());
        }
      );
    });
  }
  async snapshot(threadId) {
    for (const panel of this.provider.editorPanels?.keys?.() || [])
      if (!this.views.has(panel.webview))
        throw Object.assign(Error('An existing native panel has no live draft acknowledgement.'), {
          code: 'native_queue_conflict'
        });
    for (const sidebar of this.provider.sidebarViews || [])
      if (!this.views.has(sidebar.webview))
        throw Object.assign(
          Error('An existing native sidebar has no live draft acknowledgement.'),
          { code: 'native_queue_conflict' }
        );
    const sidebar = await this.provider.getReadySidebarView?.();
    if (sidebar?.webview && !this.views.has(sidebar.webview))
      throw Object.assign(Error('An existing native sidebar has no live draft acknowledgement.'), {
        code: 'native_queue_conflict'
      });
    const matches = [];
    for (const [webview] of this.views) {
      try {
        const snapshot = await this.request(webview, 'snapshot');
        if (snapshot?.inactive === true && Object.keys(snapshot).length === 1) continue;
        const validThread =
          typeof snapshot?.threadId === 'string' &&
          /^[a-zA-Z0-9_-]{1,120}$/.test(snapshot.threadId) &&
          !['__proto__', 'constructor', 'prototype'].includes(snapshot.threadId);
        if (
          !validThread ||
          Object.hasOwn(snapshot, 'inactive') ||
          !require('./draft-operations.cjs').validDraftReply(
            { draft: snapshot, preservesNativeContext: true },
            'draftSnapshot',
            snapshot.threadId
          ) ||
          !snapshot.revision.startsWith(this.views.get(webview).epoch + ':')
        )
          throw unavailable();
        if (snapshot.threadId === threadId) matches.push({ webview, snapshot });
      } catch {
        throw Object.assign(
          Error('A native composer could not be inspected; draft ownership is uncertain.'),
          { code: 'native_queue_conflict' }
        );
      }
    }
    if (matches.length > 1)
      throw Object.assign(Error('More than one live composer shows this chat.'), {
        code: 'native_queue_conflict'
      });
    if (!matches.length) return { draft: null };
    // A pre-existing uninstrumented panel for the same chat is a competing
    // buffer, even if its persisted draft happens to match this one.
    for (const [panel, state] of this.provider.editorPanels || []) {
      if (state.initialRoute === '/local/' + threadId && !this.views.has(panel.webview))
        throw Object.assign(
          Error('An older composer for this chat must close normally before draft sync.'),
          { code: 'native_queue_conflict' }
        );
    }
    const { snapshot } = matches[0];
    if (
      typeof snapshot.text !== 'string' ||
      snapshot.text.length > 50000 ||
      typeof snapshot.revision !== 'string'
    )
      throw unavailable();
    return {
      draft: {
        threadId,
        revision: snapshot.revision,
        text: snapshot.text,
        hasRichContext: snapshot.hasRichContext === true,
        canWriteText: snapshot.canWriteText === true
      },
      preservesNativeContext: true
    };
  }
  async compareAndSet(request) {
    const read = await this.snapshot(request.threadId);
    if (!read.draft) throw unavailable();
    if (read.draft.revision !== request.expectedRevision) return { applied: false, conflict: true };
    const record = [...this.views.entries()].find(([, value]) =>
      request.expectedRevision.startsWith(value.epoch + ':')
    );
    if (!record) throw unavailable();
    const result = await this.request(record[0], 'compareAndSet', request);
    return {
      applied: result.applied === true,
      conflict: result.conflict === true,
      ...(result.applied ? { revision: result.snapshot.revision } : {})
    };
  }
  remove(webview) {
    const record = this.views.get(webview);
    if (!record) return;
    this.views.delete(webview);
    for (const request of record.pending.values()) {
      clearTimeout(request.timer);
      request.reject(unavailable());
    }
    record.bootstrap?.reject(unavailable());
    record.listener.dispose();
    record.lifecycle?.dispose();
    const current = Object.getOwnPropertyDescriptor(webview, 'html');
    if (current?.get === record.installed?.get && current?.set === record.installed?.set) {
      if (record.own) Object.defineProperty(webview, 'html', record.own);
      else delete webview.html;
    }
  }
  close() {
    if (this.provider.initializeWebview === this.wrapper)
      this.provider.initializeWebview = this.original;
    for (const webview of [...this.views.keys()]) this.remove(webview);
  }
}
module.exports = { LiveDraftWebviews };

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Session } = require('node:inspector');
const unavailable = (code = 'native_draft_unavailable', status = 409) =>
  Object.assign(Error('The native composer provider is unavailable or ambiguous.'), {
    code,
    status
  });

// View discovery is independent of queued input, coordinator state and locks.
// This same-process inspector never opens a listening debugger port.
class NativeViewDiscovery {
  constructor({
    extension,
    SessionClass = Session,
    timeoutMs = 10000,
    realpath = fs.realpathSync,
    platform = process.platform
  } = {}) {
    Object.assign(this, { extension, SessionClass, timeoutMs, realpath, platform });
    this.closed = false;
    this.pending = null;
  }
  close() {
    this.closed = true;
    this.cancelDiscovery?.();
  }
  discover() {
    if (this.closed) return Promise.reject(unavailable());
    if (!this.pending) {
      const operation = this.run();
      this.pending = operation;
      operation.then(
        () => {
          if (this.pending === operation) this.pending = null;
        },
        () => {
          if (this.pending === operation) this.pending = null;
        }
      );
    }
    return this.pending;
  }
  async run() {
    const e = this.extension;
    if (
      e?.id !== 'openai.chatgpt' ||
      e.packageJSON?.publisher !== 'openai' ||
      e.packageJSON?.name !== 'chatgpt' ||
      !/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(e.packageJSON?.version || '') ||
      typeof e.extensionPath !== 'string' ||
      !path.isAbsolute(e.extensionPath) ||
      !Number.isSafeInteger(this.timeoutMs) ||
      this.timeoutMs < 1 ||
      this.timeoutMs > 60000
    )
      throw unavailable();
    const normalize = (value) => {
      let result = value.replaceAll('\\', '/');
      if (this.platform === 'win32') {
        if (/^\/[a-zA-Z]:\//.test(result)) result = result.slice(1);
        result = result.toLowerCase();
      }
      return result.replace(/\/$/, '');
    };
    let expected;
    try {
      expected = this.realpath(e.extensionPath);
    } catch {
      throw unavailable();
    }
    const expectedPaths = [...new Set([normalize(e.extensionPath), normalize(expected)])];
    const session = new this.SessionClass(),
      group = 'bridge-view-' + crypto.randomUUID(),
      handoff = '__codexBridgeNativeView_' + crypto.randomUUID().replaceAll('-', '');
    let connected = false,
      captured,
      cancelPost;
    const receive = (view) => {
      captured = view;
    };
    Object.defineProperty(globalThis, handoff, { configurable: true, value: receive });
    const deadline = Date.now() + this.timeoutMs;
    const post = (method, params = {}) =>
      new Promise((resolve, reject) => {
        if (this.closed || Date.now() >= deadline) return reject(unavailable());
        let settled = false;
        const finish = (error, result) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (cancelPost === cancel) cancelPost = null;
          error ? reject(unavailable()) : resolve(result);
        };
        const cancel = () => finish(true);
        const timer = setTimeout(() => finish(true), Math.max(1, deadline - Date.now()));
        cancelPost = cancel;
        try {
          session.post(method, params, (error, result) =>
            finish(error || result?.exceptionDetails, result)
          );
        } catch {
          finish(true);
        }
      });
    const cancel = () => {
      cancelPost?.();
      if (connected) {
        connected = false;
        try {
          session.disconnect();
        } catch {}
      }
    };
    this.cancelDiscovery = cancel;
    const call = async (objectId, fn, args = [], byValue = true) =>
      (
        await post('Runtime.callFunctionOn', {
          objectId,
          functionDeclaration: fn.toString(),
          arguments: args,
          objectGroup: group,
          awaitPromise: true,
          returnByValue: byValue
        })
      ).result;
    try {
      try {
        session.connect();
        connected = true;
      } catch {
        throw unavailable();
      }
      if (this.closed) throw unavailable();
      const { result: prototype } = await post('Runtime.evaluate', {
        expression: 'Function.prototype',
        objectGroup: group
      });
      const { objects: functions } = await post('Runtime.queryObjects', {
        prototypeObjectId: prototype.objectId,
        objectGroup: group
      });
      const prototypes = await call(
        functions.objectId,
        function () {
          if (this.length > 1000000) throw Error('view_discovery_limit');
          const result = [];
          for (const fn of this) {
            const proto = Object.getOwnPropertyDescriptor(fn, 'prototype')?.value;
            if (
              proto &&
              [
                'initializeWebview',
                'getReadySidebarView',
                'resolveWebviewView',
                'openCustomDocument'
              ].every(
                (name) => typeof Object.getOwnPropertyDescriptor(proto, name)?.value === 'function'
              )
            ) {
              if (!result.includes(proto)) result.push(proto);
              if (result.length > 8) throw Error('view_discovery_limit');
            }
          }
          return result;
        },
        [],
        false
      );
      const count = await call(prototypes.objectId, function () {
        return this.length;
      });
      if (!Number.isSafeInteger(count.value) || count.value < 1 || count.value > 8)
        throw unavailable();
      const matches = [];
      for (let index = 0; index < count.value; index++) {
        const proto = await call(
          prototypes.objectId,
          function (index) {
            return this[index];
          },
          [{ value: index }],
          false
        );
        const { objects: instances } = await post('Runtime.queryObjects', {
          prototypeObjectId: proto.objectId,
          objectGroup: group
        });
        const selected = await call(
          instances.objectId,
          function (expectedPaths, windows) {
            if (this.length > 256) throw Error('view_discovery_limit');
            const own = (object, key) => {
              const d = object && Object.getOwnPropertyDescriptor(object, key);
              return d && 'value' in d ? d.value : undefined;
            };
            return this.filter((view) => {
              const uri = own(view, 'extensionUri');
              if (
                !(own(view, 'editorPanels') instanceof Map) ||
                !(own(view, 'sidebarViews') instanceof Set) ||
                !uri ||
                own(uri, 'scheme') !== 'file' ||
                own(uri, 'authority') !== '' ||
                typeof own(uri, 'path') !== 'string' ||
                own(uri, 'query') ||
                own(uri, 'fragment')
              )
                return false;
              let file = own(uri, 'path').replaceAll('\\', '/');
              if (windows) {
                if (/^\/[a-zA-Z]:\//.test(file)) file = file.slice(1);
                file = file.toLowerCase();
              }
              return expectedPaths.includes(file.replace(/\/$/, ''));
            });
          },
          [{ value: expectedPaths }, { value: this.platform === 'win32' }],
          false
        );
        const size = await call(selected.objectId, function () {
          return this.length;
        });
        if (!Number.isSafeInteger(size.value) || size.value < 0 || size.value > 1)
          throw unavailable();
        if (size.value) {
          matches.push(
            await call(
              selected.objectId,
              function () {
                return this[0];
              },
              [],
              false
            )
          );
          if (matches.length > 1) throw unavailable();
        }
      }
      if (matches.length !== 1) throw unavailable();
      const { result: receiver } = await post('Runtime.evaluate', {
        expression: 'globalThis[' + JSON.stringify(handoff) + ']',
        objectGroup: group
      });
      if (receiver.type !== 'function' || !receiver.objectId) throw unavailable();
      await call(
        matches[0].objectId,
        function (receive) {
          receive(this);
        },
        [{ objectId: receiver.objectId }]
      );
      if (!captured || this.closed) throw unavailable();
      const uri = Object.getOwnPropertyDescriptor(captured, 'extensionUri')?.value;
      let file = uri && Object.getOwnPropertyDescriptor(uri, 'path')?.value;
      if (typeof file !== 'string') throw unavailable();
      if (this.platform === 'win32' && /^\/[a-zA-Z]:\//.test(file)) file = file.slice(1);
      try {
        if (normalize(this.realpath(file)) !== normalize(expected)) throw unavailable();
      } catch {
        throw unavailable();
      }
      return captured;
    } finally {
      if (Object.getOwnPropertyDescriptor(globalThis, handoff)?.value === receive)
        delete globalThis[handoff];
      if (connected) {
        // Cleanup has its own short bound even when the operation deadline expired.
        await new Promise((resolve) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve();
          };
          const timer = setTimeout(finish, 100);
          try {
            session.post('Runtime.releaseObjectGroup', { objectGroup: group }, finish);
          } catch {
            finish();
          }
        });
        connected = false;
        try {
          session.disconnect();
        } catch {}
      }
      if (this.cancelDiscovery === cancel) this.cancelDiscovery = null;
    }
  }
}
module.exports = { NativeViewDiscovery };

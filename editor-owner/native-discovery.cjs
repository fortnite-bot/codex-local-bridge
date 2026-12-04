const crypto = require('node:crypto');
const { Session } = require('node:inspector');
const error = (message, code = 'native_queue_unsupported', status = 409) =>
  Object.assign(new Error(message), { code, status });

// The only inspector/private-object discovery boundary. No socket or external
// inspector port is opened, and every temporary handle is released on failure.
class NativeDiscovery {
  constructor({ queuePath, SessionClass = Session, timeoutMs = 30000 }) {
    this.queuePath = queuePath;
    this.SessionClass = SessionClass;
    this.timeoutMs = timeoutMs;
    this.closed = false;
  }
  close() {
    this.closed = true;
    this.cancelDiscovery?.();
  }
  async discover() {
    const session = new this.SessionClass(),
      group = 'bridge-queue-' + crypto.randomUUID(),
      handoff = '__codexBridgeNative_' + crypto.randomUUID().replaceAll('-', '');
    let connected = false;
    let captured;
    Object.defineProperty(globalThis, handoff, {
      configurable: true,
      value: (storage, provider, manager, view) => {
        captured = { storage, provider, manager, view };
      }
    });
    const cancel = () => {
      if (connected) {
        connected = false;
        try {
          session.disconnect();
        } catch {}
      }
    };
    this.cancelDiscovery = cancel;
    const post = (method, params = {}) =>
      new Promise((resolve, reject) => {
        if (this.closed) {
          reject(error('The native queue connection is closed.'));
          return;
        }
        let settled = false;
        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            reject(
              error('The native queue connection timed out.', 'native_queue_unavailable', 503)
            );
          }
        }, this.timeoutMs);
        timer.unref();
        try {
          session.post(method, params, (failure, result) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            if (failure || result?.exceptionDetails)
              reject(error('This native queue interface is unavailable.'));
            else resolve(result);
          });
        } catch (failure) {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            reject(error('This native queue interface is unavailable.'));
          }
        }
      });
    const call = async (objectId, fn, args = [], { byValue = true } = {}) => {
      const response = await post('Runtime.callFunctionOn', {
        objectId,
        functionDeclaration: fn.toString(),
        arguments: args,
        objectGroup: group,
        awaitPromise: true,
        returnByValue: byValue
      });
      return response.result;
    };
    try {
      try {
        session.connect();
        connected = true;
      } catch {
        throw error('The native queue interface is unavailable in this extension host.');
      }
      const { result: prototype } = await post('Runtime.evaluate', {
        expression: 'Function.prototype',
        objectGroup: group
      });
      const { objects: functions } = await post('Runtime.queryObjects', {
        prototypeObjectId: prototype.objectId,
        objectGroup: group
      });
      const unique = async (objects) => {
        const count = await call(objects.objectId, function () {
          return this.length;
        });
        if (count.value !== 1) throw error('The native queue interface is missing or ambiguous.');
        return call(
          objects.objectId,
          function () {
            return this[0];
          },
          [],
          { byValue: false }
        );
      };
      const instances = async (methods) => {
        const prototypes = await call(
          functions.objectId,
          function (methods) {
            return this.map((fn) => Object.getOwnPropertyDescriptor(fn, 'prototype')?.value).filter(
              (proto) =>
                proto &&
                methods.every(
                  (name) =>
                    typeof Object.getOwnPropertyDescriptor(proto, name)?.value === 'function'
                )
            );
          },
          [{ value: methods }],
          { byValue: false }
        );
        const prototype = await unique(prototypes);
        return (
          await post('Runtime.queryObjects', {
            prototypeObjectId: prototype.objectId,
            objectGroup: group
          })
        ).objects;
      };
      const storages = await instances(['getStored', 'update', 'enqueueUpdate']);
      await unique(storages); // Multiple live native stores cannot be safely associated with one manager.
      const matching = await call(
        storages.objectId,
        function (expected) {
          return this.filter((value) => {
            const p = Object.getOwnPropertyDescriptor(value, 'queuedFollowUpsPath')?.value;
            return typeof p === 'string' && p.replaceAll('\\', '/').toLowerCase() === expected;
          });
        },
        [{ value: this.queuePath }],
        { byValue: false }
      );
      const storage = await unique(matching),
        providers = await instances([
          'getUserSavedConfiguration',
          'sendInternalAppServerRequest',
          'createMessageGenerationClient'
        ]);
      const provider = await unique(
        await call(
          providers.objectId,
          function (storage) {
            return this.filter(
              (value) =>
                Object.getOwnPropertyDescriptor(value, 'globalState')?.value === storage &&
                typeof value.queuedSendLocksService?.acquire === 'function' &&
                typeof value.queuedSendLocksService?.release === 'function'
            );
          },
          [{ objectId: storage.objectId }],
          { byValue: false }
        )
      );
      const managers = await instances([
        'assertActive',
        'sendFollowUpMessage',
        'addQueuedMessageExecutionListener'
      ]);
      const manager = await unique(
        await call(
          managers.objectId,
          function () {
            return this.filter(
              (value) =>
                value.hostId === 'local' &&
                value.disposed === false &&
                typeof value.storage?.loadQueuedFollowUps === 'function' &&
                typeof value.storage?.updateQueuedFollowUps === 'function' &&
                typeof value.turnCoordinator?.deferAutomaticTurns === 'function'
            );
          },
          [],
          { byValue: false }
        )
      );
      const views = await instances([
        'broadcastToAllViews',
        'getReadySidebarView',
        'broadcastClientCoordination'
      ]);
      const view = await unique(
        await call(
          views.objectId,
          function (storage, provider) {
            return this.filter(
              (value) =>
                value.globalState === storage &&
                value.codexMcpConnection === provider.codexMcpConnection &&
                value.queuedSendLocks === provider.queuedSendLocksService
            );
          },
          [{ objectId: storage.objectId }, { objectId: provider.objectId }],
          { byValue: false }
        )
      );
      const { result: receiver } = await post('Runtime.evaluate', {
        expression: 'globalThis[' + JSON.stringify(handoff) + ']',
        objectGroup: group
      });
      if (receiver.type !== 'function' || !receiver.objectId)
        throw error('The native queue is in an unsupported execution context.');
      await call(
        manager.objectId,
        function (storage, provider, view, receive) {
          receive(storage, provider, this, view);
        },
        [
          { objectId: storage.objectId },
          { objectId: provider.objectId },
          { objectId: view.objectId },
          { objectId: receiver.objectId }
        ]
      );
      const native = captured;
      if (!native?.storage || !native?.provider || !native?.manager)
        throw error('The native queue is in an unsupported execution context.');
      const queueStore = native.manager.storage,
        coordinator = native.manager.turnCoordinator,
        locks = native.provider.queuedSendLocksService;
      const binding = {
        ...native,
        queueStore,
        coordinator,
        locks,
        methods: {
          getStored: native.storage.getStored,
          load: queueStore.loadQueuedFollowUps,
          update: queueStore.updateQueuedFollowUps,
          defer: coordinator.deferAutomaticTurns,
          acquire: locks.acquire,
          release: locks.release,
          refresh: native.view.broadcastToAllViews
        }
      };
      return binding;
    } finally {
      delete globalThis[handoff];
      if (connected) {
        try {
          await post('Runtime.releaseObjectGroup', { objectGroup: group });
        } catch {
        } finally {
          try {
            session.disconnect();
          } catch {}
        }
      }
      if (this.cancelDiscovery === cancel) this.cancelDiscovery = null;
    }
  }
}
module.exports = { NativeDiscovery };

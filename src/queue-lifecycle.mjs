// @ts-check
import { EventEmitter } from 'node:events';
/** @typedef {import('./lifecycle-contracts.js').QueuePorts} QueuePorts */

// Owns queue intent and deadlines; agent execution stays behind the supplied RPC.
export class QueueLifecycle extends EventEmitter {
  /** @param {QueuePorts} ports */
  constructor(ports) {
    super();
    this.rpc = ports.rpc;
    this.config = ports.config;
    this.getEditorQueue = ports.getEditorQueue;
    this.getEditorHosts = ports.getEditorHosts;
    this.activeTurn = ports.activeTurn;
    this.attach = ports.attach;
    this.isDisposed = ports.isDisposed;
    /** @type {Set<string>} */
    this.waitingQueues = new Set();
    /** @type {Set<string>} */
    this.acceptedQueueThreads = new Set();
    /** @type {Map<string,Promise<unknown>>} */
    this.queueOperations = new Map();
    /** @type {Map<string,{timer:ReturnType<typeof setTimeout>,queuedId:string}>} */
    this.queueTimers = new Map();
    this.queueIdleMs = ports.queueIdleMs;
    /** @type {Set<string>} */
    this.pausedQueues = new Set();
    /** @type {Map<string,string>} */
    this.stoppedQueueTurns = new Map();
    /** @type {Map<string,number>} */
    this.queueIntentVersions = new Map();
    /** @type {Promise<void>|null} */
    this.queueRecovery = null;
    this.recoveringQueues = false;
    /** @type {Set<string>} */
    this.nativeFallbackIds = new Set();
    /** @type {Set<string>} */
    this.nativeFallbackThreads = new Set();
    this.closed = false;
    this.suspended = false;
  }
  get disposed() {
    return this.closed || this.isDisposed();
  }
  get editorQueue() {
    return this.getEditorQueue();
  }
  get editorHosts() {
    return this.getEditorHosts();
  }
  /** @param {string} id @param {string|undefined} turnId */
  started(id, turnId) {
    this.cancelQueueDeadline(id);
    if (this.pausedQueues.has(id) && turnId && turnId !== this.stoppedQueueTurns.get(id)) {
      this.resumeQueue(id);
      if (this.acceptedQueueThreads.has(id)) this.waitingQueues.add(id);
    }
  }
  /** @param {string} id */
  changed(id) {
    if (this.pausedQueues.has(id)) return;
    this.waitingQueues.add(id);
    this.advanceQueue(id);
  }
  /** @param {string} id */
  idle(id) {
    if (this.waitingQueues.has(id)) this.advanceQueue(id);
  }
  /** @param {string} id @param {string|undefined} turnId @param {string|undefined} status */
  completed(id, turnId, status) {
    if (status === 'completed') this.idle(id);
    else this.pauseQueue(id, turnId);
  }
  disconnect() {
    for (const id of this.queueTimers.keys()) this.cancelQueueDeadline(id);
  }
  dispose() {
    this.closed = true;
    this.disconnect();
    this.waitingQueues.clear();
    this.acceptedQueueThreads.clear();
    this.removeAllListeners();
  }
  /** @template T @param {string} id @param {()=>Promise<T>} action @returns {Promise<T>} */
  withQueue(id, action) {
    const previous = this.queueOperations.get(id) || Promise.resolve();
    const next = previous.catch(() => {}).then(action);
    this.queueOperations.set(id, next);
    return next.finally(() => {
      if (this.queueOperations.get(id) === next) this.queueOperations.delete(id);
    });
  }

  /** @param {string} id */
  queueCanAdvance(id) {
    return (
      !this.disposed &&
      !this.suspended &&
      !this.recoveringQueues &&
      this.waitingQueues.has(id) &&
      !this.pausedQueues.has(id)
    );
  }

  /** @param {string} id @param {string} [turnId] */
  pauseQueue(id, turnId) {
    this.queueIntentVersions.set(id, (this.queueIntentVersions.get(id) || 0) + 1);
    this.waitingQueues.delete(id);
    this.pausedQueues.add(id);
    if (turnId) this.stoppedQueueTurns.set(id, turnId);
    this.cancelQueueDeadline(id);
  }

  /** @param {string} id */
  resumeQueue(id) {
    this.queueIntentVersions.set(id, (this.queueIntentVersions.get(id) || 0) + 1);
    const paused = this.pausedQueues.delete(id);
    this.stoppedQueueTurns.delete(id);
    if (paused) this.emit('event', { method: 'bridge/queueResumed', params: { threadId: id } });
  }

  /** @param {string} id */
  cancelQueueDeadline(id) {
    clearTimeout(this.queueTimers.get(id)?.timer);
    this.queueTimers.delete(id);
  }

  /** @param {string} id */
  advanceQueue(id) {
    this.withQueue(id, async () => {
      if (!this.queueCanAdvance(id)) return;
      if (await this.activeTurn(id)) {
        this.cancelQueueDeadline(id);
        return;
      }
      const { data } = await this.rpc.request('thread/queue/list', { threadId: id, limit: 1 });
      if (!this.queueCanAdvance(id)) return;
      if (!data.length) {
        this.waitingQueues.delete(id);
        this.acceptedQueueThreads.delete(id);
        this.nativeFallbackThreads.delete(id);
        this.cancelQueueDeadline(id);
        return;
      }
      if (
        this.nativeFallbackIds.has(data[0].clientUserMessageId || '') ||
        this.nativeFallbackThreads.has(id)
      ) {
        this.cancelQueueDeadline(id);
        await this.rpc.request('thread/queue/start', {
          threadId: id,
          queuedSubmissionId: data[0].id
        });
        return;
      }
      if (this.queueTimers.get(id)?.queuedId === data[0].id) return;
      this.cancelQueueDeadline(id);
      // The native consumer gets a full idle minute before the Bridge helps.
      // Atomically start the existing submission so two clients cannot duplicate it.
      const queuedId = data[0].id;
      const timer = setTimeout(() => {
        this.queueTimers.delete(id);
        this.withQueue(id, async () => {
          if (!this.queueCanAdvance(id) || (await this.activeTurn(id))) return;
          const page = await this.rpc.request('thread/queue/list', { threadId: id, limit: 1 });
          if (!this.queueCanAdvance(id) || page.data[0]?.id !== queuedId) return;
          await this.rpc.request('thread/queue/start', {
            threadId: id,
            queuedSubmissionId: queuedId
          });
        }).catch((e) =>
          this.emit('event', {
            method: 'bridge/queueDeferred',
            params: { threadId: id, message: e.message }
          })
        );
      }, this.queueIdleMs);
      timer.unref?.();
      this.queueTimers.set(id, { timer, queuedId });
    }).catch(() => {});
  }

  /** @param {Iterable<import('./lifecycle-contracts.js').QueueReceipt>} entries */
  recoverQueues(entries) {
    if (this.queueRecovery) return this.queueRecovery;
    this.recoveringQueues = true;
    const recovery = this.restoreQueues([...entries]).catch((error) => {
      for (const id of this.waitingQueues) this.pauseQueue(id);
      throw error;
    });
    this.queueRecovery = recovery.finally(() => {
      this.recoveringQueues = false;
      this.queueRecovery = null;
      for (const id of this.waitingQueues) if (!this.pausedQueues.has(id)) this.advanceQueue(id);
    });
    return this.queueRecovery;
  }

  /** @param {import('./lifecycle-contracts.js').QueueReceipt[]} entries */
  async restoreQueues(entries) {
    // A web restart can drop the completion listener while Codex is still
    // running. Only resume observing queues this Bridge previously accepted.
    /** @type {Map<string,{paused:boolean,turnId?:string}>} */
    const intents = new Map();
    const ordered = entries
      .filter((entry) => entry.state === 'complete')
      .sort((a, b) =>
        String(a.requestedAt || a.at || '').localeCompare(String(b.requestedAt || b.at || ''))
      );
    for (const entry of ordered) {
      const match = /^(stop|send|queue|goal|resume-goal):([a-zA-Z0-9_-]{1,120})$/.exec(
        entry.operation || ''
      );
      if (!match) continue;
      const [, operation, id] = match,
        status = entry.result?.status;
      if (operation === 'stop' && ['stop_requested', 'goal_paused'].includes(status || ''))
        intents.set(id, { paused: true, turnId: entry.result?.turnId });
      else if (
        intents.has(id) &&
        ((operation === 'send' && status === 'queued') ||
          (operation === 'queue' && status === 'start') ||
          status === 'goal_resumed')
      )
        intents.set(id, { ...intents.get(id), paused: false });
    }
    for (const [id, intent] of intents)
      if (intent.paused) this.pauseQueue(id, intent.turnId);
      else this.resumeQueue(id);
    /** @type {Map<string,Set<string>>} */
    const accepted = new Map();
    for (const { state, result } of entries) {
      if (
        state !== 'complete' ||
        result?.status !== 'queued' ||
        typeof result.threadId !== 'string' ||
        typeof result.queuedId !== 'string'
      )
        continue;
      // Remember the explicit Bridge Queue even if its native owner reconnects
      // after the loaded-thread snapshot. This alone never starts a message;
      // a later authoritative new native turn can re-arm its idle observer.
      this.acceptedQueueThreads.add(result.threadId);
      const ids = accepted.get(result.threadId) || new Set();
      ids.add(result.queuedId);
      accepted.set(result.threadId, ids);
    }
    const nativeFailures = new Set((await this.editorQueue?.failedThreads?.()) || []);
    if (this.disposed) return;
    if (!accepted.size && !nativeFailures.size) return;
    const inspected = new Set();
    /** @param {string} id @param {boolean} observeQueue */
    const inspect = async (id, observeQueue) => {
      const intentVersion = this.queueIntentVersions.get(id) || 0;
      try {
        if (observeQueue) {
          try {
            await this.attach(id);
          } catch (error) {
            if (
              error &&
              typeof error === 'object' &&
              'code' in error &&
              error.code === 'other_owner'
            )
              return;
            throw error;
          }
        }
        const { data } = await this.rpc.request('thread/turns/list', {
          threadId: id,
          limit: 1,
          sortDirection: 'desc',
          itemsView: 'notLoaded'
        });
        if (this.disposed || (this.queueIntentVersions.get(id) || 0) !== intentVersion) return;
        const latest = data[0],
          intent = intents.get(id),
          explicitResume =
            intent?.paused === false &&
            intent.turnId === latest?.id &&
            latest?.status === 'interrupted';
        if (latest && !['completed', 'inProgress'].includes(latest.status) && !explicitResume) {
          this.pauseQueue(id, latest.id);
          return;
        }
        if (
          intent?.paused &&
          intent.turnId &&
          latest?.id !== intent.turnId &&
          ['completed', 'inProgress'].includes(latest?.status)
        )
          this.resumeQueue(id);
        if (observeQueue && !this.pausedQueues.has(id)) {
          this.waitingQueues.add(id);
          this.advanceQueue(id);
        }
      } catch (error) {
        this.pauseQueue(id);
        this.emit('event', {
          method: 'bridge/queueDeferred',
          params: {
            threadId: id,
            message: 'Could not verify the native queue state. Its messages remain paused.'
          }
        });
      }
    };
    /** @type {string|null|undefined} */
    let cursor;
    do {
      if (this.disposed) return;
      const page = await this.rpc.request('thread/loaded/list', { cursor, limit: 100 });
      for (const id of page.data) {
        if (this.disposed) return;
        if (!accepted.has(id) && !nativeFailures.has(id)) continue;
        let observeQueue = false;
        if (accepted.has(id)) {
          try {
            const queue = await this.rpc.request('thread/queue/list', { threadId: id, limit: 50 });
            observeQueue = queue.data.some((row) => accepted.get(id)?.has(row.id));
          } catch {
            this.pauseQueue(id);
            continue;
          }
        }
        if (!observeQueue && !nativeFailures.has(id)) continue;
        if (observeQueue) this.acceptedQueueThreads.add(id);
        if (observeQueue && this.config.nativeServerQueue === true)
          this.editorHosts?.observeServerQueue?.(id).catch(() => {});
        inspected.add(id);
        await inspect(id, observeQueue);
      }
      cursor = page.nextCursor;
    } while (cursor);
    // Native failure rows can outlive an editor window. Read their latest
    // saved turn passively; never attach a new writer merely to recover them.
    for (const id of new Set([...nativeFailures, ...accepted.keys()]))
      if (!inspected.has(id)) {
        if (this.disposed) return;
        let observeQueue = false;
        if (accepted.has(id)) {
          try {
            const queue = await this.rpc.request('thread/queue/list', { threadId: id, limit: 50 });
            observeQueue = queue.data.some((row) => accepted.get(id)?.has(row.id));
          } catch {
            this.pauseQueue(id);
            continue;
          }
        }
        if (!observeQueue && !nativeFailures.has(id)) continue;
        // Native-owned queues may be absent from the shared loaded-thread list.
        // Verify their latest turn passively; no new writer is acquired here.
        await inspect(id, false);
        if (observeQueue && !this.pausedQueues.has(id)) {
          this.waitingQueues.add(id);
          this.advanceQueue(id);
        }
      }
  }
}

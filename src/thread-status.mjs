import fs from 'node:fs/promises';
import { RolloutActivity } from './thread-streams.mjs';
import { isContinuableNativeReview } from '../public/review-state.js';

// Request-driven observation only: bounded native reads and mtime checks, no
// polling loop, writer attachment or assumption that a saved start is still live.
export class ThreadStatus {
  constructor(
    rpc,
    {
      now = Date.now,
      maxEntries = 256,
      maxProbes = 6,
      maxFileChecks = 6,
      freshMs = 15000,
      retryMs = 5000,
      fileCheckMs = 1000,
      stat = (file) => fs.stat(file),
      activity = () => new RolloutActivity(),
      evidence = () => ({}),
      describe = null,
      review = null,
      changed = null
    } = {}
  ) {
    Object.assign(this, {
      rpc,
      now,
      maxEntries,
      maxProbes,
      maxFileChecks,
      freshMs,
      retryMs,
      fileCheckMs,
      stat,
      activity,
      evidence,
      describe,
      review,
      changed
    });
    this.entries = new Map();
    this.pending = new Map();
    this.filePending = new Map();
    this.warmQueue = new Set();
  }
  entry(id) {
    let entry = this.entries.get(id);
    if (!entry) {
      if (this.entries.size >= this.maxEntries) {
        const victim = [...this.entries.keys()].find(
          (key) => !this.pending.has(key) && !this.filePending.has(key)
        );
        if (victim === undefined) return null;
        this.entries.delete(victim);
      }
      entry = { id, version: 0, lastAttempt: -Infinity, fileChecked: -Infinity, dirty: true };
    } else this.entries.delete(id);
    this.entries.set(id, entry);
    return entry;
  }
  unavailable(id) {
    for (const entry of id ? [this.entries.get(id)] : this.entries.values())
      if (entry) {
        entry.version++;
        entry.known = false;
        entry.dirty = true;
        entry.source = 'unavailable';
        entry.fileChecked = -Infinity;
      }
  }
  notify(event) {
    const p = event.params || {},
      id = p.threadId || p.thread?.id;
    if (id && /^(?:thread\/goal\/|bridge\/(?:goalChanged|ownerMutation))/.test(event.method)) {
      const entry = this.entry(id);
      if (entry) {
        entry.version++;
        entry.dirty = true;
        if (p.goal) entry.summary = { ...entry.summary, goalStatus: p.goal.status };
      }
      return;
    }
    if (!id || !['turn/started', 'turn/completed', 'thread/status/changed'].includes(event.method))
      return;
    const entry = this.entry(id);
    if (!entry) return;
    if (event.method === 'turn/started')
      entry.summary = { ...entry.summary, reviewRequired: false };
    if (event.method === 'turn/completed')
      entry.summary = {
        ...entry.summary,
        reviewRequired: this.review ? false : isContinuableNativeReview(p.turn)
      };
    entry.version++;
    if (event.method === 'turn/completed' && this.review && isContinuableNativeReview(p.turn)) {
      const version = entry.version;
      Promise.resolve()
        .then(() => this.review(id, p.turn))
        .catch(() => false)
        .then((required) => {
          if (this.closed || this.entries.get(id) !== entry || entry.version !== version) return;
          entry.summary = { ...entry.summary, reviewRequired: required === true };
          this.changed?.();
        });
    }
    entry.fileChecked = -Infinity;
    const { active, completed } = this.evidence(id);
    let status =
      event.method === 'thread/status/changed'
        ? p.status
        : active
          ? { type: 'active' }
          : completed
            ? { type: 'idle' }
            : null;
    if (!status) {
      entry.dirty = true;
      entry.known = false;
      return;
    }
    Object.assign(entry, {
      status: ['active', 'idle'].includes(status.type) ? status : entry.status || status,
      known: ['active', 'idle'].includes(status.type),
      source: 'live',
      checkedAt: this.now(),
      lastAttempt: this.now(),
      dirty: false
    });
  }
  async probe(entry) {
    const version = entry.version;
    entry.lastAttempt = this.now();
    entry.dirty = false;
    const operation = (async () => {
      try {
        const { thread } = await this.rpc.request(
          'thread/read',
          { threadId: entry.id, includeTurns: false },
          2000
        );
        if (thread?.id !== entry.id) throw Error('Thread status unavailable');
        if (this.entries.get(entry.id) !== entry || entry.version !== version) return;
        Object.assign(entry, {
          status: ['active', 'idle'].includes(thread.status?.type)
            ? thread.status
            : entry.status || thread.status,
          known: ['active', 'idle'].includes(thread.status?.type),
          source: 'owner',
          checkedAt: this.now(),
          failed: false
        });
        if (typeof thread.path === 'string' && thread.path !== entry.path) {
          entry.path = thread.path;
          entry.reader = null;
          entry.signature = null;
          entry.observed = null;
          entry.fileChecked = -Infinity;
        }
        if (this.describe) {
          const summary = await this.describe(entry.id);
          if (!this.closed && this.entries.get(entry.id) === entry && entry.version === version)
            entry.summary = { ...entry.summary, ...summary };
        }
      } catch {
        if (this.entries.get(entry.id) === entry && entry.version === version)
          Object.assign(entry, { known: false, failed: true, source: 'unavailable' });
      }
    })();
    this.pending.set(entry.id, operation);
    try {
      await operation;
    } finally {
      if (this.pending.get(entry.id) === operation) this.pending.delete(entry.id);
    }
  }
  async saved(entry) {
    entry.fileChecked = this.now();
    const operation = (async () => {
      try {
        const file = entry.path,
          stat = await this.stat(file);
        if (!stat.isFile()) throw Error('Saved status unavailable');
        const signature = [
          file,
          stat.dev,
          stat.ino,
          stat.birthtimeMs,
          stat.size,
          stat.mtimeMs,
          stat.ctimeMs
        ].join(':');
        if (this.entries.get(entry.id) !== entry || entry.path !== file) return;
        if (signature !== entry.signature) {
          entry.reader ??= this.activity();
          const observed = await entry.reader.read(file, stat);
          if (this.entries.get(entry.id) !== entry || entry.path !== file) return;
          entry.observed = { ...observed };
          entry.signature = signature;
        }
        entry.fileUnavailable = false;
      } catch {
        entry.fileUnavailable = true;
      }
    })();
    this.filePending.set(entry.id, operation);
    try {
      await operation;
    } finally {
      if (this.filePending.get(entry.id) === operation) this.filePending.delete(entry.id);
    }
  }
  project(original, entry) {
    if (!entry)
      return {
        ...original,
        status: { type: 'notLoaded' },
        statusKnown: false,
        statusStale: true,
        statusSource: 'unavailable'
      };
    const fresh = !entry.dirty && entry.known && this.now() - entry.checkedAt < this.freshMs;
    let status = entry.status || original.status || { type: 'notLoaded' },
      source = entry.source,
      observed = false;
    if (!fresh && entry.observed && 'activeTurn' in entry.observed) {
      const completed = this.evidence(entry.id).completed,
        turn = entry.observed.activeTurn;
      status = { type: turn && turn.id !== completed ? 'active' : 'idle' };
      source = 'saved';
      observed = true;
    }
    return {
      ...original,
      ...entry.summary,
      status,
      statusKnown: fresh,
      statusStale: !fresh,
      statusObserved: observed,
      statusSource: source,
      statusCheckedAt: entry.checkedAt ?? null,
      ...(observed
        ? {
            statusObservedAt: entry.observed.updatedAt,
            statusFileUnavailable: Boolean(entry.fileUnavailable)
          }
        : {})
    };
  }
  warm(entries) {
    if (!this.changed || this.closed) return;
    for (const entry of entries)
      // Warming completes this page's initial/event-invalidated observation.
      // Age alone must not make our own pushed refresh start another sweep.
      if (entry.dirty || entry.lastAttempt === -Infinity) this.warmQueue.add(entry);
    if (this.warming || !this.warmQueue.size) return;
    this.warming = (async () => {
      let updated = false;
      while (!this.closed && this.warmQueue.size) {
        const batch = [...this.warmQueue].slice(0, Math.max(1, this.maxProbes));
        for (const entry of batch) this.warmQueue.delete(entry);
        await Promise.all(
          batch.map(async (entry) => {
            if (this.entries.get(entry.id) !== entry) return;
            if (this.pending.has(entry.id)) await this.pending.get(entry.id);
            else await this.probe(entry);
            if (entry.path && !entry.known && !this.closed) {
              if (this.filePending.has(entry.id)) await this.filePending.get(entry.id);
              else await this.saved(entry);
            }
            updated = true;
          })
        );
      }
      if (updated && !this.closed) this.changed();
    })().finally(() => {
      this.warming = null;
    });
  }
  close() {
    this.closed = true;
    this.warmQueue.clear();
  }
  async rows(originals) {
    const entries = [...new Map(originals.map((row) => [row.id, row])).values()]
        .map((row) => {
          const entry = this.entry(row.id);
          if (entry && !entry.path && typeof row.path === 'string') entry.path = row.path;
          return entry;
        })
        .filter(Boolean),
      now = this.now();
    const candidates = entries
      .filter(
        (entry) =>
          !this.pending.has(entry.id) &&
          (entry.dirty || now - entry.lastAttempt >= (entry.failed ? this.retryMs : this.freshMs))
      )
      .sort((a, b) => a.lastAttempt - b.lastAttempt);
    // Share in-flight reads between concurrent list requests and cap the total.
    const selected = candidates.slice(0, Math.max(0, this.maxProbes - this.pending.size));
    await Promise.all([
      ...entries.map((entry) => this.pending.get(entry.id)).filter(Boolean),
      ...selected.map((entry) => this.probe(entry))
    ]);
    const saved = entries
      .filter(
        (entry) =>
          entry.path &&
          (!entry.known || this.now() - entry.checkedAt >= this.freshMs) &&
          !this.filePending.has(entry.id) &&
          this.now() - entry.fileChecked >= this.fileCheckMs
      )
      .sort((a, b) => a.fileChecked - b.fileChecked)
      .slice(0, Math.max(0, this.maxFileChecks - this.filePending.size));
    await Promise.all([
      ...entries.map((entry) => this.filePending.get(entry.id)).filter(Boolean),
      ...saved.map((entry) => this.saved(entry))
    ]);
    const result = originals.map((row) => this.project(row, this.entries.get(row.id)));
    this.warm(entries);
    return result;
  }
}

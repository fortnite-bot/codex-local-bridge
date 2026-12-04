import fs from 'node:fs';
import crypto from 'node:crypto';

export class HttpError extends Error {
  constructor(status, message, code = 'request_failed') { super(message); this.status = status; this.code = code; }
}

// Persist receipts, never prompt text or credentials. An interrupted delivery is
// deliberately NOT retried after restart: it may already have reached Codex.
export class Journal {
  constructor(file) {
    this.file = file; this.entries = new Map(); this.inflight = new Map(); this.writing = Promise.resolve();
    if (fs.existsSync(file)) {
      for (const [index, line] of fs.readFileSync(file, 'utf8').split('\n').entries()) {
        if (!line.trim()) continue;
        let e;
        try { e = JSON.parse(line); } catch {
          throw new Error(`Receipt storage is damaged at line ${index + 1}. Reconcile delivery history before restoring a consistent backup; do not delete receipts to retry.`);
        }
        // Losing a pending identity can repeat a real agent action. Treat
        // malformed storage as unavailable, never as an empty receipt history.
        if (!e || Array.isArray(e) || typeof e !== 'object' ||
            typeof e.id !== 'string' || !/^[a-zA-Z0-9_-]{16,100}$/.test(e.id) ||
            typeof e.fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(e.fingerprint) ||
            typeof e.operation !== 'string' || !e.operation ||
            !['pending', 'complete', 'uncertain'].includes(e.state)) {
          throw new Error(`Receipt storage has an invalid record at line ${index + 1}. Reconcile delivery history before restoring a consistent backup.`);
        }
        this.entries.set(e.id, e);
      }
    }
  }
  append(e) {
    // Keep on-disk ordering and crash durability without blocking WebSocket I/O.
    const write = this.writing.then(async () => {
      await fs.promises.appendFile(this.file, JSON.stringify(e)+'\n', {mode:0o600,flush:true});
      this.entries.set(e.id,e);
    });
    this.writing = write.catch(() => {});
    return write;
  }
  async run(id, operation, input, action, client = undefined) {
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{16,100}$/.test(id)) throw new HttpError(400, 'A unique request ID is required.');
    const fingerprint = crypto.createHash('sha256').update(JSON.stringify([operation, input])).digest('hex');
    const pending = this.inflight.get(id);
    if (pending) {
      if (pending.fingerprint !== fingerprint) throw new HttpError(409,'This request ID was already used for a different action.');
      return pending.promise;
    }
    const previous = this.entries.get(id);
    if (previous) {
      if (previous.fingerprint !== fingerprint) throw new HttpError(409, 'This request ID was already used for a different action.');
      if (previous.state === 'complete') return previous.result;
      throw new HttpError(409, 'This action may have been delivered before a disconnect. Refresh the chat before sending a new action.', 'delivery_unknown');
    }
    const requestedAt = new Date().toISOString();
    const promise = (async () => {
      await this.append({ id, fingerprint, operation, state: 'pending', at: requestedAt, requestedAt, ...(client ? { client } : {}) });
      try {
        const result = await action();
        await this.append({ id, fingerprint, operation, state: 'complete', at: new Date().toISOString(), requestedAt, result, ...(client ? { client } : {}) });
        return result;
      } catch (e) {
        await this.append({ id, fingerprint, operation, state: 'uncertain', at: new Date().toISOString(), requestedAt, error: String(e.message).slice(0, 2000), ...(e.threadId ? { threadId: e.threadId } : {}), ...(client ? { client } : {}) });
        throw e;
      }
    })();
    this.inflight.set(id, {fingerprint,promise});
    try { return await promise; } finally { this.inflight.delete(id); }
  }
}

import { EventEmitter } from 'node:events';
import WebSocket from 'ws';
import {version} from './version.mjs';

export class RpcError extends Error {
  constructor(error) {
    super(error.message || 'Codex request failed');
    this.name = 'RpcError'; this.code = error.code; this.data = error.data;
  }
}

export class RpcClient extends EventEmitter {
  constructor(url, token, name = 'codex_local_bridge', {initializeParams}={}) {
    super(); this.url = url; this.token = token; this.name = name;
    this.initializeParams=initializeParams;
    this.pending = new Map(); this.sequence = 0; this.epoch = 0; this.ready = false;
  }

  async connect(timeout = 30000) {
    if (this.ready) return;
    if (this.connecting) return this.connecting;
    this.connecting = this.#connect(timeout).finally(() => { this.connecting = null; });
    return this.connecting;
  }

  async #connect(timeout) {
    const ws = new WebSocket(this.url, {
      headers: { Authorization: `Bearer ${this.token}` },
      handshakeTimeout: Math.min(timeout, 10000), maxPayload: 64 * 1024 * 1024,
      perMessageDeflate: false
    });
    this.ws = ws;
    ws.on('message', data => {
      let m;
      try { m = JSON.parse(data.toString()); } catch { return; }
      if (m.id !== undefined && !m.method) {
        const p = this.pending.get(String(m.id));
        if (p) { clearTimeout(p.timer); this.pending.delete(String(m.id)); m.error ? p.reject(new RpcError(m.error)) : p.resolve(m.result); }
      } else if (m.method && m.id !== undefined) {
        this.emit('request', m);
      } else if (m.method) this.emit('notification', m);
    });
    ws.on('close', () => {
      if (this.ws !== ws) return;
      this.ready = false;
      for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error('Codex connection closed. Action delivery may be unknown; refresh before retrying.')); }
      this.pending.clear(); this.emit('disconnected');
    });
    ws.on('error', () => {});
    await new Promise((resolve, reject) => {
      ws.once('open', resolve); ws.once('error', reject);
    });
    const initialized = await this.request('initialize', this.initializeParams || {
      clientInfo: { name: this.name, title: 'Codex Phone Control', version },
      capabilities: { experimentalApi: true }
    }, timeout);
    this.notify('initialized', {});
    this.ready = true; this.epoch++; this.info = initialized;
    this.emit('connected');
  }

  request(method, params = {}, timeout = 30000) {
    if (this.ws?.readyState !== WebSocket.OPEN) return Promise.reject(new Error('Codex backend is not connected.'));
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(String(id));
        reject(new Error(`${method} timed out. Delivery may be unknown; refresh before retrying.`));
      }, timeout);
      this.pending.set(String(id), { resolve, reject, timer });
      this.ws.send(JSON.stringify({ id, method, params }), error => {
        if (error) { clearTimeout(timer); this.pending.delete(String(id)); reject(error); }
      });
    });
  }

  notify(method, params) { this.ws.send(JSON.stringify({ method, params })); }
  respond(id, result) {
    if (this.ws?.readyState !== WebSocket.OPEN) return Promise.reject(new Error('Codex disconnected before the answer could be sent.'));
    return new Promise((resolve, reject) => this.ws.send(JSON.stringify({ id, result }), error => error ? reject(error) : resolve()));
  }
  reject(id, message) { this.ws.send(JSON.stringify({ id, error: { code: -32601, message } })); }
  close() { this.ready = false; this.ws?.close(); }
}

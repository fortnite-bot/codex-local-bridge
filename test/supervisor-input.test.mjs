import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { prepareSupervisorRequest } from '../scripts/chat-supervisor.mjs';
import { StorageCipher, readProtectedFile } from '../src/protected-storage.mjs';

test('supervisor preparation preserves exact prompts and durable identities in exclusive encrypted files', (t) => {
  const runtime = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-supervisor-input-')),
    cipher = new StorageCipher(Buffer.alloc(32, 5));
  t.after(() => {
    const target = fs.realpathSync(runtime);
    assert.equal(path.dirname(target), fs.realpathSync(os.tmpdir()));
    assert.ok(path.basename(target).startsWith('bridge-supervisor-input-'));
    fs.rmSync(target, { recursive: true, force: true });
  });
  const body = {
    activation: 'bridge-supervisor',
    workspace: 'synthetic workspace',
    workers: [{ title: 'Synthetic task', text: 'Literal prompt with $() and Unicode ☃' }]
  };
  const first = prepareSupervisorRequest(runtime, body, { cipher, parentThreadId: 'current_main' }),
    stored = JSON.parse(readProtectedFile(first.input, cipher));
  assert.equal(stored.parentThreadId, 'current_main');
  assert.deepEqual(stored.workers, body.workers);
  assert.equal(body.requestId, undefined);
  assert.equal(fs.readFileSync(first.input).includes(Buffer.from(body.workers[0].text)), false);
  const second = prepareSupervisorRequest(runtime, stored, {
    cipher,
    parentThreadId: 'other_main'
  });
  assert.notEqual(first.input, second.input);
  assert.equal(second.requestId, first.requestId);
  assert.deepEqual(JSON.parse(readProtectedFile(second.input, cipher)), stored);
  const before = fs.readdirSync(runtime);
  for (const bad of [
    { requestId: 'bad' },
    { text: 'x'.repeat(220001) },
    JSON.parse('{"__proto__":{"bad":true}}')
  ])
    assert.throws(() => prepareSupervisorRequest(runtime, bad, { cipher }));
  assert.deepEqual(fs.readdirSync(runtime), before);
  assert.throws(() => prepareSupervisorRequest(runtime, body, { cipher, parentThreadId: null }));
});

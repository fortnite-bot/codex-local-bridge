import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';

// Exercise the real stdin reader in a child, without passwords in arguments,
// environment variables or files. IPC confirms the first pipe chunk arrived
// before the second is written; no timing assumption selects chunk boundaries.
async function readThroughPipe(t, first, second = Buffer.alloc(0)) {
  const moduleURL = pathToFileURL(path.resolve('scripts/protected-storage.mjs')).href;
  const script = `
    import {readPassphrase} from ${JSON.stringify(moduleURL)};
    import crypto from 'node:crypto';
    let chunks=0;
    process.stdin.on('data',()=>process.send({chunk:++chunks}));
    process.send({ready:true});
    try {
      const value=await readPassphrase();
      process.send({done:true,digest:crypto.createHash('sha256').update(value).digest('hex'),chunks});
    } catch(error) {process.send({done:true,error:error.message,chunks});}
    process.disconnect();
  `;
  const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
    stdio: ['pipe', 'ignore', 'pipe', 'ipc'],
    windowsHide: true
  });
  t.after(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
  });
  return await new Promise((resolve, reject) => {
    let result,
      sentSecond = false;
    const timer = setTimeout(() => reject(Error('Recovery stdin fixture timed out.')), 10000);
    child.once('error', reject);
    child.stdin.on('error', () => {});
    child.on('message', (message) => {
      if (message.ready) child.stdin.write(first);
      else if (message.chunk && !sentSecond) {
        sentSecond = true;
        child.stdin.end(second);
      } else if (message.done) result = message;
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      if (code !== 0 || !result) reject(Error('Recovery stdin fixture failed.'));
      else resolve(result);
    });
  });
}

test('recovery stdin preserves a UTF-8 passphrase split inside a character', async (t) => {
  const value = 'synthetic-recovery-☃-passphrase',
    bytes = Buffer.from(value),
    split = bytes.indexOf(0xe2) + 1,
    result = await readThroughPipe(t, bytes.subarray(0, split), bytes.subarray(split));
  assert.equal(result.error, undefined);
  assert.ok(result.chunks >= 2);
  assert.equal(result.digest, crypto.createHash('sha256').update(value).digest('hex'));
});

test('recovery stdin permits exactly 1024 UTF-8 bytes followed by CRLF', async (t) => {
  const value = 'x'.repeat(1024),
    result = await readThroughPipe(t, Buffer.from(value), Buffer.from('\r\n'));
  assert.equal(result.error, undefined);
  assert.equal(result.digest, crypto.createHash('sha256').update(value).digest('hex'));
});

test('recovery stdin rejects a stream above its byte limit', async (t) => {
  const result = await readThroughPipe(t, Buffer.alloc(1026, 120), Buffer.from('x'));
  assert.equal(result.error, 'Recovery passphrase is too long.');
  assert.equal(result.digest, undefined);
});

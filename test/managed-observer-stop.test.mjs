import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { ROOT, RUNTIME } from '../src/config.mjs';

test('a real managed native relay preserves Stop while its web observer is disconnected', async t => {
  await fs.mkdir(RUNTIME, { recursive: true });
  const base = await fs.mkdtemp(path.join(RUNTIME, 'managed-stop-fixture-'));
  let child;
  t.after(async () => {
    if (child && child.exitCode === null) {
      child.stdin.end();
      await Promise.race([once(child, 'exit'), new Promise(resolve => setTimeout(resolve, 2000))]);
      if (child.exitCode === null) child.kill();
    }
    await fs.rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  await fs.cp(path.join(ROOT, 'src'), path.join(base, 'src'), { recursive: true });
  await fs.copyFile(path.join(ROOT, 'package.json'), path.join(base, 'package.json'));
  await fs.mkdir(path.join(base, 'data'));
  const marker = path.join(base, 'unexpected-web-start');
  await fs.writeFile(path.join(base, 'src/server.mjs'), 'import fs from "node:fs";fs.writeFileSync(process.env.SYNTHETIC_LAUNCH_MARKER,"unexpected");');
  const listener = net.createServer();
  await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  const config = { codexPath: process.execPath, workspaces: [base], backendHost: '127.0.0.1', backendPort: port, webHost: '127.0.0.1', webPort: port };
  await fs.writeFile(path.join(base, 'data/config.json'), JSON.stringify(config));
  for (const name of ['access-token', 'backend-token']) await fs.writeFile(path.join(base, 'data', name), crypto.randomBytes(32).toString('base64url'));
  const intent = JSON.stringify({ format: 1, desired: 'stopped' });
  await fs.writeFile(path.join(base, 'data/lifecycle.json'), intent);
  await fs.writeFile(path.join(base, 'native.mjs'), 'import readline from "node:readline";readline.createInterface({input:process.stdin}).on("line",line=>{const m=JSON.parse(line);if(m.id!==undefined)process.stdout.write(JSON.stringify({id:m.id,result:{userAgent:"synthetic-native",pid:process.pid}})+"\\n");});');
  child = spawn(process.execPath, [path.join(base, 'src/owner-proxy.mjs'), path.join(base, 'native.mjs'), 'app-server'], { windowsHide: true, env: { ...process.env, CODEX_BRIDGE_NATIVE_CLI: process.execPath, CODEX_BRIDGE_DATA_DIR: path.join(base, 'data'), CODEX_BRIDGE_INSTALLATION_ROOT: base, SYNTHETIC_LAUNCH_MARKER: marker }, stdio: ['pipe', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  let stderr = '';
  child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-2000); });
  await once(child, 'spawn');
  child.stdin.write(JSON.stringify({ id: 1, method: 'initialize', params: {} }) + '\n');
  const until = Date.now() + 4000;
  while (!output.includes('synthetic-native') && Date.now() < until) await new Promise(resolve => setTimeout(resolve, 20));
  assert.ok(output.includes('synthetic-native'), 'native initialize was forwarded: ' + stderr);
  await new Promise(resolve => setTimeout(resolve, 700));
  assert.equal(child.exitCode, null, 'native relay remains connected to its editor');
  await assert.rejects(fs.access(marker), { code: 'ENOENT' });
  assert.equal(await fs.readFile(path.join(base, 'data/lifecycle.json'), 'utf8'), intent);
});

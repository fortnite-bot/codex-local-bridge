import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createInstallation } from '../src/installation-payload.mjs';
import { atomicJson, jsonFile, setLifecycle } from '../src/install-files.mjs';
import { SetupOperations } from '../src/setup-operations.mjs';

async function fixture(t) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-setup-settings-'));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const root = path.join(base, 'installation');
  await createInstallation(root);
  const executable = path.join(base, 'synthetic-cli.exe');
  await fs.writeFile(executable, 'synthetic; never executed');
  const config = { configVersion: 1, codexPath: executable, workspaces: [base], backendHost: '127.0.0.1', webHost: '127.0.0.1', backendPort: 4862, webPort: 4863, timeZone: 'UTC', keepAwake: 'never', startAtSignIn: false, futureSetting: { synthetic: true } };
  await atomicJson(path.join(root, 'data/config.json'), config);
  return { root, config, file: path.join(root, 'data/config.json') };
}

test('settings preserve the old config when startup ownership refuses, and retain unknown fields on success', async t => {
  const f = await fixture(t);
  const before = await fs.readFile(f.file);
  const port = { async startup() { throw Error('Synthetic foreign startup value'); } };
  const operations = new SetupOperations({ root: f.root, port });
  await assert.rejects(operations.saveSettings({ timeZone: 'Europe/London', keepAwake: 'ac', startup: true }), /foreign startup/);
  assert.deepEqual(await fs.readFile(f.file), before);
  const calls = [];
  port.startup = async (_root, _id, enabled) => calls.push(enabled);
  await operations.saveSettings({ timeZone: 'Europe/London', keepAwake: 'ac', startup: true });
  const next = await jsonFile(f.file);
  assert.deepEqual(calls, [true]);
  assert.equal(next.timeZone, 'Europe/London');
  assert.equal(next.keepAwake, 'ac');
  assert.equal(next.startAtSignIn, true);
  assert.deepEqual(next.futureSetting, f.config.futureSetting);
});

test('re-pairing preserves durable Stop and requires a deliberate start', async t => {
  const f = await fixture(t);
  await setLifecycle(f.root, 'stopped');
  let rotated = false;
  const operations = new SetupOperations({ root: f.root, port: {}, phonePolicy: { enable({ operation }) { assert.equal(operation, 're-pair'); rotated = true; return { enabled: true }; } } });
  operations.stop = operations.start = async () => { throw Error('Stopped fixture must not start'); };
  assert.equal((await operations.enablePhone()).requiresStart, true);
  assert.equal(rotated, true);
  assert.equal((await jsonFile(path.join(f.root, 'data/lifecycle.json'))).desired, 'stopped');
});

test('doctor inspects an explicit stopped installation without changing any record', async t => {
 const f=await fixture(t);
 const before=await fs.readFile(f.file);
 const entries=await fs.readdir(path.join(f.root,'data'));
 const script=fileURLToPath(new URL('../scripts/doctor.mjs',import.meta.url));
 const result=await promisify(execFile)(process.execPath,[script,'--installation',f.root],{windowsHide:true,timeout:5000});
 const report=JSON.parse(result.stdout);
 assert.equal(report.components.web.state,'stopped');
 assert.equal(result.stdout.includes(f.root),false);
 assert.deepEqual(await fs.readFile(f.file),before);
 assert.deepEqual(await fs.readdir(path.join(f.root,'data')),entries);
});

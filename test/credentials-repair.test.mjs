import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {ROOT, secrets, checkExistingCredentials, validateConfig} from '../src/config.mjs';
import {repairCodex} from '../src/repair-config.mjs';

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-bridge-credential-'));
  t.after(() => {
    const root = fs.realpathSync(directory), parent = fs.realpathSync(os.tmpdir());
    if (path.dirname(root) !== parent || !path.basename(root).startsWith('codex-bridge-credential-')) throw Error('Unexpected credential fixture path');
    fs.rmSync(root, {recursive:true, force:true});
  });
  const runtime = path.join(directory, 'runtime'); fs.mkdirSync(runtime);
  const tokens = {accessToken:crypto.randomBytes(32).toString('base64url'), backendToken:crypto.randomBytes(32).toString('base64url')};
  fs.writeFileSync(path.join(runtime, 'access-token'), tokens.accessToken);
  fs.writeFileSync(path.join(runtime, 'backend-token'), tokens.backendToken);
  const config = {codexPath:process.execPath, workspaces:[directory], webHost:'127.0.0.1', webPort:4863, backendHost:'127.0.0.1', backendPort:4862, supervisorPort:4904, publicOrigin:'https://bridge.example.test:8449', nativeQueueAdmission:true, futureSetting:{preserve:true}};
  const file = path.join(runtime, 'config.json'); fs.writeFileSync(file, JSON.stringify(config));
  return {directory, runtime, file, config, tokens};
}

test('credentials preserve supported 256-bit encodings and refuse damaged files without changing or disclosing them', t => {
  const f = fixture(t);
  assert.deepEqual(secrets(f.runtime), f.tokens);
  for (const token of [crypto.randomBytes(32).toString('hex'), crypto.randomBytes(32).toString('hex').toUpperCase(), crypto.randomBytes(32).toString('base64'), crypto.randomBytes(32).toString('base64url')]) {
    fs.writeFileSync(path.join(f.runtime, 'access-token'), token + '\r\n');
    assert.equal(secrets(f.runtime).accessToken, token, 'Do not normalize an existing valid token');
    assert.equal(fs.readFileSync(path.join(f.runtime, 'access-token'), 'utf8'), token + '\r\n');
  }
  fs.writeFileSync(path.join(f.runtime, 'access-token'), f.tokens.accessToken);
  fs.appendFileSync(path.join(f.runtime, 'access-token'), '\r\n');
  assert.deepEqual(secrets(f.runtime), f.tokens);
  for (const name of ['access-token', 'backend-token']) {
    const file = path.join(f.runtime, name), original = fs.readFileSync(file);
    for (const value of ['', ' \r\n', 'PRIVATE_CREDENTIAL_MARKER', f.tokens.accessToken.slice(0,-1), 'B'.repeat(43)+'=', '!'.repeat(43), 'x'.repeat(1024)]) {
      fs.writeFileSync(file, value);
      for (const check of [()=>secrets(f.runtime), ()=>checkExistingCredentials(f.runtime)]) assert.throws(check, error=>error.code==='credential_invalid' && error.message.includes(name) && !error.message.includes('PRIVATE_CREDENTIAL_MARKER'));
      assert.equal(fs.readFileSync(file, 'utf8'), value);
    }
    fs.unlinkSync(file);
    assert.throws(()=>secrets(f.runtime), error=>error.code==='credential_invalid');
    assert.throws(()=>checkExistingCredentials(f.runtime), error=>error.code==='credential_invalid');
    fs.writeFileSync(file, original);
  }
  assert.deepEqual(secrets(f.runtime), f.tokens);
});

test('the actual server entry refuses damaged credentials before binding or creating a backend', t => {
  const f = fixture(t);
  fs.cpSync(path.join(ROOT, 'src'), path.join(f.directory, 'src'), {recursive:true});
  fs.cpSync(path.join(ROOT, 'public'), path.join(f.directory, 'public'), {recursive:true});
  fs.cpSync(path.join(ROOT, 'editor-owner'), path.join(f.directory, 'editor-owner'), {recursive:true});
  fs.writeFileSync(path.join(f.directory, 'package.json'), '{"type":"module"}');
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(f.directory, 'node_modules'), process.platform==='win32'?'junction':'dir');
  for (const name of ['access-token', 'backend-token']) {
    const file = path.join(f.runtime, name), saved = fs.readFileSync(file);
    fs.writeFileSync(file, 'PRIVATE_CREDENTIAL_MARKER');
    const result = spawnSync(process.execPath, [path.join(f.directory, 'src/server.mjs')], {encoding:'utf8', timeout:10000, windowsHide:true});
    assert.equal(result.status, 1, result.error?.message);
    assert.match(result.stderr, /credential is missing or damaged/);
    assert.equal(result.stderr.includes('PRIVATE_CREDENTIAL_MARKER'), false);
    assert.equal(fs.existsSync(path.join(f.runtime, 'bridge.json')), false);
    assert.equal(fs.existsSync(path.join(f.runtime, 'backend.json')), false);
    fs.writeFileSync(file, saved);
  }
});

test('repair follows the active managed installation and changes only the executable setting', t => {
  const source = fixture(t), active = fixture(t);
  fs.writeFileSync(path.join(source.runtime, 'installed-location.json'), JSON.stringify({root:active.directory}));
  fs.writeFileSync(path.join(active.runtime, 'installation.json'), JSON.stringify({root:active.directory}));
  const damaged = {...active.config, codexPath:path.join(active.directory, 'moved.exe')};
  fs.writeFileSync(active.file, JSON.stringify(damaged));
  const sourceBefore = fs.readFileSync(source.file);
  assert.deepEqual(repairCodex(source.directory, process.execPath), active.config);
  assert.deepEqual(fs.readFileSync(source.file), sourceBefore);
  assert.deepEqual(JSON.parse(fs.readFileSync(active.file)), active.config);
  assert.deepEqual(secrets(active.runtime), active.tokens);
  const repaired = fs.readFileSync(active.file);
  assert.throws(()=>repairCodex(source.directory, path.join(source.directory, 'missing.exe')), /missing or is not a file/);
  assert.deepEqual(fs.readFileSync(active.file), repaired);
  assert.equal(fs.readdirSync(active.runtime).some(name=>name.endsWith('.tmp')), false);
});

test('the documented repair CLI follows active config without compilation or credential rotation', t => {
  const f = fixture(t), active = fixture(t), sourceBefore = fs.readFileSync(f.file);
  for (const file of ['scripts/setup.mjs','src/config.mjs','src/repair-config.mjs']) {
    const target = path.join(f.directory, file); fs.mkdirSync(path.dirname(target), {recursive:true}); fs.copyFileSync(path.join(ROOT, file), target);
  }
  fs.writeFileSync(path.join(f.directory, 'package.json'), '{"type":"module"}');
  fs.writeFileSync(path.join(f.runtime, 'installed-location.json'), JSON.stringify({root:active.directory}));
  const marker = path.join(active.runtime,'installation.json');fs.writeFileSync(marker, JSON.stringify({root:active.directory}));
  fs.writeFileSync(active.file, JSON.stringify({...active.config, codexPath:path.join(active.directory, 'moved.exe')}));
  fs.writeFileSync(path.join(active.runtime,'backend-token'),'CD'.repeat(32)+'\r\n');
  const before = Object.fromEntries(['access-token','backend-token'].map(name=>[name,fs.readFileSync(path.join(active.runtime,name))]));
  const invoke = () => spawnSync(process.execPath, [path.join(f.directory, 'scripts/setup.mjs'),'--repair-codex','--codex',process.execPath], {encoding:'utf8', timeout:10000, windowsHide:true});
  const result = invoke();assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(active.file)), active.config);
  assert.deepEqual(fs.readFileSync(f.file), sourceBefore);
  for(const [name,bytes] of Object.entries(before))assert.deepEqual(fs.readFileSync(path.join(active.runtime,name)),bytes);
  assert.equal(fs.existsSync(path.join(f.directory, 'bin')), false);
  fs.writeFileSync(marker,JSON.stringify({root:f.directory}));
  const invalid=invoke();assert.equal(invalid.status,1);assert.match(invalid.stderr,/cannot be verified/);
  assert.deepEqual(JSON.parse(fs.readFileSync(active.file)),active.config);
});

test('repair rejects damaged existing credentials and unknown config versions without overwriting either', t => {
  const f = fixture(t), before = fs.readFileSync(f.file);
  fs.writeFileSync(path.join(f.runtime, 'backend-token'), '');
  assert.throws(()=>repairCodex(f.directory, process.execPath), error=>error.code==='credential_invalid');
  assert.deepEqual(fs.readFileSync(f.file), before);
  assert.equal(fs.readFileSync(path.join(f.runtime, 'backend-token'), 'utf8'), '');
  if (process.platform === 'win32') {
    for (const file of ['scripts/setup.mjs','src/config.mjs','src/repair-config.mjs']) {
      const target = path.join(f.directory, file); fs.mkdirSync(path.dirname(target), {recursive:true}); fs.copyFileSync(path.join(ROOT, file), target);
    }
    fs.writeFileSync(path.join(f.directory, 'package.json'), '{"type":"module"}');
    const setup = spawnSync(process.execPath, [path.join(f.directory, 'scripts/setup.mjs'),'--codex',process.execPath,'--workspace',f.directory], {encoding:'utf8',timeout:10000,windowsHide:true});
    assert.equal(setup.status, 1);
    assert.match(setup.stderr, /credential is missing or damaged/);
    assert.equal(fs.existsSync(path.join(f.directory, 'bin')), false);
    assert.equal(fs.readFileSync(path.join(f.runtime, 'backend-token'), 'utf8'), '');
  }
  for (const configVersion of [0,2,'1',true]) assert.throws(()=>validateConfig({...f.config,configVersion}), /Unsupported configuration version/);
});

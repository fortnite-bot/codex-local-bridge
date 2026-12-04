import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig, validateConfig, backendUrl, webUrl } from '../src/config.mjs';

const configuration = changes => ({
  codexPath: process.execPath,
  workspaces: [process.cwd()],
  backendHost: '127.0.0.1', backendPort: 4862,
  webHost: '127.0.0.1', webPort: 4863,
  allowLan: false, allowedHosts: [],
  ...changes
});

test('setup defaults and explicit feature choices retain their values and future settings', () => {
  const config = configuration({ nativeQueueControls: false, nativeServerQueue: true, futureSetting: { value: 'retained' } });
  assert.equal(validateConfig(config), config);
  assert.equal(config.nativeQueueControls, false);
  assert.equal(config.nativeServerQueue, true);
  assert.deepEqual(config.futureSetting, { value: 'retained' });
  assert.equal(backendUrl(config), 'ws://127.0.0.1:4862');
  assert.equal(webUrl(config), 'http://127.0.0.1:4863');
  const ipv6 = validateConfig(configuration({ backendHost: '::1', webHost: '::1' }));
  assert.equal(backendUrl(ipv6), 'ws://[::1]:4862');
  assert.equal(webUrl(ipv6), 'http://[::1]:4863');
});

test('configuration shape and path errors name the setting instead of leaking its value', () => {
  for (const value of [null, [], false, 1, 'private-config-value']) {
    assert.throws(() => validateConfig(value), /JSON object/);
  }
  for (const codexPath of [null, 1, {}, 'relative.exe']) {
    assert.throws(() => validateConfig(configuration({ codexPath })), /absolute codexPath/);
  }
  assert.throws(() => validateConfig(configuration({ codexPath: process.cwd() })), /not a file/);
  const missing = path.join(os.tmpdir(), 'nonexistent-private-config-value', 'codex.exe');
  assert.throws(() => validateConfig(configuration({ codexPath: missing })), error => /executable is missing/.test(error.message) && !error.message.includes(missing));
  for (const workspaces of [null, [], 'private-config-value', {}, [null], ['relative']]) {
    assert.throws(() => validateConfig(configuration({ workspaces })), /workspaces.*array of absolute paths/);
  }
});

test('a textual false cannot enable LAN binding or native queue mutations', () => {
  for (const name of ['allowLan', 'nativeQueueControls', 'nativeServerQueue', 'nativeQueuedDispatch', 'nativeQueueAdmission']) {
    for (const value of ['false', 'true', 0, 1, null]) {
      assert.throws(() => validateConfig(configuration({ [name]: value })), new RegExp(name + ' must be a JSON boolean'));
    }
    assert.doesNotThrow(() => validateConfig(configuration({ [name]: false })));
    assert.doesNotThrow(() => validateConfig(configuration({ [name]: true })));
  }
  assert.throws(() => validateConfig(configuration({ webHost: '0.0.0.0', allowLan: 'false' })), /allowLan must be a JSON boolean/);
  assert.throws(() => validateConfig(configuration({ webHost: '0.0.0.0' })), /allowLan: true/);
  assert.doesNotThrow(() => validateConfig(configuration({ webHost: '0.0.0.0', allowLan: true })));
  assert.throws(() => validateConfig(configuration({ backendHost: '0.0.0.0', allowLan: true })), /transport must remain on loopback/);
});

test('invalid listening settings fail before any service is started', () => {
  for (const webHost of [undefined, '', '  ', 1, {}]) {
    assert.throws(() => validateConfig(configuration({ webHost })), /webHost/);
  }
  for (const name of ['webPort', 'backendPort', 'supervisorPort']) {
    for (const value of [null, '4863', 1023, 65536, 4863.5]) {
      assert.throws(() => validateConfig(configuration({ [name]: value })), new RegExp(name + ' must be an integer'));
    }
  }
  assert.doesNotThrow(() => validateConfig(configuration({ supervisorPort: 4864 })));
});

test('host allowlists accept exact hostnames and reject URLs or wildcard expectations', () => {
  assert.doesNotThrow(() => validateConfig(configuration({ allowedHosts: ['localhost', '127.0.0.1', '[::1]', 'bridge.example.test', 'BRIDGE.EXAMPLE.TEST'] })));
  for (const allowedHosts of [null, 'bridge.example.test', [null], [''], ['*.example.test'], ['bridge.example.test:8443'], ['https://bridge.example.test'], ['bridge.example.test/path'], ['bridge.example.test?query'], ['private-config-value@bridge.example.test']]) {
    assert.throws(() => validateConfig(configuration({ allowedHosts })), error => /allowedHosts must be an array/.test(error.message) && !error.message.includes('private-config-value'));
  }
});

test('public origins are exact HTTPS origins without credential or path ambiguity', () => {
  for (const publicOrigin of [undefined, null, '', 'https://bridge.example.test:8443', 'https://bridge.example.test']) {
    assert.doesNotThrow(() => validateConfig(configuration({ publicOrigin })));
  }
  for (const publicOrigin of [1, {}, 'not-a-url', 'http://bridge.example.test', 'https://bridge.example.test/', 'https://bridge.example.test/path', 'https://bridge.example.test?token=private-config-value', 'https://private-config-value@bridge.example.test', 'https://bridge.example.test#token']) {
    assert.throws(() => validateConfig(configuration({ publicOrigin })), error => /publicOrigin must be an HTTPS origin/.test(error.message) && !error.message.includes('private-config-value'));
  }
});

test('loading reports missing or malformed configuration without echoing private JSON', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-bridge-config-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'config.json');
  assert.throws(() => loadConfig(file), /configuration is missing.*Run setup first/);
  fs.writeFileSync(file, '{"private-config-value":');
  assert.throws(() => loadConfig(file), error => /must contain valid JSON/.test(error.message) && !error.message.includes('private-config-value'));
  fs.writeFileSync(file, '\uFEFF' + JSON.stringify(configuration()));
  assert.deepEqual(loadConfig(file), configuration());
});

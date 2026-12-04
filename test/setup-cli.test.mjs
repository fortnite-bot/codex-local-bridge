import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT } from '../src/config.mjs';

function fixture(t) {
  // Copy only the CLI and its module dependency so a regression cannot alter an
  // existing checkout's runtime or account. No real setup is requested.
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-bridge-setup-cli-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  for (const file of ['scripts/setup.mjs', 'src/config.mjs', 'src/repair-config.mjs']) {
    const target = path.join(directory, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(ROOT, file), target);
  }
  return {
    directory,
    run: args => spawnSync(process.execPath, [path.join(directory, 'scripts/setup.mjs'), ...args], { cwd: directory, encoding: 'utf8', timeout: 10000 })
  };
}

test('setup help is available on every development platform without creating runtime files', t => {
  const { directory, run } = fixture(t);
  for (const flag of ['--help', '-h']) {
    const result = run([flag]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Usage:.*--codex/);
    assert.match(result.stdout, /Existing configuration and tokens are kept/);
    assert.equal(fs.existsSync(path.join(directory, 'runtime')), false);
    assert.equal(fs.existsSync(path.join(directory, 'bin')), false);
  }
});

test('invalid setup options fail before creating configuration or silently choosing a workspace', t => {
  const { directory, run } = fixture(t);
  for (const args of [[], ['--codex'], ['--codex', process.execPath, '--workspace'], ['--codex', process.execPath, '--workspace', ''], ['--codex', process.execPath, '--workspce', 'fixture'], ['--codex', process.execPath, '--codex', process.execPath], ['unexpected-positional'], ['--codex', '']]) {
    const result = run(args);
    assert.equal(result.status, 2, JSON.stringify(args) + ': ' + result.stderr);
    assert.match(result.stderr, /--help/);
    assert.equal(fs.existsSync(path.join(directory, 'runtime')), false);
    assert.equal(fs.existsSync(path.join(directory, 'bin')), false);
  }
});

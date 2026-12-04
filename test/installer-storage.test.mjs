import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

const installer = await fs.readFile('Install-Reliable-Bridge.ps1', 'utf8');
const start = installer.indexOf('function Assert-BridgeStateCopySafe(');
const end = installer.indexOf('# End state migration preflight helper.');
assert.ok(start > 0 && end > start);
const helper = installer.slice(start, end);
const powershell = path.join(
  process.env.SystemRoot || 'C:\\Windows',
  'System32/WindowsPowerShell/v1.0/powershell.exe'
);

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-installer-state-'));
  t.after(async () => {
    const actual = await fs.realpath(root);
    if (
      path.dirname(actual) !== (await fs.realpath(os.tmpdir())) ||
      !path.basename(actual).startsWith('bridge-installer-state-')
    )
      throw Error('Unexpected installer fixture');
    await fs.rm(actual, { recursive: true, force: true });
  });
  const from = path.join(root, 'source-runtime'),
    to = path.join(root, 'target-runtime'),
    script = path.join(root, 'preflight.ps1');
  await fs.mkdir(from);
  await fs.mkdir(to);
  await fs.writeFile(
    script,
    `param([string]$From,[string]$To)\n$ErrorActionPreference='Stop'\n${helper}\nAssert-BridgeStateCopySafe $From $To @('schedules.json','storage-key.dpapi','storage-policy.json') @('uploads','backups','drafts')\n`
  );
  return {
    root,
    from,
    to,
    check: (destination = to) =>
      execFileSync(
        powershell,
        ['-NoProfile', '-NonInteractive', '-File', script, from, destination],
        {
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe']
        }
      )
  };
}

test('installer preflights state before writes and preserves encrypted files and directories', () => {
  const invocation = installer.indexOf('\nAssert-BridgeStateCopySafe ');
  assert.ok(invocation > end);
  assert.ok(invocation < installer.indexOf('\nNew-Item '));
  for (const name of [
    'storage-key.dpapi',
    'storage-policy.json',
    'native-owners.json',
    'scheduled-editor-starts.json',
    'server-private.cblog'
  ])
    assert.ok(installer.slice(0, start).includes(`'${name}'`), name);
  const directories = /\$bridgeDurableDirectories=@\(([^)]+)\)/.exec(installer)?.[1];
  assert.ok(directories);
  for (const name of ['uploads', 'backups', 'drafts'])
    assert.ok(directories.includes("'" + name + "'"), name);
  assert.match(installer, /foreach\(\$bridgeDirectory in \$bridgeDurableDirectories\)/);
  assert.match(installer, /Copy-BridgeFolder \$bridgeFrom \$bridgeTo/);
});

test(
  'installer accepts an empty destination and never changes source state in preflight',
  { skip: process.platform !== 'win32' },
  async (t) => {
    const f = await fixture(t);
    await fs.writeFile(path.join(f.from, 'schedules.json'), 'synthetic ciphertext');
    await fs.writeFile(path.join(f.from, 'storage-key.dpapi'), 'synthetic wrapped key');
    await fs.mkdir(path.join(f.from, 'uploads'));
    await fs.writeFile(path.join(f.from, 'uploads', 'image'), 'synthetic image');
    await fs.mkdir(path.join(f.from, 'backups'));
    await fs.mkdir(path.join(f.from, 'backups', 'generation'));
    await fs.writeFile(path.join(f.from, 'backups', 'generation', 'manifest.json'), '{}');
    f.check();
    assert.deepEqual(await fs.readdir(f.to), []);
    assert.equal(
      await fs.readFile(path.join(f.from, 'uploads', 'image'), 'utf8'),
      'synthetic image'
    );
  }
);

test(
  'installer refuses conflicting keys or destination-only state without overwriting',
  { skip: process.platform !== 'win32' },
  async (t) => {
    const f = await fixture(t);
    await fs.writeFile(path.join(f.from, 'storage-key.dpapi'), 'source key');
    await fs.writeFile(path.join(f.to, 'storage-key.dpapi'), 'different destination key');
    assert.throws(() => f.check());
    assert.equal(
      await fs.readFile(path.join(f.to, 'storage-key.dpapi'), 'utf8'),
      'different destination key'
    );
    await fs.writeFile(path.join(f.to, 'storage-key.dpapi'), 'source key');
    await fs.writeFile(path.join(f.to, 'storage-policy.json'), 'destination-only policy');
    assert.throws(() => f.check());
    assert.equal(
      await fs.readFile(path.join(f.to, 'storage-policy.json'), 'utf8'),
      'destination-only policy'
    );
  }
);

test(
  'installer refuses merging nonempty data directories and permits self-root state',
  { skip: process.platform !== 'win32' },
  async (t) => {
    const f = await fixture(t);
    await fs.mkdir(path.join(f.to, 'backups'));
    await fs.writeFile(path.join(f.to, 'backups', 'existing'), 'retained backup');
    assert.throws(() => f.check());
    assert.equal(
      await fs.readFile(path.join(f.to, 'backups', 'existing'), 'utf8'),
      'retained backup'
    );
    await fs.mkdir(path.join(f.from, 'uploads'));
    await fs.writeFile(path.join(f.from, 'uploads', 'existing'), 'retained photo');
    f.check(f.from);
    assert.equal(
      await fs.readFile(path.join(f.from, 'uploads', 'existing'), 'utf8'),
      'retained photo'
    );
  }
);

test(
  'installer refuses an independent destination draft store and retains its exact bytes',
  { skip: process.platform !== 'win32' },
  async (t) => {
    const f = await fixture(t);
    await fs.mkdir(path.join(f.to, 'drafts'));
    const file = path.join(f.to, 'drafts', 'synthetic.cbe');
    await fs.writeFile(file, 'existing encrypted draft');
    assert.throws(() => f.check());
    assert.equal(await fs.readFile(file, 'utf8'), 'existing encrypted draft');
    assert.deepEqual(await fs.readdir(f.from), []);
  }
);

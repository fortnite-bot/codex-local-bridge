import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import net from 'node:net';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const digest = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

test(
  'compiled Windows cleanup handles long owned paths without weakening retention or traversal checks',
  {
    skip: process.platform !== 'win32' && 'Windows .NET Framework helper acceptance',
    timeout: 30000
  },
  async (t) => {
    const base = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-long-path-'));
    t.after(async () => {
      const actual = await fs.realpath(base),
        parent = await fs.realpath(os.tmpdir());
      assert.equal(path.dirname(actual), parent);
      assert.ok(path.basename(actual).startsWith('bridge-long-path-'));
      await fs.rm(actual, { recursive: true, force: true, maxRetries: 5 });
    });
    const helper = path.join(base, 'cleanup.exe');
    const compiler = path.join(
      process.env.SystemRoot || 'C:\\Windows',
      'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
    );
    await execute(
      compiler,
      [
        '/nologo',
        '/target:exe',
        '/r:System.Web.Extensions.dll',
        '/r:System.Windows.Forms.dll',
        '/r:System.IO.Compression.dll',
        '/r:System.IO.Compression.FileSystem.dll',
        '/r:Microsoft.CSharp.dll',
        '/out:' + helper,
        path.resolve('scripts/BridgeHostTools.cs')
      ],
      { windowsHide: true, timeout: 15000 }
    );
    const outside = path.join(base, 'outside.txt');
    await fs.writeFile(outside, 'Keep unrelated content');
    async function installation(name, deleteData) {
      const root = path.join(base, name),
        data = path.join(root, 'data'),
        id = crypto.randomUUID();
      await fs.mkdir(data, { recursive: true });
      const server = net.createServer();
      await new Promise((done) => server.listen(0, '127.0.0.1', done));
      const port = server.address().port;
      await new Promise((done) => server.close(done));
      await fs.writeFile(
        path.join(data, 'config.json'),
        JSON.stringify({ backendHost: '127.0.0.1', backendPort: port })
      );
      await fs.writeFile(path.join(data, 'lifecycle.json'), JSON.stringify({ desired: 'stopped' }));
      const plan = { format: 1, installationId: id, parents: [], deleteData, files: [] };
      return {
        root,
        data,
        id,
        plan,
        async run() {
          await fs.writeFile(path.join(data, 'removal-plan.json'), JSON.stringify(plan));
          const { stdout } = await execute(helper, ['cleanup', root, id], {
            windowsHide: true,
            timeout: 15000
          });
          return JSON.parse(stdout);
        }
      };
    }
    const retained = await installation('retained', false);
    const relative = ['versions', 'synthetic', ...Array(4).fill('nested-' + 'x'.repeat(65))].join(
      '/'
    );
    const owned = path.join(retained.root, relative, 'owned.txt'),
      changed = path.join(retained.root, relative, 'changed.txt');
    assert.ok(owned.length > 300);
    await fs.mkdir(path.dirname(owned), { recursive: true });
    await fs.writeFile(owned, 'Owned exact bytes');
    await fs.writeFile(changed, 'Changed user bytes');
    retained.plan.files = [
      { name: relative + '/owned.txt', sha256: digest('Owned exact bytes') },
      { name: relative + '/changed.txt', sha256: digest('Original package bytes') }
    ];
    const result = await retained.run();
    assert.equal(result.ok, true);
    assert.equal(result.changedFilesRetained, true);
    await assert.rejects(fs.access(owned), { code: 'ENOENT' });
    assert.equal(await fs.readFile(changed, 'utf8'), 'Changed user bytes');
    assert.equal(await fs.readFile(outside, 'utf8'), 'Keep unrelated content');
    retained.plan.files = [{ name: '../outside.txt', sha256: digest('Keep unrelated content') }];
    await assert.rejects(retained.run());
    assert.equal(await fs.readFile(outside, 'utf8'), 'Keep unrelated content');
    retained.plan.files = [
      {
        name: 'versions/synthetic/..\\..\\..\\outside.txt',
        sha256: digest('Keep unrelated content')
      }
    ];
    await assert.rejects(retained.run());
    assert.equal(await fs.readFile(outside, 'utf8'), 'Keep unrelated content');
    await fs.symlink(base, path.join(retained.root, 'versions', 'synthetic', 'linked'), 'junction');
    retained.plan.files = [
      { name: 'versions/synthetic/linked/outside.txt', sha256: digest('Keep unrelated content') }
    ];
    await assert.rejects(retained.run());
    assert.equal(await fs.readFile(outside, 'utf8'), 'Keep unrelated content');
    const disposable = await installation('explicit-data-removal', true);
    const privateFile = path.join(
      disposable.data,
      ...Array(4).fill('private-' + 'y'.repeat(65)),
      'synthetic.cbe'
    );
    assert.ok(privateFile.length > 300);
    await fs.mkdir(path.dirname(privateFile), { recursive: true });
    await fs.writeFile(privateFile, 'Synthetic fixture only');
    assert.equal((await disposable.run()).retainData, false);
    await assert.rejects(fs.access(disposable.root), { code: 'ENOENT' });
    assert.equal(await fs.readFile(outside, 'utf8'), 'Keep unrelated content');
  }
);

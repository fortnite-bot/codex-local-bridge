import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { buildRelease } from './build-release.mjs';
import { ROOT } from './check-files.mjs';

const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-distribution-'));
try {
  const pkg = JSON.parse(await fs.readFile(path.join(ROOT, 'package.json'), 'utf8'));
  const out = path.join(temporary, 'artifacts'),
    manifest = await buildRelease({ out, tag: 'v' + pkg.version });
  const unpacked = path.join(temporary, 'unpacked');
  await fs.mkdir(unpacked);
  execFileSync('python', ['-m', 'zipfile', '-e', path.join(out, manifest.archive.name), unpacked], {
    stdio: 'pipe'
  });
  const source = path.join(unpacked, 'codex-local-bridge-' + pkg.version),
    npm = process.env.npm_execpath;
  if (!npm) throw Error('Run this check through npm run check:distribution.');
  // Source gates deliberately use Git inventory. An archive has no .git; create
  // a temporary index, without fabricating a commit or importing local history.
  execFileSync('git', ['init', '--quiet'], { cwd: source, stdio: 'pipe' });
  execFileSync('git', ['add', '--all'], { cwd: source, stdio: 'pipe' });
  const run = (args) =>
    execFileSync(process.execPath, [npm, ...args], {
      cwd: source,
      stdio: 'inherit',
      timeout: 180000
    });
  run(['ci', '--ignore-scripts', '--no-audit', '--no-fund']);
  for (const task of ['check:syntax', 'check:docs', 'check:types', 'check:format', 'test'])
    run(['run', task]);
  console.log(
    'Distributed source installed and passed account-free checks outside the original checkout.'
  );
} finally {
  const actual = await fs.realpath(temporary);
  if (
    path.dirname(actual) !== (await fs.realpath(os.tmpdir())) ||
    !path.basename(actual).startsWith('bridge-distribution-')
  )
    throw Error('Unexpected distribution fixture');
  await fs.rm(actual, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

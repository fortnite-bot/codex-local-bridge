import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { ROOT, isMain } from './check-files.mjs';
import { checkRelease } from './check-release.mjs';

export async function buildRelease({ root = ROOT, out = path.join(ROOT, 'dist'), tag } = {}) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  if (git('status', '--porcelain', '--untracked-files=normal'))
    throw Error('Release requires a clean committed source tree.');
  const { errors } = checkRelease(root);
  if (errors.length) throw Error('Source/privacy release checks failed.');
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  if (!/^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/.test(pkg.version) || tag !== 'v' + pkg.version)
    throw Error('Release tag must match the package version.');
  const commit = git('rev-parse', 'HEAD');
  if (!/^[a-f0-9]{40,64}$/.test(commit)) throw Error('Invalid source revision.');
  const changes = (await fs.readFile(path.join(root, 'docs/CHANGELOG.md'), 'utf8'))
      .replace(/\r\n?/g, '\n')
      .split('\n'),
    heading = '## ' + pkg.version,
    start = changes.indexOf(heading);
  if (start < 0) throw Error('Versioned release notes are missing.');
  const end = changes.findIndex((line, index) => index > start && line.startsWith('## ')),
    notes = changes
      .slice(start + 1, end < 0 ? undefined : end)
      .join('\n')
      .trim();
  if (!notes) throw Error('Release notes are empty.');
  const owner = JSON.parse(await fs.readFile(path.join(root, 'editor-owner/package.json'), 'utf8')),
    controls = JSON.parse(
      await fs.readFile(path.join(root, 'editor-owner/controls-package.json'), 'utf8')
    ),
    compatibility = JSON.parse(
      await fs.readFile(path.join(root, 'docs/compatibility-targets.json'), 'utf8')
    );
  out = path.resolve(out);
  await fs.mkdir(out, { recursive: true });
  const archive = `codex-local-bridge-${pkg.version}-source.zip`,
    archivePath = path.join(out, archive);
  const bytes = execFileSync(
    'git',
    ['archive', '--format=zip', '--prefix', `codex-local-bridge-${pkg.version}/`, commit],
    { cwd: root, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, TZ: 'UTC0' } }
  );
  const hash = (value) => crypto.createHash('sha256').update(value).digest('hex');
  const manifest = {
    format: 1,
    version: pkg.version,
    tag,
    sourceCommit: commit,
    sourceDate: git('show', '-s', '--format=%cI', commit),
    distribution: 'source-only',
    node: pkg.engines.node,
    companions: { owner: owner.version, controls: controls.version },
    compatibility,
    archive: { name: archive, sha256: hash(bytes), bytes: bytes.length }
  };
  const manifestBytes = JSON.stringify(manifest, null, 2) + '\n';
  // Refuse existing assets: correction requires a new output directory/version.
  await fs.writeFile(archivePath, bytes, { flag: 'wx' });
  await fs.writeFile(path.join(out, 'release-manifest.json'), manifestBytes, { flag: 'wx' });
  await fs.writeFile(
    path.join(out, 'SHA256SUMS'),
    `${hash(bytes)}  ${archive}\n${hash(manifestBytes)}  release-manifest.json\n`,
    { flag: 'wx' }
  );
  await fs.writeFile(path.join(out, 'release-notes.md'), notes + '\n', { flag: 'wx' });
  return manifest;
}
if (isMain(import.meta.url)) {
  try {
    const args = process.argv.slice(2),
      options = {};
    for (let i = 0; i < args.length; i += 2) {
      if (!['--out', '--tag'].includes(args[i]) || !args[i + 1] || options[args[i]])
        throw Error('Use --tag v<package-version> [--out <new-directory>].');
      options[args[i]] = args[i + 1];
    }
    console.log(
      JSON.stringify(await buildRelease({ out: options['--out'], tag: options['--tag'] }))
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

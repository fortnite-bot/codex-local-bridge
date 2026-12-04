import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { parseArgs } from 'node:util';
import { isMain } from './check-files.mjs';
const hash = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

export async function collectWindowsRelease(from, out) {
  const source = JSON.parse(await fs.readFile(path.join(out, 'release-manifest.json'), 'utf8'));
  const descriptorBytes = await fs.readFile(path.join(from, 'windows-release.json'));
  const windows = JSON.parse(descriptorBytes);
  if (
    windows.format !== 1 ||
    windows.validationOnly !== false ||
    windows.sourceState !== 'committed' ||
    windows.version !== source.version ||
    windows.sourceCommit !== source.sourceCommit ||
    windows.platform !== 'win32' ||
    windows.arch !== 'x64' ||
    windows.signing !== 'unsigned' ||
    !/^[a-f0-9]{64}$/.test(windows.payloadManifestSha256 || '') ||
    windows.installer?.name !== `CodexBridge-${source.version}-win-x64-Setup.exe`
  )
    throw Error('Windows artifact does not match the verified source release.');
  const file = path.join(from, windows.installer.name),
    stat = await fs.lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== windows.installer.bytes)
    throw Error('Invalid Windows installer file.');
  const bytes = await fs.readFile(file);
  if (hash(bytes) !== windows.installer.sha256)
    throw Error('Windows installer integrity mismatch.');
  const sumsFile = path.join(out, 'SHA256SUMS'),
    sums = await fs.readFile(sumsFile, 'utf8');
  if (sums.includes(windows.installer.name) || sums.includes('windows-release.json'))
    throw Error('Windows release assets are already collected.');
  await fs.writeFile(path.join(out, windows.installer.name), bytes, { flag: 'wx' });
  await fs.writeFile(path.join(out, 'windows-release.json'), descriptorBytes, { flag: 'wx' });
  await fs.writeFile(
    sumsFile,
    sums +
      `${hash(bytes)}  ${windows.installer.name}\n${hash(descriptorBytes)}  windows-release.json\n`
  );
  return { version: windows.version, sourceCommit: windows.sourceCommit, signing: windows.signing };
}
if (isMain(import.meta.url)) {
  const { values } = parseArgs({ options: { from: { type: 'string' }, out: { type: 'string' } } });
  if (!values.from || !values.out)
    throw Error('Use --from <artifact-directory> --out <release-directory>.');
  console.log(
    JSON.stringify(await collectWindowsRelease(path.resolve(values.from), path.resolve(values.out)))
  );
}

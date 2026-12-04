import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { ROOT, isMain, sourcePath, projectFiles } from './check-files.mjs';
import { checkRelease } from './check-release.mjs';
import { verifyPayload } from '../src/installation-payload.mjs';

const payloadRootFiles = new Set([
  'package.json',
  'package-lock.json',
  'LICENSE',
  'README.md',
  'SECURITY.md',
  'Open-Bridge-VSCode.ps1',
  'Connect-Phone.ps1'
]);
// A clean Git tree can still contain ignored private files. Copy Git's explicit
// source inventory, never recursively copy repository directories into a release.
export async function copyPayloadSource(root, out, tracked) {
  for (const name of tracked) {
    if (!payloadRootFiles.has(name) && !/^(?:src|public|scripts|docs|editor-owner)\//.test(name))
      continue;
    if (name.includes('\\') || name.split('/').some((part) => part === '..' || part === ''))
      throw Error('Unsafe tracked payload path.');
    const source = sourcePath(root, name),
      target = path.join(out, name);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.copyFile(source, target, fs.constants.COPYFILE_EXCL);
  }
}

// Build payload and self-extracting GUI on the release runner. This build never
// installs software; generic companions are configured only by local setup.
export async function buildWindowsPayload({
  root = ROOT,
  out,
  node = process.execPath,
  python = 'python',
  validationOnly = false
} = {}) {
  if (process.platform !== 'win32' || process.arch !== 'x64')
    throw Error('Windows payload compilation requires a Windows x64 release runner.');
  if (!out || !path.isAbsolute(out)) throw Error('Choose a new absolute payload output directory.');
  const command = (file, args, options = {}) =>
    execFileSync(file, args, {
      cwd: root,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 60000,
      ...options
    }).trim();
  if (!validationOnly && command('git', ['status', '--porcelain', '--untracked-files=normal']))
    throw Error('Windows payloads require clean committed source.');
  if (validationOnly && !path.basename(out).startsWith('codex-bridge-validation-'))
    throw Error('Validation builds require a clearly named isolated output directory.');
  if (!validationOnly && !projectFiles(root).includes('src/phone-access.mjs'))
    throw Error(
      'The core phone-access policy must be integrated before building a distributable installer.'
    );
  if (checkRelease(root).errors.length) throw Error('Source/privacy release checks failed.');
  const revision = command('git', ['rev-parse', 'HEAD']);
  const nodeVersion = command(node, ['--version']);
  if (
    !(validationOnly ? /^v(?:22|24|26)\.\d+\.\d+$/ : /^v(?:22|24)\.\d+\.\d+$/).test(nodeVersion) ||
    (nodeVersion.startsWith('v22.') && Number(nodeVersion.split('.')[1]) < 13)
  )
    throw Error('Use a supported Node 22.13+ or 24 runtime on the release runner.');
  const architecture = command(node, ['-p', 'process.arch']);
  if (architecture !== 'x64') throw Error('The bundled Node runtime must be x64.');
  const packageJSON = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  const lock = JSON.parse(await fs.readFile(path.join(root, 'package-lock.json'), 'utf8'));
  const owner = JSON.parse(await fs.readFile(path.join(root, 'editor-owner/package.json'), 'utf8'));
  const controls = JSON.parse(
    await fs.readFile(path.join(root, 'editor-owner/controls-package.json'), 'utf8')
  );
  const compatibility = JSON.parse(
    await fs.readFile(path.join(root, 'docs/compatibility-targets.json'), 'utf8')
  );
  // Require the official runtime license beside the selected release runtime.
  let nodeLicense,
    nodeLicenseBundled = true;
  try {
    nodeLicense = await fs.readFile(path.join(path.dirname(node), 'LICENSE'));
  } catch (error) {
    if (!validationOnly || error.code !== 'ENOENT')
      throw Error(
        'The selected Node runtime has no bundled LICENSE. Use the official release runtime archive before distribution.'
      );
    nodeLicenseBundled = false;
    nodeLicense = Buffer.from(
      'LOCAL VALIDATION ONLY. The existing runtime license file was unavailable. This artifact must not be distributed; release builds require the official runtime license.'
    );
  }
  await fs.mkdir(out);
  const copy = async (name) => {
    const target = path.join(out, name);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.cp(path.join(root, name), target, {
      recursive: true,
      dereference: true,
      errorOnExist: true,
      force: false
    });
  };
  await copyPayloadSource(
    root,
    out,
    validationOnly
      ? projectFiles(root)
      : command('git', ['ls-files', '-z']).split('\0').filter(Boolean)
  );
  // Include only locked production package trees, never the developer tools.
  for (const [name, metadata] of Object.entries(lock.packages))
    if (name.startsWith('node_modules/') && !metadata.dev) await copy(name);
  await fs.mkdir(path.join(out, 'bin'));
  await fs.copyFile(node, path.join(out, 'bin/node.exe'));
  await fs.writeFile(path.join(out, 'docs/NODE-LICENSE.txt'), nodeLicense);
  const compiler = path.join(
    process.env.WINDIR || 'C:\\Windows',
    'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
  );
  command(compiler, [
    '/nologo',
    '/target:exe',
    '/r:System.Web.Extensions.dll',
    '/out:' + path.join(out, 'bin/codex-bridge.exe'),
    path.join(root, 'scripts/Launcher.cs')
  ]);
  await fs.copyFile(path.join(out, 'bin/codex-bridge.exe'), path.join(out, 'bin/codex-owner.exe'));
  command(compiler, [
    '/nologo',
    '/target:exe',
    '/r:System.Web.Extensions.dll',
    '/r:System.Windows.Forms.dll',
    '/r:System.IO.Compression.dll',
    '/r:System.IO.Compression.FileSystem.dll',
    '/r:Microsoft.CSharp.dll',
    '/out:' + path.join(out, 'bin/bridge-host-tools.exe'),
    path.join(root, 'scripts/BridgeHostTools.cs')
  ]);
  const guiReferences = [
    '/r:System.Web.Extensions.dll',
    '/r:System.Windows.Forms.dll',
    '/r:System.Drawing.dll',
    '/r:System.IO.Compression.dll',
    '/r:System.IO.Compression.FileSystem.dll'
  ];
  command(compiler, [
    '/nologo',
    '/target:winexe',
    ...(validationOnly ? ['/define:BRIDGE_TEST'] : []),
    ...guiReferences,
    '/out:' + path.join(out, 'bin/bridge-app.exe'),
    path.join(root, 'scripts/BridgeSetup.cs')
  ]);

  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'codex-bridge-generic-package-'));
  try {
    await fs.mkdir(path.join(temporary, 'scripts'));
    await fs.copyFile(
      path.join(root, 'scripts/package-owner-extension.py'),
      path.join(temporary, 'scripts/package-owner-extension.py')
    );
    await fs.cp(path.join(out, 'editor-owner'), path.join(temporary, 'editor-owner'), {
      recursive: true
    });
    const companions = path.join(out, 'companions');
    await fs.mkdir(companions);
    for (const [name, version, isControls] of [
      [owner.name, owner.version, false],
      [controls.name, controls.version, true]
    ]) {
      command(python, [
        path.join(temporary, 'scripts/package-owner-extension.py'),
        '--generic',
        '--out',
        companions,
        ...(isControls ? ['--controls'] : [])
      ]);
      await fs.rename(
        path.join(companions, name + '-' + version + '.vsix'),
        path.join(companions, isControls ? 'controls.vsix' : 'owner.vsix')
      );
    }
  } finally {
    if (
      path.dirname(temporary) !== os.tmpdir() ||
      !path.basename(temporary).startsWith('codex-bridge-generic-package-')
    )
      throw Error('Unexpected package staging directory.');
    await fs.rm(temporary, { recursive: true, force: true });
  }
  const hash = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
  const files = [];
  async function visit(prefix = '') {
    for (const entry of await fs.readdir(path.join(out, prefix), { withFileTypes: true })) {
      const name = prefix + entry.name;
      if (entry.isSymbolicLink()) throw Error('Linked runtime payload entries are unsupported.');
      if (entry.isDirectory()) await visit(name + '/');
      else {
        const bytes = await fs.readFile(path.join(out, name));
        files.push({ name, bytes: bytes.length, sha256: hash(bytes) });
      }
    }
  }
  await visit();
  files.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const manifest = {
    format: 1,
    version: packageJSON.version,
    sourceCommit: revision,
    distribution: 'windows-runtime',
    platform: 'win32',
    arch: 'x64',
    node: nodeVersion,
    signing: 'unsigned',
    requirements: {
      windowsTargets: ['10-x64', '11-x64'],
      dotnetFramework: '4.8',
      editorAndCodex: 'separate-installation',
      graphicalSetup: 'native-seven-step-wizard',
      cleanMachineVerified: false,
      nodeLicenseBundled
    },
    validationOnly,
    sourceState: validationOnly ? 'uncommitted-validation' : 'committed',
    dataSchema: 1,
    companions: {
      owner: owner.version,
      controls: controls.version,
      configuration: 'unconfigured-template'
    },
    compatibility,
    files
  };
  const bytes = JSON.stringify(manifest, null, 2) + '\n';
  await fs.writeFile(path.join(out, 'payload-manifest.json'), bytes, { flag: 'wx' });
  await verifyPayload(out, hash(bytes));
  // Target users receive one self-extracting .NET GUI executable. ZIP creation,
  // Python companion packaging and compilation occur only on the build runner.
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-installer-build-'));
  const installer = path.join(
    path.dirname(out),
    'CodexBridge-' +
      packageJSON.version +
      (validationOnly ? '-validation' : '') +
      '-win-x64-Setup.exe'
  );
  try {
    const zip = path.join(scratch, 'payload.zip');
    const zipProgram =
      "import pathlib,zipfile,sys; root=pathlib.Path(sys.argv[1]); z=zipfile.ZipFile(sys.argv[2],'x',zipfile.ZIP_DEFLATED); [(z.write(p,p.relative_to(root).as_posix())) for p in sorted(root.rglob('*')) if p.is_file()]; z.close()";
    command(python, ['-c', zipProgram, out, zip], { timeout: 120000 });
    const zipHash = hash(await fs.readFile(zip)),
      zipDigest = path.join(scratch, 'payload.sha256'),
      manifestDigest = path.join(scratch, 'manifest.sha256');
    await fs.writeFile(zipDigest, zipHash);
    await fs.writeFile(manifestDigest, hash(bytes));
    command(compiler, [
      '/nologo',
      '/target:winexe',
      ...(validationOnly ? ['/define:BRIDGE_TEST'] : []),
      ...guiReferences,
      '/resource:' + zip + ',bridge.payload.zip',
      '/resource:' + zipDigest + ',bridge.payload.sha256',
      '/resource:' + manifestDigest + ',bridge.manifest.sha256',
      '/out:' + installer,
      path.join(root, 'scripts/BridgeSetup.cs')
    ]);
  } finally {
    if (
      path.dirname(scratch) !== os.tmpdir() ||
      !path.basename(scratch).startsWith('bridge-installer-build-')
    )
      throw Error('Unexpected installer staging directory.');
    await fs.rm(scratch, { recursive: true, force: true });
  }
  const installerBytes = await fs.readFile(installer),
    descriptor = {
      format: 1,
      version: manifest.version,
      sourceCommit: revision,
      sourceState: manifest.sourceState,
      validationOnly,
      platform: 'win32',
      arch: 'x64',
      signing: 'unsigned',
      requirements: manifest.requirements,
      installer: {
        name: path.basename(installer),
        sha256: hash(installerBytes),
        bytes: installerBytes.length
      },
      payloadManifestSha256: hash(bytes)
    };
  await fs.writeFile(
    path.join(path.dirname(out), 'windows-release.json'),
    JSON.stringify(descriptor, null, 2) + '\n',
    { flag: 'wx' }
  );
  return {
    version: manifest.version,
    manifestSha256: hash(bytes),
    distribution: manifest.distribution,
    installer,
    signing: manifest.signing
  };
}
if (isMain(import.meta.url))
  try {
    const { values } = parseArgs({
      options: { out: { type: 'string' }, validation: { type: 'boolean' } }
    });
    console.log(
      JSON.stringify(
        await buildWindowsPayload({
          out: values.out && path.resolve(values.out),
          validationOnly: values.validation === true
        })
      )
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }

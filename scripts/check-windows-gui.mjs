import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify, parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { verifyPayload } from '../src/installation-payload.mjs';
const execute = promisify(execFile);
const { values } = parseArgs({
  options: { bundle: { type: 'string' }, output: { type: 'string' } }
});
if (process.platform !== 'win32' || !path.isAbsolute(values.bundle || ''))
  throw Error('Use Windows with --bundle pointing to a built isolated payload.');
const bundle = values.bundle;
const bytes = await fs.readFile(path.join(bundle, 'payload-manifest.json'));
const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
await verifyPayload(bundle, sha256);
const output = values.output
  ? path.resolve(values.output)
  : await fs.mkdtemp(path.join(os.tmpdir(), 'bridge-winforms-render-'));
if (values.output) await fs.mkdir(output);
await fs.writeFile(path.join(output, '.bridge-gui-fixture'), 'synthetic-only\n', { flag: 'wx' });
const workspace = path.join(output, 'Synthetic workspace é');
await fs.mkdir(workspace);
const fixture = path.join(output, 'synthetic-gui.json');
await fs.writeFile(
  fixture,
  JSON.stringify({
    fixture: true,
    root: path.join(output, 'Synthetic installation'),
    workspace,
    bundle,
    sha256
  })
);
const gui = path.join(output, 'BridgeSetup-fixture.exe');
const compiler = path.join(
  process.env.SystemRoot || 'C:\\Windows',
  'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
);
const source = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'BridgeSetup.cs');
await execute(
  compiler,
  [
    '/nologo',
    '/target:winexe',
    '/define:BRIDGE_TEST',
    '/r:System.Web.Extensions.dll',
    '/r:System.Windows.Forms.dll',
    '/r:System.Drawing.dll',
    '/r:System.IO.Compression.dll',
    '/r:System.IO.Compression.FileSystem.dll',
    '/out:' + gui,
    source
  ],
  { windowsHide: true, timeout: 30000 }
);
await execute(gui, ['--self-test', fixture, output], {
  windowsHide: true,
  timeout: 90000,
  env: { ...process.env, PATH: path.join(bundle, 'bin') }
});
const report = JSON.parse(await fs.readFile(path.join(output, 'self-test.json'), 'utf8'));
if (
  report.passed !== true ||
  report.synthetic !== true ||
  report.interactiveWindowsAcceptance !== false ||
  report.physicalPhoneAcceptance !== false
)
  throw Error('The in-process WinForms fixture did not pass.');
console.log(
  JSON.stringify({ ...report, rendering: 'DrawToBitmap/internal-fixture-controller', output })
);

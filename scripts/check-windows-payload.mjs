import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { verifyPayload } from '../src/installation-payload.mjs';

const bundle = process.argv[2];
if (!bundle || !path.isAbsolute(bundle))
  throw Error('Pass the absolute built Windows payload directory.');
const bytes = await fs.readFile(path.join(bundle, 'payload-manifest.json'));
const manifest = await verifyPayload(
  bundle,
  crypto.createHash('sha256').update(bytes).digest('hex')
);
if (manifest.distribution !== 'windows-runtime')
  throw Error('A Windows runtime payload is required.');
const node = path.join(bundle, 'bin/node.exe');
// Deliberately omit npm, Python, Git and compiler paths. Never start a backend.
const env = {
  SystemRoot: process.env.SystemRoot,
  PATH: path.dirname(node),
  TEMP: process.env.TEMP,
  TMP: process.env.TMP
};
const run = (args) =>
  execFileSync(node, args, {
    cwd: bundle,
    env,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 15000
  }).trim();
if (run(['--version']) !== manifest.node)
  throw Error('Packaged Node version does not match the manifest.');
run(['--check', 'src/server.mjs']);
run([
  '--input-type=module',
  '-e',
  "await Promise.all(['ws','qrcode','acorn','@bufbuild/protobuf','@js-temporal/polyfill'].map(name=>import(name))); console.log('Production imports ready');"
]);
console.log(
  'Verified bundled Node, production imports, source syntax and file integrity with developer tools absent from PATH. No installer, clean-machine, editor or phone acceptance is implied.'
);

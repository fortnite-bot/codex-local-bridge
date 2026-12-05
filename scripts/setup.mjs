import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { ROOT, RUNTIME, checkExistingCredentials } from '../src/config.mjs';
import {repairCodex} from '../src/repair-config.mjs';

const args = process.argv.slice(2);
let options;
try {
  options = parseArgs({ args, options: { codex: { type: 'string' }, workspace: { type: 'string' }, 'repair-codex': {type:'boolean'}, help: { type: 'boolean', short: 'h' } }, tokens: true });
  const names = options.tokens.filter(token => token.kind === 'option').map(token => token.name);
  if (new Set(names).size !== names.length) throw new Error('Duplicate option');
} catch {
  console.error('Invalid setup arguments. Use node scripts/setup.mjs --help.');
  process.exit(2);
}
if (options.values.help) {
  console.log(`Usage: node scripts/setup.mjs --codex <path> [--workspace <path>]

Configure the Windows bridge using an existing Codex executable and workspace.
  --codex       Required path to the installed codex.exe file.
  --workspace   Existing directory; defaults to the source directory's parent.
  --repair-codex Update only the active configuration's Codex path; no compilation.
  --help, -h    Show help without configuring or starting anything.

Setup creates private runtime configuration and random tokens, applies a Windows
ACL, and compiles the local launcher. Existing configuration and tokens are kept.
It does not sign in, submit prompts, or start the backend. See README.md and
docs/CONFIGURATION.md before configuring an installation.`);
  process.exit(0);
}
if (!options.values.codex?.trim() || (options.values.workspace !== undefined && !options.values.workspace.trim())) {
  console.error('Provide --codex and a non-empty value for each supplied path. Use node scripts/setup.mjs --help.');
  process.exit(2);
}
if (options.values['repair-codex']) {
  if (options.values.workspace !== undefined) { console.error('Executable repair does not change workspaces. Omit --workspace.'); process.exit(2); }
  repairCodex(ROOT, options.values.codex);
  console.log('Updated the active Codex executable path. Other settings and credentials were retained. Active sessions were not restarted.');
  process.exit(0);
}
if(process.platform!=='win32')throw new Error('Setup is supported on Windows only.');
const codexPath = options.values.codex;
const workspace = options.values.workspace ?? path.dirname(ROOT);
if (!fs.existsSync(codexPath) || !fs.statSync(codexPath).isFile()) throw new Error('Pass --codex with the installed codex.exe file path.');
if (!fs.existsSync(workspace) || !fs.statSync(workspace).isDirectory()) throw new Error('Workspace directory does not exist.');
checkExistingCredentials(RUNTIME);
fs.mkdirSync(RUNTIME, { recursive: true }); fs.mkdirSync(path.join(ROOT, 'bin'), { recursive: true });
const identity=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command','[Security.Principal.WindowsIdentity]::GetCurrent().User.Value'],{encoding:'utf8',windowsHide:true});
const sid=identity.stdout?.trim();
if(identity.status!==0 || !/^S-1-5-[0-9-]+$/.test(sid))throw new Error('Could not determine the current Windows identity.');
const acl=spawnSync('icacls.exe',[RUNTIME,'/inheritance:r','/grant:r',`*${sid}:(OI)(CI)F`,'*S-1-5-18:(OI)(CI)F'],{encoding:'utf8',windowsHide:true});
if(acl.status!==0)throw new Error('Could not protect runtime data. Setup stopped before generating credentials.');
for (const name of ['backend-token', 'access-token']) {
  const file = path.join(RUNTIME, name);
  if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(32).toString('base64url'), { flag: 'wx', mode: 0o600 });
}
const configFile = path.join(RUNTIME, 'config.json');
if (!fs.existsSync(configFile)) fs.writeFileSync(configFile, JSON.stringify({
  codexPath: path.resolve(codexPath), workspaces: [path.resolve(workspace)],
  backendHost: '127.0.0.1', backendPort: 4862,
  webHost: '127.0.0.1', webPort: 4863, allowLan: false, allowedHosts: []
}, null, 2), { mode: 0o600 });
const compiler = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
fs.writeFileSync(path.join(ROOT, 'bin/launcher.json'), JSON.stringify({ node: process.execPath, script: path.join(ROOT, 'src/proxy.mjs') }));
const compiled = spawnSync(compiler, ['/nologo', '/target:exe', '/r:System.Web.Extensions.dll', `/out:${path.join(ROOT, 'bin/codex-bridge.exe')}`, path.join(ROOT, 'scripts/Launcher.cs')], { encoding: 'utf8', windowsHide: true });
if (compiled.status !== 0) throw new Error(compiled.stderr + compiled.stdout);
const userDir = path.join(RUNTIME, 'vscode-data/User'); fs.mkdirSync(userDir, { recursive: true });
const settings = {
  'chatgpt.cliExecutable': path.join(ROOT, 'bin/codex-bridge.exe'),
  'chatgpt.openOnStartup': true, 'chatgpt.followUpQueueMode': 'steer',
  'window.title': '${dirty}${activeEditorShort}${separator}Codex Phone Control${separator}${appName}',
  'workbench.startupEditor': 'none', 'telemetry.telemetryLevel': 'off',
  'extensions.autoUpdate': false, 'update.mode': 'none'
};
if (!fs.existsSync(path.join(userDir, 'settings.json'))) fs.writeFileSync(path.join(userDir, 'settings.json'), JSON.stringify(settings, null, 2));
console.log('Configured local backend, private access files, and VS Code transport adapter.');
console.log('Your existing VS Code configuration was not changed.');

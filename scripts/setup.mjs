import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { ROOT, RUNTIME } from '../src/config.mjs';

const args = process.argv.slice(2);
if(process.platform!=='win32')throw new Error('Setup is supported on Windows only.');
function option(name) { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; }
const codexPath = option('--codex');
const workspace = option('--workspace') || path.dirname(ROOT);
if (!codexPath || !fs.existsSync(codexPath)) throw new Error('Pass --codex with the installed codex.exe path.');
if (!fs.statSync(workspace).isDirectory()) throw new Error('Workspace directory does not exist.');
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
  'window.title': '${dirty}${activeEditorShort}${separator}Codex Bridge${separator}${appName}',
  'workbench.startupEditor': 'none', 'telemetry.telemetryLevel': 'off',
  'extensions.autoUpdate': false, 'update.mode': 'none'
};
if (!fs.existsSync(path.join(userDir, 'settings.json'))) fs.writeFileSync(path.join(userDir, 'settings.json'), JSON.stringify(settings, null, 2));
console.log('Configured local backend, private access files, and VS Code transport adapter.');
console.log('Your existing VS Code configuration was not changed.');

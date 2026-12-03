import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ROOT, RUNTIME, backendUrl, safeEnv, delay } from './config.mjs';
import { RpcClient } from './rpc.mjs';

function alive(pid) { try { process.kill(pid, 0); return true; } catch { return false; } }
async function ownsBackend(pid,c){
  if(!Number.isSafeInteger(pid)||!alive(pid))return false;
  if(process.platform!=='win32')return true;
  try{
    const inspection=await promisify(execFile)(path.join(process.env.SystemRoot||'C:\\Windows','System32/WindowsPowerShell/v1.0/powershell.exe'),['-NoProfile','-NonInteractive','-File',path.join(ROOT,'scripts/Test-Codex-Process.ps1'),'-BridgeProcessId',String(pid),'-ExpectedListen',backendUrl(c)],{windowsHide:true,env:safeEnv(),timeout:10000});
    return JSON.parse(inspection.stdout).owned;
  }catch{return true;} // Uncertain identity never justifies replacing a live engine.
}

export async function connectBackend(c, token, { timeout = 90000, runtimeDir=RUNTIME } = {}) {
  const rpc = new RpcClient(backendUrl(c), token);
  const statePath = path.join(runtimeDir, 'backend.json');
  let state;
  try { state = JSON.parse(fs.readFileSync(statePath, 'utf8')); } catch {}
  try { await rpc.connect(2500); return { rpc, reused: true, pid: state?.pid, startedAt:state?.startedAt }; } catch { rpc.close(); }
  let child;
  if (!await ownsBackend(state?.pid,c)) {
    const log = fs.openSync(path.join(runtimeDir, 'backend.log'), 'a', 0o600);
    child = spawn(c.codexPath, [
      '-c', 'features.code_mode_host=true', '-c', 'features.windows_sandbox_service=true',
      'app-server', '--listen', backendUrl(c), '--ws-auth', 'capability-token',
      '--ws-token-file', path.join(runtimeDir, 'backend-token')
    ], { cwd:fs.existsSync(c.workspaces[0])?c.workspaces[0]:ROOT, env: safeEnv(), windowsHide: true, detached: true, stdio: ['ignore', log, log] });
    fs.closeSync(log);
    await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
    state = { pid: child.pid, startedAt: new Date().toISOString(), codexPath: c.codexPath, url: backendUrl(c) };
    fs.writeFileSync(statePath, JSON.stringify(state, null, 2), { mode: 0o600 });
    child.unref();
  }
  const until = Date.now() + timeout;
  let last;
  while (Date.now() < until) {
    try { await rpc.connect(5000); return { rpc, reused: !child, pid: state.pid, startedAt:state.startedAt }; }
    catch (e) { last = e; rpc.close(); }
    if (!alive(state.pid)) throw new Error(`The bridge's Codex backend exited. See runtime/backend.log. ${last?.message || ''}`);
    await delay(500);
  }
  throw new Error(`The existing backend process ${state.pid} is still present but not ready. It was not restarted. ${last?.message || ''}`);
}

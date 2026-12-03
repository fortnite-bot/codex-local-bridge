// VS Code stdio <-> authenticated WebSocket adapter. Working native methods
// remain transparent; unsupported item history uses full native turn pages.
// Every proxy gets its own connection to the SAME app-server process.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
import crypto from 'node:crypto';
import {ItemHistory} from './item-history.mjs';
import { ROOT, RUNTIME, loadConfig, secrets, backendUrl, webUrl, safeEnv, delay } from './config.mjs';

const config = loadConfig();
const args = process.argv.slice(2);
const serverAt = args.indexOf('app-server');
const subcommands = new Set(['daemon', 'proxy', 'generate-ts', 'generate-json-schema', 'help']);
if (serverAt < 0 || subcommands.has(args[serverAt + 1])) {
  const child = spawn(config.codexPath, args, { stdio: 'inherit', windowsHide: true, env: safeEnv() });
  child.on('error', e => { process.stderr.write(e.message + '\n'); process.exitCode = 1; });
  child.on('exit', (code) => { process.exitCode = code ?? 1; });
} else {
  try { await fetch(webUrl(config) + '/healthz', { signal: AbortSignal.timeout(1000) }); }
  catch {
    const out = fs.openSync(path.join(RUNTIME, 'bridge.log'), 'a', 0o600);
    const child = spawn(process.execPath, [path.join(ROOT, 'src/server.mjs')], {
      cwd: ROOT, env: safeEnv(), windowsHide: true, detached: true, stdio: ['ignore', out, out]
    });
    child.on('error', e => process.stderr.write(`Could not start bridge: ${e.message}\n`));
    child.unref(); fs.closeSync(out);
  }
  const { backendToken } = secrets();
  let ws;
  const until = Date.now() + 120000;
  while (Date.now() < until) {
    try {
      ws = new WebSocket(backendUrl(config), { headers: { Authorization: `Bearer ${backendToken}` }, handshakeTimeout: 5000, perMessageDeflate: false, maxPayload: 64 * 1024 * 1024 });
      await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
      break;
    } catch { ws?.terminate(); ws = null; await delay(500); }
  }
  if (!ws) { process.stderr.write('Local bridge backend unavailable. Check runtime/bridge.log.\n'); process.exit(1); }
  const pending=new Map(),prefix='bridge_history_'+crypto.randomUUID()+'_';let sequence=0;
  const history=new ItemHistory({epoch:1,request(method,params){
    const id=prefix+(++sequence);
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{pending.delete(id);reject(Error('Native history request timed out'));},30000);
      pending.set(id,{resolve,reject,timer});
      ws.send(JSON.stringify({id,method,params}),error=>{if(error){clearTimeout(timer);pending.delete(id);reject(error);}});
    });
  }});
  const write=message=>{if(!process.stdout.write(JSON.stringify(message)+'\n'))ws.pause();};
  const lines = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  lines.on('line', line => {
    if(!line.trim())return;
    let message;try{message=JSON.parse(line);}catch{}
    if(message?.method==='thread/items/list'&&message.id!==undefined){
      history.list(message.params).then(result=>write({id:message.id,result}),error=>write({id:message.id,error:{code:Number.isInteger(error.code)?error.code:-32603,message:error.message,...(error.data?{data:error.data}:{})}}));
    }else ws.send(line);
  });
  ws.on('message', (data) => {
    let message;try{message=JSON.parse(data.toString());}catch{}
    const request=message?.method?null:pending.get(message?.id);
    if(request){pending.delete(message.id);clearTimeout(request.timer);if(message.error)request.reject(Object.assign(Error(message.error.message),message.error));else request.resolve(message.result);return;}
    if (!process.stdout.write(data.toString() + '\n')) ws.pause();
  });
  process.stdout.on('drain', () => ws.resume());
  ws.on('error', e => process.stderr.write(`Bridge transport: ${e.message}\n`));
  ws.on('close', () => { for(const request of pending.values()){clearTimeout(request.timer);request.reject(Error('Native history connection closed'));}pending.clear();lines.close(); process.stdin.destroy(); });
  lines.on('close', () => ws.close());
  // Closing an IDE window closes this transport only, never the shared backend.
}

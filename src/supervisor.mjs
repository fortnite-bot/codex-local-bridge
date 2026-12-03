import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import crypto from 'node:crypto';
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {ROOT,RUNTIME,loadConfig,webUrl,safeEnv,delay} from './config.mjs';

const execute=promisify(execFile),config=loadConfig();
const identity=crypto.createHash('sha256').update(ROOT.toLowerCase()).digest('hex').slice(0,16);
const powershell=path.join(process.env.SystemRoot||'C:\\Windows','System32/WindowsPowerShell/v1.0/powershell.exe');
const tailscale=path.join(process.env.ProgramFiles||'C:\\Program Files','Tailscale/tailscale.exe');
const state={pid:process.pid,startedAt:new Date().toISOString(),state:'starting',webRecoveries:0,tailscale:'checking'};
let failures=0,spawnedAt=0,lastTailCheck=0,stopped=false;
let healthRequest, streamHealthy=false, wakeWaiter, wakePending=false, lastSaved;
function wake() { wakePending=true; wakeWaiter?.(); }
async function waitForActivity(ms) {
  if (!wakePending) await new Promise(resolve=>{
    const timer=setTimeout(done,ms);
    function done(){clearTimeout(timer);wakeWaiter=null;resolve();}
    wakeWaiter=done;
  });
  wakePending=false;
}
function followHealth() {
  if (healthRequest || stopped) return;
  const request=http.get(webUrl(config)+'/healthz',{headers:{Accept:'application/x-ndjson'}},res=>{
    if (res.statusCode!==200 || res.headers['x-bridge-installation']!==identity) {res.destroy();return;}
    streamHealthy=true;state.monitor='streaming';wake();
    res.on('error',()=>request.destroy());
    res.resume();
  });
  healthRequest=request;
  request.setTimeout(15000,()=>request.destroy());
  request.on('error',()=>{});
  request.on('close',()=>{
    healthRequest=null;
    if(streamHealthy){streamHealthy=false;state.monitor='reconnecting';wake();}
  });
}
function rotate(file){if(fs.existsSync(file)&&fs.statSync(file).size>2*1024*1024){const previous=file+'.previous';if(fs.existsSync(previous))fs.unlinkSync(previous);fs.renameSync(file,previous);}}
function log(event){const file=path.join(RUNTIME,'supervisor.log');rotate(file);fs.appendFileSync(file,`${new Date().toISOString()} ${event}\n`);}
function save(){const value=JSON.stringify(state);if(value===lastSaved)return;const file=path.join(RUNTIME,'supervisor.json'),temp=file+'.tmp';fs.writeFileSync(temp,value);fs.renameSync(temp,file);lastSaved=value;}
async function run(command,args,timeout=10000){return execute(command,args,{windowsHide:true,env:safeEnv(),timeout,maxBuffer:1024*1024});}
async function portBusy(){return new Promise(resolve=>{const socket=net.connect(config.webPort,config.webHost);socket.setTimeout(1000);let done=false;const finish=value=>{if(done)return;done=true;socket.destroy();resolve(value);};socket.on('connect',()=>finish(true));socket.on('error',()=>finish(false));socket.on('timeout',()=>finish(true));});}
async function checkWeb(){
  try{
    const health=await fetch(webUrl(config)+'/healthz',{signal:AbortSignal.timeout(3000)}).then(r=>r.json());
    if(health.ok&&health.app==='codex_local_bridge'&&health.installation===identity){failures=0;state.state='ready';followHealth();return;}
    if(health.ok){state.state='port_conflict';return;}
  }catch{}
  state.state='recovering';if(++failures<3||Date.now()-spawnedAt<20000)return;
  let maintenance;try{maintenance=JSON.parse(fs.readFileSync(path.join(RUNTIME,'maintenance.json'),'utf8'));}catch{}
  if(Number(maintenance?.expiresAt)>Date.now()){state.state='updating';return;}
  let bridge;try{bridge=JSON.parse(fs.readFileSync(path.join(RUNTIME,'bridge.json'),'utf8'));}catch{}
  if(Number.isSafeInteger(bridge?.pid)){
    const inspection=await run(powershell,['-NoProfile','-NonInteractive','-File',path.join(ROOT,'scripts/Test-Bridge-Process.ps1'),'-BridgeProcessId',String(bridge.pid),'-ExpectedScript',path.join(ROOT,'src/server.mjs'),'-ExpectedNode',process.execPath]);
    const processState=JSON.parse(inspection.stdout);
    if(processState.owned){process.kill(bridge.pid);await delay(400);}
  }
  if(await portBusy()){state.state='port_conflict';return;}
  const outFile=path.join(RUNTIME,'web.log');rotate(outFile);const out=fs.openSync(outFile,'a');
  const child=spawn(process.execPath,[path.join(ROOT,'src/server.mjs')],{cwd:ROOT,windowsHide:true,detached:true,env:safeEnv(),stdio:['ignore',out,out]});
  child.on('error',()=>log('Web start failed; will retry.'));child.unref();fs.closeSync(out);
  spawnedAt=Date.now();failures=0;state.webRecoveries++;state.lastWebRecoveryAt=new Date().toISOString();log('Started the web interface; existing Codex engine retained.');
}
async function checkTailscale(){
  if(!config.publicOrigin||!fs.existsSync(tailscale))return;
  const origin=new URL(config.publicOrigin);if(!origin.hostname.endsWith('.ts.net'))return;
  const status=JSON.parse((await run(tailscale,['status','--json'])).stdout);state.tailscale=status.BackendState;
  if(status.BackendState==='Stopped'){await run(tailscale,['up']);state.tailscale='reconnecting';}
  if(!['Running','Stopped'].includes(status.BackendState))return;
  const serve=JSON.parse((await run(tailscale,['serve','status','--json'])).stdout);
  const host=origin.host,port=origin.port||'443',target=webUrl(config);
  const handler=serve.Web?.[host]?.Handlers?.['/'];
  if(handler?.Proxy===target)return;
  if(handler||(serve.TCP?.[port]&&!serve.TCP[port].HTTPS)){state.tailscale='route_conflict';return;}
  await run(tailscale,['serve','--bg','--https='+port,target]);log('Restored the existing private HTTPS route.');
}
const singleton=http.createServer((req,res)=>{res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({app:'codex_bridge_supervisor',ok:true}));});
const listening=await new Promise(resolve=>{singleton.once('error',()=>resolve(false));singleton.listen(config.supervisorPort||4864,'127.0.0.1',()=>resolve(true));});
if(listening){
  log('Background recovery started.');
  for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{stopped=true;healthRequest?.destroy();wake();singleton.close();});
  while(!stopped){
    try{if(!streamHealthy)await checkWeb();}catch(e){state.state='recovering';log('Web recovery will retry: '+(e.code||e.name));}
    if(Date.now()-lastTailCheck>=60000){lastTailCheck=Date.now();try{await checkTailscale();}catch{state.tailscale='reconnecting';}}
    save();if(!stopped)await waitForActivity(streamHealthy ? Math.max(1,60000-(Date.now()-lastTailCheck)) : 2000);
  }
}

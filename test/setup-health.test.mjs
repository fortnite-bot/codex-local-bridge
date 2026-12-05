import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import crypto from 'node:crypto';
import { once } from 'node:events';
import { createInstallation, readInstallation } from '../src/installation-payload.mjs';
import { atomicJson, setLifecycle } from '../src/install-files.mjs';
import { SetupOperations } from '../src/setup-operations.mjs';
import { readSetupState } from '../src/setup-read.mjs';
import { healthReport } from '../src/health-report.mjs';

const privateMarker = 'synthetic_private_value_do_not_export';
function usage() {
  return { categories: Object.fromEntries(['uploads','backups','diagnostics','state','other'].map(name=>[name,{bytes:name==='state'?2048:0,files:name==='state'?2:0,budgetBytes:1024,overBudget:name==='state',path:privateMarker}])), totalBytes:2048, incomplete:true, skipped:2, inspectedAt:'2025-01-02T03:04:05.000Z', path:privateMarker };
}
async function fixture(t) {
  const base=await fs.mkdtemp(path.join(os.tmpdir(),'bridge-setup-health-')), root=path.join(base,'installation');
  await createInstallation(root);
  let handler=(_req,res)=>{res.writeHead(404);res.end('{}');};
  const requests=[],server=http.createServer((req,res)=>{requests.push({method:req.method,target:req.url,authorization:req.headers.authorization,origin:req.headers.origin});handler(req,res);});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));const real=await fs.realpath(base);assert.equal(path.dirname(real).toLowerCase(),(await fs.realpath(os.tmpdir())).toLowerCase());assert.ok(path.basename(real).startsWith('bridge-setup-health-'));await fs.rm(real,{recursive:true,force:true});});
  const token='AB'.repeat(32), data=path.join(root,'data'), config={codexPath:path.join(base,'synthetic.exe'),workspaces:[base],backendHost:'127.0.0.1',backendPort:4862,webHost:'127.0.0.1',webPort:server.address().port};
  await fs.writeFile(config.codexPath,'synthetic; never executed');await atomicJson(path.join(data,'config.json'),config);await fs.writeFile(path.join(data,'access-token'),token+'\r\n');
  await setLifecycle(root,'running');
  const state=await readInstallation(root), bytes=Buffer.from(JSON.stringify({version:'1.2.0'})), record={id:'synthetic-1.2.0',manifest:crypto.createHash('sha256').update(bytes).digest('hex')};
  await fs.mkdir(path.join(root,'versions',record.id));await fs.writeFile(path.join(root,'versions',record.id,'payload-manifest.json'),bytes);await atomicJson(path.join(root,'installation.json'),{...state,active:record});
  return {root,data,token,requests,config,serve(fn){handler=fn;},operations:new SetupOperations({root,port:{},phonePolicy:{available(){return false;}}})};
}
const json=(res,value,status=200)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(value));};

test('doctor consumes the actual metadata GET, separates installed/running versions and never exports private fields',async t=>{
  const f=await fixture(t), before=await Promise.all(['config.json','access-token','lifecycle.json'].map(name=>fs.readFile(path.join(f.data,name))));
  f.serve((req,res)=>json(res,req.url==='/api/storage'?usage():{versions:{installed:'1.1.0',running:'1.1.0',node:26},components:{web:{state:'ready',code:'web_ready',message:privateMarker},backend:{state:'unavailable',code:'backend_auth'}},path:privateMarker}));
  const report=await f.operations.health();
  assert.equal(report.versions.installed,'1.2.0');assert.equal(report.versions.running,'1.1.0');assert.equal(report.versions.node,null);
  assert.equal(report.storage.totalBytes,2048);assert.equal(report.storage.categories.state.overBudget,true);assert.equal(report.storage.incomplete,true);assert.equal(report.storage.skipped,2);assert.equal(report.storage.inspectedAt,'2025-01-02T03:04:05.000Z');assert.equal(report.components.backend.code,'backend_auth');
  assert.equal(JSON.stringify(report).includes(privateMarker),false);assert.equal(JSON.stringify(report).includes(f.root),false);
  assert.deepEqual(f.requests.map(row=>row.target).sort(),['/api/health','/api/storage']);assert.ok(f.requests.every(row=>row.method==='GET'&&row.authorization==='Bearer '+f.token&&row.origin==='http://127.0.0.1:'+f.config.webPort));
  assert.deepEqual(await Promise.all(['config.json','access-token','lifecycle.json'].map(name=>fs.readFile(path.join(f.data,name)))),before);
});

test('missing health and invalid or unavailable storage remain independent and never become a zero-byte report',async t=>{
  const f=await fixture(t);f.serve((req,res)=>req.url==='/api/storage'?json(res,usage()):json(res,{},404));
  let report=await f.operations.health();assert.equal(report.components.web.code,'web_unreachable');assert.equal(report.storage.totalBytes,2048);
  f.serve((req,res)=>req.url==='/api/storage'?json(res,{...usage(),totalBytes:0}):json(res,{components:{web:{state:'ready',code:'web_ready'}}}));
  report=await f.operations.health();assert.equal(report.components.web.state,'ready');assert.equal(report.storage,undefined);
  f.serve((req,res)=>req.url==='/api/storage'?json(res,{},404):json(res,{components:{web:{state:'ready',code:'web_ready'}}}));
  report=await f.operations.health();assert.equal(report.storage,undefined);assert.equal(report.components.web.state,'ready');
});

test('setup inspection bounds stalled/oversized responses and refuses damaged credentials or unrelated endpoints before a request',async t=>{
  const f=await fixture(t);f.serve((_req,res)=>{res.writeHead(200,{'Content-Type':'application/json'});res.write('{');});
  await assert.rejects(readSetupState(f.data,'/api/storage',{timeout:50}),/Could not reach/);
  f.serve((_req,res)=>{res.writeHead(200,{'Content-Length':4096});res.end('x'.repeat(4096));});
  await assert.rejects(readSetupState(f.data,'/api/storage',{maxBytes:64}),/Could not reach/);
  const count=f.requests.length;await assert.rejects(readSetupState(f.data,'/api/status'),/Unsupported setup/);await fs.writeFile(path.join(f.data,'access-token'),'damaged');await assert.rejects(readSetupState(f.data,'/api/storage'),{code:'credential_invalid'});assert.equal(f.requests.length,count);
});

test('malformed aggregate metadata and timestamps are never displayed as valid measurements',()=>{
  const valid=usage();assert.equal(healthReport({storage:{...valid,totalBytes:-1}}).storage,undefined);assert.equal(healthReport({storage:{...valid,categories:{...valid.categories,state:{...valid.categories.state,files:NaN}}}}).storage,undefined);
  assert.equal(healthReport({storage:{...valid,inspectedAt:privateMarker}}).storage.inspectedAt,undefined);assert.equal(healthReport(null).versions.node,null);
});

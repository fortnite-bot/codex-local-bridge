import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import crypto from 'node:crypto';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {WebSocketServer} from 'ws';
import {isProtected,isProtectedJournal,loadStorageCipher,readProtectedFile} from '../src/protected-storage.mjs';

test('real Windows server encrypts API schedules and images without trusting client storage choices',{skip:process.platform!=='win32',timeout:150000},async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'bridge-protected-server-'));let child;
 const backend=new WebSocketServer({host:'127.0.0.1',port:0});await once(backend,'listening');
 t.after(async()=>{if(child&&child.exitCode===null){const exited=once(child,'exit');child.kill();await exited;}for(const socket of backend.clients)socket.terminate();await new Promise(resolve=>backend.close(resolve));const actual=fs.realpathSync(root);if(path.dirname(actual)!==fs.realpathSync(os.tmpdir())||!path.basename(actual).startsWith('bridge-protected-server-'))throw Error('Unexpected fixture');fs.rmSync(actual,{recursive:true,force:true});});
 backend.on('connection',ws=>ws.on('message',bytes=>{const message=JSON.parse(bytes);if(message.id===undefined)return;const result=message.method==='thread/read'?{thread:{id:'fixture_thread',name:'Synthetic fixture',cwd:root,turns:[]}}:message.method==='thread/loaded/list'?{data:[]}:message.method==='thread/list'?{data:[],nextCursor:null}:{};ws.send(JSON.stringify({id:message.id,result}));}));
 for(const name of ['src','public','editor-owner'])fs.cpSync(name,path.join(root,name),{recursive:true});fs.copyFileSync('package.json',path.join(root,'package.json'));fs.symlinkSync(path.resolve('node_modules'),path.join(root,'node_modules'),'junction');
 const runtime=path.join(root,'runtime');fs.mkdirSync(runtime);fs.mkdirSync(path.join(root,'fake-appdata'));fs.mkdirSync(path.join(root,'fake-codex'));
 const web=net.createServer();web.listen(0,'127.0.0.1');await once(web,'listening');const port=web.address().port;await new Promise(resolve=>web.close(resolve));
 const token=crypto.randomBytes(32).toString('base64url');for(const name of ['access-token','backend-token'])fs.writeFileSync(path.join(runtime,name),token);
 fs.writeFileSync(path.join(runtime,'config.json'),JSON.stringify({codexPath:process.execPath,workspaces:[root],webHost:'127.0.0.1',webPort:port,backendHost:'127.0.0.1',backendPort:backend.address().port,automaticBackups:false}));
 child=spawn(process.execPath,['src/server.mjs'],{cwd:root,env:{...process.env,APPDATA:path.join(root,'fake-appdata'),CODEX_HOME:path.join(root,'fake-codex')},stdio:'ignore',windowsHide:true});
 const base='http://127.0.0.1:'+port,headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};let status;
 for(let deadline=Date.now()+110000;Date.now()<deadline;){try{status=await(await fetch(base+'/api/status',{headers,signal:AbortSignal.timeout(1000)})).json();if(status.backendReady)break;}catch{}if(child.exitCode!==null)throw Error('Protected fixture server exited.');await new Promise(resolve=>setTimeout(resolve,40));}
 assert.equal(status?.backendReady,true);assert.equal(status.storageProtection.encrypted,true);
 assert.equal((await fetch(base+'/api/schedules')).status,401);
 const secret='SYNTHETIC_PROTECTED_HTTP_PROMPT_489372',due=new Date(Date.now()+3600000).toISOString().slice(0,19);
 const response=await fetch(base+'/api/schedules',{method:'POST',headers,body:JSON.stringify({requestId:crypto.randomUUID(),threadId:'fixture_thread',text:secret,mode:'queue',dueLocal:due,timeZone:'UTC',encrypted:false,cipher:null,key:'untrusted',purpose:'untrusted'})});
 assert.equal(response.status,200);const list=await(await fetch(base+'/api/schedules',{headers})).json();assert.equal(list.data[0].text,secret);
 const schedules=fs.readFileSync(path.join(runtime,'schedules.json'));assert.ok(isProtected(schedules));assert.equal(schedules.includes(Buffer.from(secret)),false);assert.ok(isProtectedJournal(fs.readFileSync(path.join(runtime,'receipts.jsonl'))));
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==','base64');
 const uploaded=await fetch(base+'/api/uploads',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'image/png'},body:png});assert.equal(uploaded.status,200);const image=await uploaded.json(),file=path.join(runtime,'uploads',image.id);assert.ok(isProtected(fs.readFileSync(file)));assert.deepEqual(readProtectedFile(file,loadStorageCipher(runtime)),png);
 assert.equal((await fetch(base+'/api/uploads',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'image/png'},body:Buffer.from('not an image')})).status,415);
 assert.equal((await fetch(base+'/api/storage-key',{headers})).status,404);
});

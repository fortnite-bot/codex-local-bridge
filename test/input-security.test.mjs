import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {once} from 'node:events';
import WebSocket from 'ws';
import {validateInput,apiUrl,RequestBudget} from '../src/input-security.mjs';
import {installLiveSocket} from '../src/live-socket.mjs';
import {encryptedProtocol,SecureChannel} from '../public/channel-crypto.js';
import {uploadImage} from '../src/uploads.mjs';

test('input validation preserves literal prompts and rejects pollution, depth and oversized bodies',()=>{
  const prompt={text:'<script>alert(1)</script> $ node test.mjs'};
  assert.equal(validateInput(prompt),prompt);
  for(const key of ['__proto__','constructor','prototype'])assert.throws(()=>validateInput(JSON.parse(`{"${key}":{}}`)),/Invalid object/);
  let deep={};for(let i=0;i<20;i++)deep={next:deep};
  assert.throws(()=>validateInput(deep),/complex/);
  assert.throws(()=>validateInput({text:'x'.repeat(220001)}),/large/);
  assert.throws(()=>validateInput([]),/object/);
});

test('API paths cannot become arbitrary URLs or traverse routes',()=>{
  const origin='https://bridge.example';
  assert.equal(apiUrl('/api/threads?cursor=abc',origin).pathname,'/api/threads');
  for(const raw of ['//evil.example/api/a','https://evil.example/api/a','/api/../login','/api/%2e%2e/login','/api/a#bad','/api/\\evil'])assert.throws(()=>apiUrl(raw,origin));
});

test('request budget bounds bursts and refills without an interval',()=>{
  let now=0;const b=new RequestBudget({capacity:2,perSecond:1,now:()=>now});
  assert.equal(b.take(),true);assert.equal(b.take(),true);assert.equal(b.take(),false);
  now=1000;assert.equal(b.take(),true);assert.equal(b.take(),false);
});

test('upload rejects short and spoofed image prefixes without writing files',async()=>{
  for(const raw of [Uint8Array.of(137,80),Uint8Array.of(255,216),Buffer.from('notimageWEBP'),Buffer.from('<svg></svg>')])await assert.rejects(uploadImage(raw));
});

test('actual live socket requires origin, authentication and encrypted protocol, validates before dispatch',async t=>{
  const server=http.createServer();let dispatched=0;
  installLiveSocket(server,{validate(req){if(req.headers.origin!=='https://bridge.example')throw Error('Origin');},authorized:req=>req.headers.authorization==='Bearer test-only',clients:new Set(),threadStreams:{},streamId:'test',dispatch:async()=>{dispatched++;return {ok:true};}});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url=`ws://127.0.0.1:${server.address().port}/api/live`;
  t.after(()=>server.close());
  for(const options of [{origin:'https://evil.example',auth:true,protocol:true},{origin:'https://bridge.example',auth:false,protocol:true},{origin:'https://bridge.example',auth:true,protocol:false}]){
    const ws=new WebSocket(url,options.protocol?[encryptedProtocol]:[],{origin:options.origin,headers:options.auth?{Authorization:'Bearer test-only'}:{}});
    const [error]=await once(ws,'error');assert.match(error.message,/Unexpected server response/);
  }
  const ws=new WebSocket(url,[encryptedProtocol],{origin:'https://bridge.example',headers:{Authorization:'Bearer test-only'}});
  t.after(()=>ws.terminate());await once(ws,'open');
  const channel=new SecureChannel('client');
  let response=once(ws,'message');ws.send(await channel.offer());await channel.handshake((await response)[0]);
  async function request(frame){const p=once(ws,'message');ws.send(await channel.seal(frame));return channel.open((await p)[0]);}
  assert.equal((await request({id:1,path:'/api/status'})).result.ok,true);
  assert.equal(dispatched,1);
  const invalid=JSON.parse('{"id":2,"path":"/api/threads","body":{"__proto__":{}}}');
  assert.equal((await request(invalid)).status,400);
  assert.equal((await request({id:3,path:'/api/../private'})).status,400);
  assert.equal(dispatched,1);
  ws.close();await once(ws,'close');
});

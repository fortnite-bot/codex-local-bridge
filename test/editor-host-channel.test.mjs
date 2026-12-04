import test from 'node:test';import assert from 'node:assert/strict';import http from 'node:http';import path from 'node:path';import os from 'node:os';import {once} from 'node:events';
import {WebSocket,WebSocketServer} from 'ws';import {EditorHostHub} from '../src/editor-host-hub.mjs';import {EditorHostClient} from '../editor-owner/editor-host-client.cjs';
import auth from '../editor-owner/editor-channel-auth.cjs';import {SecureChannel,encryptedProtocol} from '../public/channel-crypto.js';
import {installLiveSocket} from '../src/live-socket.mjs';

const queuePath=path.join(os.tmpdir(),'bridge-editor-channel-fixture','queued-follow-ups.json'),token='fixture-only',revision='a'.repeat(64);
const loadChannel=async()=>({SecureChannel,encryptedProtocol});
async function fixture(t){
 const server=http.createServer(),hub=new EditorHostHub(server,token,{allowedQueueFiles:()=>[queuePath]});
 installLiveSocket(server,{localUpgradePaths:['/api/owner',auth.endpoint],validate(){throw Error('Native clients must not enter the phone channel');},authorized:()=>false,clients:new Set(),threadStreams:{},streamId:'fixture',dispatch:async()=>{throw Error('Not used');}});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 t.after(()=>{hub.close();server.close();});return {server,hub,url:'ws://127.0.0.1:'+server.address().port+auth.endpoint};
}
function client(t,url,nativeHost,extra={}){
 const instance=new EditorHostClient({getConnection:async()=>({url,token,queuePath,version:'fixture'}),getNativeHost:async()=>nativeHost,loadChannel,retryMs:100000,...extra});t.after(()=>instance.stop());return instance;
}
test('editor channel authenticates both peers, scopes profiles and carries queue data only as encrypted binary',async t=>{
 const {hub,url}=await fixture(t),wire=[];hub.wss.on('connection',ws=>{const send=ws.send;ws.send=function(bytes,...args){wire.push({bytes:Buffer.from(bytes),binary:typeof bytes!=='string'});return send.call(this,bytes,...args);};ws.on('message',(bytes,binary)=>wire.push({bytes:Buffer.from(bytes),binary}));});
 const calls=[],native={snapshot:async()=>({queueEditingVersion:2,revision,ids:['one'],count:1}),mutate:async request=>{calls.push(request);return {status:'updated',revision:'b'.repeat(64)};}};
 const c=client(t,url,native),online=once(c,'online');c.start();assert.deepEqual((await online)[0],{writable:true});
 assert.deepEqual(await hub.request(queuePath,'snapshot',{threadId:'thread'}),{queueEditingVersion:2,revision,ids:['one'],count:1});
 const text='PRIVATE_QUEUE_CAPTION_123456';await hub.request(queuePath,'mutate',{threadId:'thread',expectedRevision:revision,kind:'edit',id:'one',text});
 assert.equal(calls.length,1);assert.equal(calls[0].text,text);assert.ok(wire.length>=8,'Both directions must actually be observed');assert.ok(wire.every(frame=>frame.binary));assert.ok(wire.every(frame=>!frame.bytes.includes(Buffer.from(text))&&!frame.bytes.includes(Buffer.from(token))));
 assert.ok(Object.values(auth.upgradeHeaders(token)).every(value=>!value.includes(token)));
 const remove={threadId:'thread',expectedRevision:revision,kind:'remove',id:'one'};
 await assert.rejects(hub.request(path.join(os.tmpdir(),'wrong','queued-follow-ups.json'),'mutate',remove),error=>error.code==='native_queue_unavailable');
 await assert.rejects(hub.request(queuePath,'evaluate',{threadId:'thread',code:'bad'}),/Unknown native queue operation/);
 await assert.rejects(hub.request(queuePath,'mutate',{threadId:'thread',expectedRevision:revision,kind:'eval',code:'bad'}),error=>error.code==='invalid_native_queue_operation');assert.equal(calls.length,1);
 const other=client(t,url,native),secondOnline=once(other,'online');other.start();await secondOnline;assert.equal(hub.status(queuePath).reason,'native_queue_ambiguous');
 await assert.rejects(hub.request(queuePath,'mutate',remove),error=>error.code==='native_queue_ambiguous');
});
test('upgrade proofs cannot be replayed and channel proofs bind both records and peer role',async t=>{
 const {url}=await fixture(t),headers=auth.upgradeHeaders(token);
 const first=new WebSocket(url,encryptedProtocol,{headers});first.on('error',()=>{});await once(first,'open');const closed=once(first,'close');first.close();await closed;
 const second=new WebSocket(url,encryptedProtocol,{headers});second.on('error',()=>{});
 await new Promise(resolve=>second.once('unexpected-response',(_request,response)=>{assert.equal(response.statusCode,403);response.resume();second.terminate();resolve();}));
 const nonce=headers['x-bridge-editor-nonce'],offer=Buffer.from('client-key-record'),reply=Buffer.from('server-key-record'),proof=auth.channelProof(token,'server',nonce,offer,reply);
 for(const candidate of [auth.channelProof(token,'client',nonce,offer,reply),auth.channelProof(token,'server',nonce,Buffer.from('changed'),reply),auth.channelProof(token,'server',nonce,offer,Buffer.from('changed'))])assert.equal(auth.equal(candidate,proof),false);
});

test('refresh, disconnect, stop and capability failure close the bound native context',async t=>{
 const {hub,url}=await fixture(t),created=[];let fail=false;
 const c=client(t,url,null,{getNativeHost:async()=>{const host={closed:false,close(){this.closed=true;},snapshot:async()=>({queueEditingVersion:2,revision,ids:['one'],count:1}),mutate:async()=>{if(fail)throw Object.assign(Error('Retired native context'),{code:'native_queue_unsupported'});return {status:'updated',revision};}};created.push(host);return host;}});
 let online=once(c,'online');c.start();await online;assert.equal(created[0].closed,false);
 online=once(c,'online');c.refresh();assert.equal(created[0].closed,true);await online;assert.equal(created[1].closed,false);
 fail=true;await assert.rejects(hub.request(queuePath,'mutate',{threadId:'thread',expectedRevision:revision,kind:'remove',id:'one'}),error=>error.code==='native_queue_unsupported');assert.equal(created[1].closed,true);
 fail=false;online=once(c,'online');c.refresh();await online;
 const offline=once(c,'offline');c.socket.terminate();await offline;assert.equal(created[2].closed,true);
 online=once(c,'online');c.refresh();await online;c.stop();assert.equal(created[3].closed,true);assert.equal(c.nativeHost,null);
});

test('a stale factory rejection cannot close the newer connected native context',async t=>{
 const {hub,url}=await fixture(t);let rejectOld,began,calls=0;
 const started=new Promise(resolve=>began=resolve),fresh={closed:false,close(){this.closed=true;},snapshot:async()=>({queueEditingVersion:2,revision,ids:[],count:0})};
 const c=client(t,url,null,{getNativeHost:async()=>{if(++calls===1){began();return new Promise((_resolve,reject)=>rejectOld=reject);}return fresh;}});
 c.start();await started;const online=once(c,'online');c.refresh();await online;rejectOld(Error('Old startup cancelled'));await new Promise(setImmediate);
 assert.equal(fresh.closed,false);assert.equal(c.nativeHost,fresh);assert.equal(hub.status(queuePath).writable,true);
});
test('wrong-profile and unsupported native hosts never become writable',async t=>{
 const {hub,url}=await fixture(t),native={snapshot:async()=>({queueEditingVersion:2,revision,ids:[],count:0}),mutate:async()=>{throw Error('Must not execute');}};
 const wrong=client(t,url,native,{getConnection:async()=>({url,token,queuePath:path.join(os.tmpdir(),'wrong','queued-follow-ups.json')})}),offline=once(wrong,'offline');wrong.start();await offline;wrong.stop();assert.equal(hub.hosts.size,0);
 const unsupported=client(t,url,{snapshot:async()=>{throw Error('Unsupported fixture');}}),online=once(unsupported,'online');unsupported.start();assert.deepEqual((await online)[0],{writable:false});assert.equal(hub.status(queuePath).reason,'native_queue_unsupported');
 await assert.rejects(hub.request(queuePath,'mutate',{threadId:'thread',expectedRevision:revision,kind:'remove',id:'one'}),error=>error.code==='native_queue_unsupported');
});
test('stopping during a capability probe cannot create a late connection',async t=>{
 const {hub,url}=await fixture(t);let release,started;const began=new Promise(resolve=>started=resolve);
 const c=client(t,url,{snapshot:async()=>{started();await new Promise(resolve=>release=resolve);return {queueEditingVersion:2,revision,ids:[],count:0};}});
 c.start();await began;c.stop();release();await new Promise(resolve=>setImmediate(resolve));assert.equal(c.socket,null);assert.equal(hub.hosts.size,0);assert.equal(c.retry,null);
});
test('a runtime native capability change disables writes on the existing channel',async t=>{
 const {hub,url}=await fixture(t);let writes=0;
 const c=client(t,url,{snapshot:async()=>({queueEditingVersion:2,revision,ids:['one'],count:1}),mutate:async()=>{writes++;throw Object.assign(Error('Native format changed'),{code:'native_queue_unsupported'});}}),online=once(c,'online');c.start();await online;
 const changed=once(hub,'changed');await assert.rejects(hub.request(queuePath,'mutate',{threadId:'thread',expectedRevision:revision,kind:'remove',id:'one'}),error=>error.code==='native_queue_unsupported');await changed;
 assert.equal(hub.status(queuePath).reason,'native_queue_unsupported');assert.equal(writes,1);
});
test('refresh cannot let an older capability probe replace the new connection',async t=>{
 const {hub,url}=await fixture(t);let release,started,reads=0,connections=0;hub.wss.on('connection',()=>connections++);
 const began=new Promise(resolve=>started=resolve),native={snapshot:async()=>{if(++reads===1){started();await new Promise(resolve=>release=resolve);}return {queueEditingVersion:2,revision,ids:[],count:0};}};
 const c=client(t,url,native);c.start();await began;const online=once(c,'online');c.refresh();await online;release();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(connections,1);assert.equal(hub.hosts.size,1);assert.equal(c.socket.readyState,WebSocket.OPEN);
});
test('lost mutation acknowledgement is uncertain and reconnect never replays the operation',async t=>{
 const {hub,url}=await fixture(t);let writes=0,release,started;
 const began=new Promise(resolve=>started=resolve),native={snapshot:async()=>({queueEditingVersion:2,revision,ids:['one'],count:1}),mutate:async()=>{writes++;started();await new Promise(resolve=>release=resolve);return {status:'updated',revision};}};
 const c=client(t,url,native),online=once(c,'online');c.start();await online;
 const pending=hub.request(queuePath,'mutate',{threadId:'thread',expectedRevision:revision,kind:'remove',id:'one'}),rejected=assert.rejects(pending,error=>error.code==='delivery_unknown');
 await began;const offline=once(c,'offline');c.socket.terminate();await offline;await rejected;release();
 const reconnected=once(c,'online');c.refresh();await reconnected;assert.equal(writes,1);assert.equal((await hub.request(queuePath,'snapshot',{threadId:'thread'})).count,1);assert.equal(writes,1);
});
test('malformed mutation replies settle as unknown instead of stranding the pending request', {timeout:3000},async t=>{
 const {hub,url}=await fixture(t),c=client(t,url,{snapshot:async()=>({queueEditingVersion:2,revision,ids:['one'],count:1}),mutate:async()=>({status:'updated',revision:{toString:'not callable',valueOf:'not callable'}})}),online=once(c,'online');c.start();await online;
 await assert.rejects(hub.request(queuePath,'mutate',{threadId:'thread',expectedRevision:revision,kind:'remove',id:'one'}),error=>error.code==='delivery_unknown');
 assert.equal([...hub.hosts.values()][0].pending.size,0);
});
test('invalid authentication and browser origins are rejected before editor registration',async t=>{
 const {hub,url}=await fixture(t);
 for(const headers of [auth.upgradeHeaders('wrong-secret'),{...auth.upgradeHeaders(token),Origin:'https://untrusted.invalid'}]){
  const ws=new WebSocket(url,encryptedProtocol,{headers});const rejected=new Promise(resolve=>ws.once('unexpected-response',(_request,response)=>{assert.equal(response.statusCode,403);response.resume();ws.terminate();resolve();}));ws.on('error',()=>{});await rejected;
 }
 assert.equal(hub.hosts.size,0);
});
test('a fake local server cannot send queue operations without the transcript-bound server proof',async t=>{
 const server=http.createServer(),wss=new WebSocketServer({server});server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{for(const socket of wss.clients)socket.terminate();wss.close();server.close();});
 let mutations=0;wss.on('connection',ws=>{const channel=new SecureChannel('server');ws.on('error',()=>{});ws.on('message',async raw=>{if(!channel.ready){ws.send(await channel.handshake(raw));ws.send(await channel.seal({type:'request',id:1,method:'mutate',params:{threadId:'thread'}}));}});});
 const c=client(t,'ws://127.0.0.1:'+server.address().port+auth.endpoint,{snapshot:async()=>({queueEditingVersion:2,revision,ids:[],count:0}),mutate:async()=>{mutations++;}}),offline=once(c,'offline');c.start();await offline;c.stop();assert.equal(mutations,0);
});

test('a legacy native helper cannot advertise write support without the corrected prompt protocol',async t=>{
 const {hub,url}=await fixture(t);let mutations=0;const native={snapshot:async()=>({revision,ids:['one'],count:1}),mutate:async()=>{mutations++;return{status:'updated',revision};}};
 const c=client(t,url,native),online=once(c,'online');c.start();assert.deepEqual((await online)[0],{writable:false});assert.equal(hub.status(queuePath).writable,false);await assert.rejects(hub.request(queuePath,'mutate',{threadId:'thread',expectedRevision:revision,kind:'edit',id:'one',text:'Never send through legacy code'}),error=>error.code==='native_queue_unsupported');assert.equal(mutations,0);
});

test('the server refuses a legacy helper hello even when it still claims writable',async t=>{
 const {hub,url}=await fixture(t);let mutations=0;
 class LegacyHelloChannel extends SecureChannel {seal(frame){if(frame.type==='hello'){const {queueEditingVersion,...legacy}=frame;return super.seal(legacy);}return super.seal(frame);}}
 const native={snapshot:async()=>({queueEditingVersion:2,revision,ids:['one'],count:1}),mutate:async()=>{mutations++;return{status:'updated',revision};}},c=client(t,url,native,{loadChannel:async()=>({SecureChannel:LegacyHelloChannel,encryptedProtocol})}),online=once(c,'online');c.start();await online;
 assert.equal(hub.status(queuePath).writable,false);await assert.rejects(hub.request(queuePath,'mutate',{threadId:'thread',expectedRevision:revision,kind:'remove',id:'one'}),error=>error.code==='native_queue_unsupported');assert.equal(mutations,0);
});

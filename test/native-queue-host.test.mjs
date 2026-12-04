import test from 'node:test';import assert from 'node:assert/strict';import path from 'node:path';import os from 'node:os';
import {NativeQueueHost} from '../editor-owner/native-queue-host.cjs';
import {Session} from 'node:inspector';

// Renamed fixture classes run through a real same-process inspector session.
// No app, listening debugger port, account or filesystem writes are involved.
class StorageFixture {
 constructor(queuePath,state){this.queuedFollowUpsPath=queuePath;this.state=state;}
 async getStored(){return this.state;}update(){}enqueueUpdate(){}
}
class ViewFixture {
 constructor(storage,provider){this.globalState=storage;this.codexMcpConnection=provider.codexMcpConnection;this.queuedSendLocks=provider.queuedSendLocksService;this.provider=provider;}
 broadcastToAllViews(message){assert.equal(this.provider.lockHeld,true);this.provider.refreshes.push(message);}
 getReadySidebarView(){}broadcastClientCoordination(){}
}
class ProviderFixture {
 constructor(storage){this.globalState=storage;this.lockHeld=false;this.releases=[];this.refreshes=[];this.queuedSendLocksService={acquire:async()=>{if(this.lockHeld)return {acquired:false};this.lockHeld=true;return {acquired:true};},release:async args=>{this.lockHeld=false;this.releases.push(args);}};this.codexMcpConnection={};this.view=new ViewFixture(storage,this);}
 getUserSavedConfiguration(){}sendInternalAppServerRequest(){}createMessageGenerationClient(){}
}
class ManagerFixture {
 constructor(storage,provider){
  this.hostId='local';this.disposed=false;this.deferrals=0;this.writes=0;this.pending=Promise.resolve();this.provider=provider;
  this.storage={loadQueuedFollowUps:async()=>storage.state,updateQueuedFollowUps:transform=>{
   const next=this.pending.catch(()=>{}).then(async()=>{if(this.beforeUpdate)await this.beforeUpdate();storage.state=transform(storage.state);this.writes++;if(this.afterUpdate)await this.afterUpdate();});this.pending=next;return next;
  }};
  this.turnCoordinator={deferAutomaticTurns:()=>{this.deferrals++;let done=false;return {[Symbol.dispose]:()=>{if(done)throw Error('Disposed twice');done=true;assert.equal(provider.lockHeld,false,'Release native send lock before resuming execution');this.deferrals--;}};}};
 }
 assertActive(){}sendFollowUpMessage(){}addQueuedMessageExecutionListener(){}
}
test('real inspector adapter validates profile, CAS, native locks and deferrals without exposing operation data as code',async t=>{
 const queuePath=path.join(os.tmpdir(),'bridge-native-host-fixture','queued-follow-ups.json');
 const photo={src:'fixture-photo'},storage=new StorageFixture(queuePath,{thread:[{id:'one',text:'First',context:{prompt:'First',imageAttachments:[photo]}},{id:'two',text:'Second'}],other:[{id:'other',text:'Other'}]}),provider=new ProviderFixture(storage),manager=new ManagerFixture(storage,provider);
 let sessions=0,queries=0,disconnected=0;
 class CountingSession extends Session {connect(){sessions++;return super.connect();}disconnect(){disconnected++;return super.disconnect();}post(method,...args){if(method==='Runtime.queryObjects')queries++;return super.post(method,...args);}}
 const host=new NativeQueueHost({queuePath,SessionClass:CountingSession});t.after(()=>host.close());const warm=await Promise.all([host.snapshot('thread'),host.snapshot('thread')]);let snapshot=warm[0];assert.equal(snapshot.revision,warm[1].revision);assert.deepEqual(snapshot.ids,['one','two']);
 const changed=await host.mutate({threadId:'thread',expectedRevision:snapshot.revision,kind:'reorder',order:['two','one']});assert.equal(changed.status,'updated');assert.deepEqual(storage.state.thread.map(row=>row.id),['two','one']);
 await assert.rejects(host.mutate({threadId:'thread',expectedRevision:snapshot.revision,kind:'edit',id:'one',text:'Stale'}),error=>error.code==='native_queue_conflict');
 snapshot=await host.snapshot('thread');provider.lockHeld=true;
 await assert.rejects(host.mutate({threadId:'thread',expectedRevision:snapshot.revision,kind:'remove',id:'one'}),error=>error.code==='native_queue_busy');provider.lockHeld=false;
 const originalWrites=manager.writes;
 manager.beforeUpdate=async()=>{storage.state={...storage.state,other:[{id:'other',text:'Concurrent other change'}]};manager.beforeUpdate=null;};
 const literal='Literal text: ${notCode} "; throw Error("must not execute"); //';
 await host.mutate({threadId:'thread',expectedRevision:snapshot.revision,kind:'edit',id:'one',text:literal});
 assert.equal(storage.state.thread[1].text,literal);assert.deepEqual(storage.state.thread[1].context.imageAttachments,[photo]);assert.equal(storage.state.other[0].text,'Concurrent other change');assert.equal(manager.writes,originalWrites+1);assert.deepEqual(provider.refreshes.at(-1),{type:'global-state-updated',keys:['queued-follow-ups']});assert.equal(storage.state.thread[1].context.prompt,literal);
 snapshot=await host.snapshot('thread');manager.beforeUpdate=async()=>{storage.state={...storage.state,thread:storage.state.thread.map(row=>row.id==='one'?{...row,text:'Concurrent same chat',context:{...row.context,prompt:'Concurrent same chat'}}:row)};manager.beforeUpdate=null;};
 await assert.rejects(host.mutate({threadId:'thread',expectedRevision:snapshot.revision,kind:'remove',id:'one'}),error=>error.code==='native_queue_conflict');
 assert.equal(storage.state.thread[1].text,'Concurrent same chat');assert.equal(provider.lockHeld,false);assert.equal(manager.deferrals,0);
 snapshot=await host.snapshot('thread');const capturedLocks=provider.queuedSendLocksService;
 manager.beforeUpdate=async()=>{provider.queuedSendLocksService={acquire:async()=>({acquired:true}),release:async()=>{throw Error('Released the wrong native lock service');}};manager.beforeUpdate=null;};
 await assert.rejects(host.mutate({threadId:'thread',expectedRevision:snapshot.revision,kind:'edit',id:'one',text:'Must not change a replaced native context'}),error=>error.code==='native_queue_unsupported');
 assert.equal(provider.lockHeld,false);assert.equal(manager.deferrals,0);assert.equal(storage.state.thread[1].text,'Concurrent same chat');provider.queuedSendLocksService=capturedLocks;
 snapshot=await host.snapshot('thread');manager.afterUpdate=async()=>{throw Object.assign(Error('Fixture failure after write'),{code:'native_queue_busy'});};
 const beforeUnknown=manager.writes;
 await assert.rejects(host.mutate({threadId:'thread',expectedRevision:snapshot.revision,kind:'edit',id:'one',text:'Delivered but acknowledgement lost'}),error=>error.code==='delivery_unknown');
 assert.equal(manager.writes,beforeUnknown+1,'Never retry an uncertain native write');assert.equal(storage.state.thread[1].text,'Delivered but acknowledgement lost');assert.equal(provider.lockHeld,false);assert.equal(manager.deferrals,0);manager.afterUpdate=null;
 assert.ok(provider.releases.every(release=>release.sent===false));
 snapshot=await host.snapshot('thread');let release,started;const began=new Promise(resolve=>started=resolve);
 manager.beforeUpdate=async()=>{started();await new Promise(resolve=>release=resolve);manager.beforeUpdate=null;};
 const oldTimeout=host.timeoutMs;host.timeoutMs=20;const timed=host.mutate({threadId:'thread',expectedRevision:snapshot.revision,kind:'edit',id:'one',text:'Write settles after timeout'}),rejected=assert.rejects(timed,error=>error.code==='delivery_unknown');
 await began;const keepAlive=setTimeout(()=>release(),2000),writesBeforeTimeout=manager.writes;
 try{await rejected;assert.equal(provider.lockHeld,true);assert.equal(manager.deferrals,1);assert.equal(manager.writes,writesBeforeTimeout);}finally{release();clearTimeout(keepAlive);host.timeoutMs=oldTimeout;}
 await manager.pending;await new Promise(setImmediate);assert.equal(manager.writes,writesBeforeTimeout+1);assert.equal(provider.lockHeld,false);assert.equal(manager.deferrals,0);
 assert.equal(sessions,1);assert.equal(queries,5,'Controls reuse the initial binding without another full-heap discovery');assert.equal(disconnected,1,'Inspector disconnects immediately after discovery');assert.equal(Object.getOwnPropertyNames(globalThis).filter(key=>key.startsWith('__codexBridgeNative_')).length,0);
 await assert.rejects(new NativeQueueHost({queuePath:path.join(os.tmpdir(),'wrong-profile','queued-follow-ups.json')}).snapshot('thread'),error=>error.code==='native_queue_unsupported');
 for(const request of [{threadId:'__proto__',expectedRevision:'a'.repeat(64),kind:'remove',id:'one'},{threadId:'thread',expectedRevision:'a'.repeat(64),kind:'eval',code:'bad'}])await assert.rejects(host.mutate(request),error=>['invalid_native_queue_operation','native_queue_conflict'].includes(error.code));
 const otherStorage=new StorageFixture(path.join(os.tmpdir(),'second-profile','queued-follow-ups.json'),{});
 // A binding established while unique stays tied to that exact manager/store;
 // a later unrelated store cannot redirect it. Fresh ambiguous discovery fails.
 assert.deepEqual((await host.snapshot('thread')).ids,['two','one']);assert.deepEqual(otherStorage.state,{});
 const fresh=new NativeQueueHost({queuePath});t.after(()=>fresh.close());await assert.rejects(fresh.snapshot('thread'),error=>error.code==='native_queue_unsupported');
 let owned=true,viewUpdates=0,loads=0,blocked,readStarted;const notifications=new Map(),apiCalls=[],nativeRowsBefore=JSON.stringify(storage.state),coordinator=manager.turnCoordinator;
 Object.assign(manager,{hasLocalHistorySubscription:id=>owned&&id==='thread',getConversation:id=>id==='thread'?{id}:null,getConversationCwd:()=>'/workspace',isConversationStreaming:()=>false,assertHistoryAttached(){if(!owned)throw Error('Not attached');},addNotificationCallback(method,listener){notifications.set(method,listener);return()=>notifications.delete(method);},async sendRequest(method){apiCalls.push(method);if(blocked){readStarted();await blocked;}if(method==='thread/queue/list')return {data:[{id:'server_pending',clientUserMessageId:'original_client',input:[{type:'text',text:'From the website',text_elements:[]}]}]};if(method==='thread/turns/list')return {data:[{status:'interrupted'}]};throw Error('Observation must never mutate the backend');}});
 Object.assign(coordinator,{serverQueue:undefined,stopServerQueue:undefined,options:{onQueueChanged:()=>{viewUpdates++;}},loadMessages:async()=>{loads++;},setServerQueue(adapter){this.serverQueue=adapter;this.stopServerQueue=adapter.subscribe(id=>this.options.onQueueChanged(id));}});
 assert.equal((await host.snapshot('thread')).serverQueueVersion,1);owned=false;assert.equal((await host.observeServerQueue('thread')).observed,false);assert.equal(coordinator.serverQueue,undefined);owned=true;
 assert.deepEqual(await host.observeServerQueue('thread'),{serverQueueVersion:1,ownsThread:true,observed:true});assert.equal(viewUpdates,1,'One load publishes one native update');assert.equal(coordinator.serverQueue.read('thread')[0].clientUserMessageId,'original_client');assert.equal(JSON.stringify(storage.state),nativeRowsBefore);assert.deepEqual(apiCalls,['thread/queue/list','thread/turns/list']);
 host.detachServerQueue();assert.equal(coordinator.serverQueue,undefined);assert.equal(coordinator.stopServerQueue,undefined);assert.equal(notifications.size,0);
 const upstream={isEnabled:()=>true,read:()=>[],dispose(){throw Error('Do not dispose an upstream adapter');}};coordinator.serverQueue=upstream;coordinator.stopServerQueue=()=>{};
 assert.equal((await host.observeServerQueue('thread')).observed,true);assert.equal(coordinator.serverQueue,upstream);assert.equal(loads,1);host.detachServerQueue();assert.equal(coordinator.serverQueue,upstream);coordinator.serverQueue=undefined;coordinator.stopServerQueue=undefined;
 manager.disposed=true;await assert.rejects(host.snapshot('thread'),error=>error.code==='native_queue_unsupported');
 manager.disposed=false;const captured=manager.storage;manager.storage={...captured};await assert.rejects(host.snapshot('thread'),error=>error.code==='native_queue_unsupported');manager.storage=captured;
 let releaseRead;blocked=new Promise(resolve=>releaseRead=resolve);const beganRead=new Promise(resolve=>readStarted=resolve),observing=host.observeServerQueue('thread');await beganRead;host.close();releaseRead();await assert.rejects(observing,error=>error.code==='native_queue_unavailable'||error.code==='native_queue_unsupported');assert.equal(coordinator.serverQueue,undefined);assert.equal(notifications.size,0);assert.equal(JSON.stringify(storage.state),nativeRowsBefore);
 await assert.rejects(host.snapshot('thread'),error=>error.code==='native_queue_unsupported');
});

test('an extension host without a working inspector fails closed before touching native state',async()=>{
 class UnavailableSession {connect(){throw Error('Fixture inspector unavailable');}}
 const host=new NativeQueueHost({queuePath:path.join(os.tmpdir(),'fixture','queued-follow-ups.json'),SessionClass:UnavailableSession});
 await assert.rejects(host.snapshot('thread'),error=>error.code==='native_queue_unsupported'&&error.status===409);
});

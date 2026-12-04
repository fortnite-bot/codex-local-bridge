import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {EventEmitter} from 'node:events';
import {createHash} from 'node:crypto';
import {BridgeService} from '../src/service.mjs';
import {EditorQueue} from '../src/editor-queue.mjs';
import operations from '../editor-owner/queue-operations.cjs';

async function fixture(t){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'bridge-native-service-')),file=path.join(dir,'queued-follow-ups.json');
  t.after(async()=>{const real=await fs.realpath(dir);if(path.dirname(real)!==await fs.realpath(os.tmpdir())||!path.basename(real).startsWith('bridge-native-service-'))throw Error('Unexpected cleanup path');await fs.rm(real,{recursive:true,force:true});});
  let state={thread:[{id:'one',text:'Keep context',context:{prompt:'Keep context',imageAttachments:[{id:'photo',src:'data:image/png;base64,eA=='}]},futureField:{keep:true}},{id:'two',text:'Second'}],other:[{id:'other',text:'Another chat'}]};
  await fs.writeFile(file,JSON.stringify(state));const queue=new EditorQueue([file]);t.after(()=>queue.close());await queue.ready;
  const rpc=new EventEmitter(),calls=[],mutations=[];
  rpc.request=async(method,params)=>{calls.push({method,params});if(method==='thread/read')return {thread:{id:params.threadId}};if(method==='thread/queue/list')return {data:[],nextCursor:null};throw Error('Unexpected native writer request: '+method);};
  const hosts={status:()=>({writable:true}),async request(target,method,params){
    assert.equal(target,file);assert.equal(method,'mutate');mutations.push(params);
    const json=JSON.stringify(state.thread);assert.equal(params.expectedRevision,createHash('sha256').update(json).digest('hex'));
    const {expectedRevision,...request}=params;
    state=operations.applyQueueOperation(state,{...request,expectedJson:json});await fs.writeFile(file,JSON.stringify(state));
    return {revision:createHash('sha256').update(JSON.stringify(state.thread||[])).digest('hex')};
  }};
  const service=new BridgeService(rpc,{nativeQueueControls:true},{editorQueue:queue,editorHosts:hosts});
  return {service,queue,hosts,file,calls,mutations,state:()=>state};
}

test('confirmed fallback removes only its unchanged failed copy through the native coordinator',async t=>{
  const f=await fixture(t);t.after(()=>f.service.dispose());
  f.state().thread[0].pausedReason='Native send failed';await fs.writeFile(f.file,JSON.stringify(f.state()));await f.queue.load(f.file);
  const row=structuredClone(f.state().thread[0]);await f.service.reconcileNativeFallback('thread',row,{status:'queued',queuedId:'accepted'});
  assert.deepEqual(f.state().thread.map(row=>row.id),['two']);assert.equal(f.state().other[0].id,'other');
  assert.equal(f.mutations[0].kind,'remove');assert.equal(f.calls.length,0);
});

test('fallback cleanup keeps a concurrently edited native copy and never starts or steers it',async t=>{
  const f=await fixture(t);t.after(()=>f.service.dispose());f.state().thread[0].pausedReason='failed';
  const original=structuredClone(f.state().thread[0]);f.state().thread[0].text='Changed';await fs.writeFile(f.file,JSON.stringify(f.state()));await f.queue.load(f.file);
  await assert.rejects(f.service.reconcileNativeFallback('thread',original,{status:'queued'}),error=>error.code==='native_queue_conflict');assert.equal(f.mutations.length,0);assert.equal(f.calls.length,0);
});

test('drained fallback queues restore controls for remaining native messages during an active turn',async t=>{
  const f=await fixture(t);t.after(()=>f.service.dispose());f.service.nativeFallbackThreads.add('thread');f.service.nativeFallbackIds.add('already-retired');
  const view=await f.service.queue('thread');assert.equal(view.data[0].nativeControls,true);assert.equal(f.service.nativeFallbackThreads.has('thread'),false);
});

test('experimental native storage mutations preserve photos and other chats without claiming the editor writer',async t=>{
  const f=await fixture(t);let view=await f.service.queue('thread'),row=view.data[0];
  assert.equal(row.nativeControls,true);assert.equal(JSON.stringify(view).includes(f.file),false);
  await f.service.changeQueued('thread',{queuedId:row.id,action:'edit',text:'Updated caption',queueRevision:row.controls.revision});
  assert.equal(f.state().thread[0].text,'Updated caption');assert.equal(f.state().thread[0].context.imageAttachments[0].id,'photo');assert.deepEqual(f.state().thread[0].futureField,{keep:true});
  await assert.rejects(f.service.changeQueued('thread',{queuedId:row.id,action:'delete',nativeRevision:row.nativeRevision}),error=>error.code==='native_queue_conflict');
  view=await f.service.queue('thread');row=view.data[1];
  await f.service.changeQueued('thread',{queuedId:row.id,action:'reorder',position:1,expectedOrder:view.data.map(q=>q.id),nativeRevision:row.nativeRevision});
  assert.deepEqual(f.state().thread.map(q=>q.id),['two','one']);
  row=(await f.service.queue('thread')).data[0];await f.service.changeQueued('thread',{queuedId:row.id,action:'delete',nativeRevision:row.nativeRevision});
  assert.deepEqual(f.state().thread.map(q=>q.id),['one']);assert.deepEqual(f.state().other,[{id:'other',text:'Another chat'}]);assert.equal(f.mutations.length,3);
  assert.ok(f.calls.every(call=>['thread/read','thread/queue/list'].includes(call.method)));assert.ok(f.calls.filter(call=>call.method==='thread/read').every(call=>call.params.includeTurns===false));
});

test('unsupported, delivering, failed and changed native queues cannot be edited or sent through a different queue',async t=>{
  const f=await fixture(t),row=(await f.service.queue('thread')).data[0],body={queuedId:row.id,action:'edit',text:'Changed',nativeRevision:row.nativeRevision};
  f.hosts.status=()=>({writable:false});assert.equal((await f.service.queue('thread')).data[0].nativeControls,false);await assert.rejects(f.service.changeQueued('thread',body));
  f.hosts.status=()=>({writable:true});f.service.nativeFallbackIds.add('one');await assert.rejects(f.service.changeQueued('thread',body),error=>error.code==='native_queue_busy');f.service.nativeFallbackIds.clear();
  f.state().thread[0].pausedReason='Could not be sent';await fs.writeFile(f.file,JSON.stringify(f.state()));await f.queue.load(f.file);
  const updated=(await f.service.queue('thread')).data[0];assert.equal(updated.nativeControls,false);
  await assert.rejects(f.service.changeQueued('thread',{...body,nativeRevision:updated.nativeRevision}),error=>error.code==='native_queue_busy');
  await assert.rejects(f.service.changeQueued('thread',{...body,action:'start'}));assert.equal(f.mutations.length,0);
});

test('native composer mutations respect an explicit opt-out even with a corrected helper',async t=>{
  const f=await fixture(t);f.service.config.nativeQueueControls=false;
  const row=(await f.service.queue('thread')).data[0];assert.equal(row.nativeControls,false);
  for(const action of ['edit','delete','reorder'])await assert.rejects(f.service.changeQueued('thread',{queuedId:row.id,action,text:'Do not mutate',nativeRevision:row.nativeRevision}),error=>error.code==='native_queue_unsupported');
  assert.equal(f.mutations.length,0);assert.equal(f.state().thread[0].text,'Keep context');
});

test('native fallback and native queue edits share the same per-thread operation lock',async t=>{
  const f=await fixture(t),row=(await f.service.queue('thread')).data[0];let release,started;
  const began=new Promise(resolve=>started=resolve);
  f.service.fallbackNativeLocked=async()=>{started();await new Promise(resolve=>release=resolve);f.service.nativeFallbackIds.add('one');return {status:'queued'};};
  const fallback=f.service.fallbackNative('thread',{id:'one'});await began;
  const edit=f.service.changeQueued('thread',{queuedId:row.id,action:'edit',text:'Must not race delivery',nativeRevision:row.nativeRevision});
  const rejected=assert.rejects(edit,error=>error.code==='native_queue_busy');assert.equal(f.mutations.length,0);release();await fallback;await rejected;assert.equal(f.mutations.length,0);
});

test('a connected corrected native helper exposes controls without a separate opt-in',async t=>{
 const f=await fixture(t);delete f.service.config.nativeQueueControls;const row=(await f.service.queue('thread')).data[0];assert.equal(row.nativeControls,true);
 await f.service.changeQueued('thread',{queuedId:row.id,action:'edit',text:'Default enabled caption',nativeRevision:row.nativeRevision});assert.equal(f.state().thread[0].text,'Default enabled caption');assert.equal(f.state().thread[0].context.prompt,'Default enabled caption');assert.equal(f.mutations.length,1);
});


test('a pending external fallback does not disable unrelated native messages after its failed copy retired',async t=>{
  const f=await fixture(t);t.after(()=>f.service.dispose());
  const original=f.service.rpc.request;
  f.service.rpc.request=(method,params)=>method==='thread/queue/list'?Promise.resolve({data:[{id:'external_waiting',input:[{type:'text',text:'Pending fallback'}]}],nextCursor:null}):original(method,params);
  f.service.nativeFallbackThreads.add('thread');f.service.nativeFallbackIds.add('retired_copy');
  const row=(await f.service.queue('thread')).data.find(row=>row.id==='editor-one');
  assert.equal(f.service.nativeFallbackThreads.has('thread'),true);
  assert.equal(row.controls.edit,true);assert.equal(row.controls.delete,true);assert.equal(row.controls.reorder,true);
  await f.service.changeQueued('thread',{queuedId:row.id,action:'edit',text:'Still controllable',queueRevision:row.controls.revision});
  assert.equal(f.state().thread[0].context.prompt,'Still controllable');assert.equal(f.state().thread[0].context.imageAttachments[0].id,'photo');
  assert.equal(f.calls.some(call=>/queue\/(add|start)$|turn\/steer/.test(call.method)),false);
});

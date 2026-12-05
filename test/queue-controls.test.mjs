import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {queueControls,inputRevision} from '../src/queue-controls.mjs';
import {BridgeService} from '../src/service.mjs';

test('both queue origins expose the same actions and caption editing for photos',()=>{
  const input=[{type:'text',text:'Caption',text_elements:[]},{type:'localImage',path:'fixture.png'}];
  const [composer,submission]=queueControls([{id:'editor-one',source:'editor',input},{id:'two',input}],{nativeControls:true,nativeDispatch:true,nativeRevision:'a'.repeat(64)});
  for(const row of [composer,submission]){
    assert.equal(row.controls.editText,'Caption');
    for(const action of ['edit','delete','reorder','dispatch'])assert.equal(row.controls[action],true);
  }
  assert.equal(composer.controls.revision,'a'.repeat(64));
  assert.equal(submission.controls.revision,inputRevision(input));
  const disconnected=queueControls([composer],{nativeControls:false,nativeDispatch:false});
  assert.equal(disconnected[0].controls.delete,false);
  assert.equal(disconnected[0].controls.dispatch,false);
});
test('one failed native delivery does not disable healthy controls for the whole queue',async t=>{
 const rpc=new EventEmitter();rpc.request=async()=>({data:[],nextCursor:null});
 const rows=[{id:'editor-failed',clientUserMessageId:'failed',source:'editor',input:[{type:'text',text:'Failed'}]},{id:'editor-next',clientUserMessageId:'next',source:'editor',input:[{type:'text',text:'Next'}]}];
 const editorQueue={read:async()=>rows,failed:async()=>[{id:'failed'}],scope:async()=>({file:'fixture',revision:'a'.repeat(64),ids:['failed','next']}),errors:new Map()};
 const service=new BridgeService(rpc,{nativeQueuedDispatch:true},{editorQueue,editorHosts:{status:()=>({writable:true,nativeDispatchVersion:1})}});t.after(()=>service.dispose());
 const queue=await service.queue('thread');
 assert.equal(queue.data.length,2);
 assert.equal(queue.data[0].controls.edit,false);assert.match(queue.data[0].controls.unavailable,/delivery recovery/);
 const next=queue.data[1];assert.equal(next.controls.edit,true);assert.equal(next.controls.delete,true);assert.equal(next.controls.reorder,false);assert.equal(next.controls.unavailable,null);
});

test('caption edits retain exact images, metadata and identity, and reject concurrent attachment changes',async t=>{
  const rpc=new EventEmitter(),calls=[];
  const input=[{type:'localImage',path:'original.png',detail:'original'},{type:'text',text:'Old caption',text_elements:[],futureField:{keep:true}}];
  rpc.request=async(method,params)=>{calls.push({method,params});return method==='thread/queue/list'?{data:[{id:'one',input,clientUserMessageId:'original-identity'}]}:{};};
  const service=new BridgeService(rpc,{});t.after(()=>service.dispose());
  const body={action:'edit',queuedId:'one',text:'New caption',expectedText:'Old caption',queueRevision:inputRevision(input)};
  await service.changeQueued('thread',body);
  const update=calls.find(call=>call.method==='thread/queue/update');
  assert.deepEqual(update.params,{threadId:'thread',queuedSubmissionId:'one',input:[input[0],{...input[1],text:'New caption'}]});
  assert.equal(calls.some(call=>/queue\/(add|delete|start)$/.test(call.method)),false);
  input[0]={...input[0],path:'changed.png'};
  await assert.rejects(service.changeQueued('thread',body),/changed/);
  assert.equal(calls.filter(call=>call.method==='thread/queue/update').length,1);
});

import test from 'node:test';import assert from 'node:assert/strict';
import {applyQueueOperation} from '../editor-owner/queue-operations.cjs';
const fixture=()=>({thread:[{id:'one',text:'First',context:{imageAttachments:[{src:'fixture-photo',extra:'preserved'}],permissions:{native:true}},futureField:{keep:true}},{id:'two',text:'Second'}],other:[{id:'other',text:'Other chat'}]});
const request=(state,extra)=>({threadId:'thread',expectedJson:JSON.stringify(state.thread),...extra});
test('native edit/reorder/remove retain identities, photos, permissions, future fields and other chats',()=>{
 const state=fixture(),before=JSON.stringify(state);
 const reordered=applyQueueOperation(state,request(state,{kind:'reorder',order:['two','one']}));
 assert.equal(reordered.thread[1],state.thread[0]);assert.equal(reordered.other,state.other);
 const edited=applyQueueOperation(reordered,request(reordered,{kind:'edit',id:'one',text:'Edited'}));
 assert.equal(edited.thread[1].id,'one');assert.equal(edited.thread[1].context,state.thread[0].context);assert.equal(edited.thread[1].futureField,state.thread[0].futureField);
 const removed=applyQueueOperation(edited,request(edited,{kind:'remove',id:'two'}));assert.deepEqual(removed.thread.map(row=>row.id),['one']);
 const empty=applyQueueOperation(removed,request(removed,{kind:'remove',id:'one'}));assert.equal(Object.hasOwn(empty,'thread'),false);assert.equal(empty.other,state.other);
 assert.equal(JSON.stringify(state),before);
});
test('a stale same-chat edit is rejected while a concurrent other-chat edit is retained',()=>{
 const state=fixture(),old=request(state,{kind:'edit',id:'one',text:'Late edit'});
 const changed=applyQueueOperation(state,request(state,{kind:'reorder',order:['two','one']}));
 assert.throws(()=>applyQueueOperation(changed,old),error=>error.code==='native_queue_conflict');
 const different={...state,other:[{id:'other',text:'Concurrent other change'}]};
 assert.equal(applyQueueOperation(different,old).other,different.other);
});
test('native operations refuse incomplete order, ambiguous IDs and uncertain in-flight delivery',()=>{
 const state=fixture();
 for(const order of [['one'],['one','one'],['one','missing']])assert.throws(()=>applyQueueOperation(state,request(state,{kind:'reorder',order})));
 for(const extra of [{preparation:{}},{submission:{status:'sending'}},{submission:{status:'outcome-unknown'}}]){
  const busy={thread:[{...state.thread[0],...extra},state.thread[1]]};
  for(const operation of [{kind:'remove',id:'one'},{kind:'edit',id:'one',text:'New'},{kind:'reorder',order:['two','one']}])assert.throws(()=>applyQueueOperation(busy,request(busy,operation)),error=>error.code==='native_queue_busy');
 }
 const duplicate={thread:[state.thread[0],state.thread[0]]};assert.throws(()=>applyQueueOperation(duplicate,request(duplicate,{kind:'remove',id:'one'})),error=>error.code==='native_queue_unsupported');
});
test('native queue operations validate scope and reject unknown operation fields without mutation',()=>{
 const state=fixture(),before=JSON.stringify(state);
 for(const extra of [{kind:'eval',code:'bad'},{kind:'constructor'},{kind:'toString'},{kind:'__proto__'},{kind:'edit',id:'one',text:'New',context:{}},{kind:'edit',id:'one',text:''},{kind:'remove',id:'one',threadId:'__proto__'},{kind:'reorder',order:['one','two'],threadId:'constructor'}])assert.throws(()=>applyQueueOperation(state,request(state,extra)),error=>error.code==='invalid_native_queue_operation');
 assert.equal(JSON.stringify(state),before);assert.equal({}.polluted,undefined);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {SharedEditor} from '../src/shared-editor.mjs';

function fixture(loaded=['phone']){
  const rpc=new EventEmitter(),writes=[];rpc.calls=[];rpc.connect=async()=>{};rpc.close=()=>{};
  rpc.request=async(method,params)=>{rpc.calls.push({method,params});if(method==='thread/loaded/list')return {data:loaded};if(method==='thread/resume')return {thread:{id:params.threadId,status:{type:'active'}}};return {turnId:'same-running-turn'};};
  rpc.respond=async(id,result)=>rpc.calls.push({id,result});
  return {rpc,writes,shared:new SharedEditor({rpc,write:m=>writes.push(m)})};
}
test('a returning editor rejoins a loaded phone fallback without moving its running turn',async()=>{
  const {rpc,writes,shared}=fixture();assert.equal(await shared.adopt({id:9,method:'thread/resume',params:{threadId:'phone',excludeTurns:true}}),true);
  assert.equal(writes[0].id,9);assert.equal(writes[0].result.thread.status.type,'active');
  await shared.dispatch({id:10,method:'turn/steer',params:{threadId:'phone',expectedTurnId:'same-running-turn',input:[{type:'text',text:'Continue'}]}});
  assert.equal(rpc.calls.at(-1).params.expectedTurnId,'same-running-turn');
  assert.equal(rpc.calls.some(c=>['turn/start','turn/interrupt'].includes(c.method)),false);
});
test('a lock in an unrelated app is never mistaken for a managed phone fallback',async()=>{
  const {rpc,shared}=fixture([]);assert.equal(await shared.adopt({id:1,method:'thread/resume',params:{threadId:'foreign'}}),false);
  assert.equal(rpc.calls.some(c=>c.method==='thread/resume'),false);
});

test('native permissions, Plan mode, photos and future protocol fields are forwarded intact',async()=>{
  const {rpc,shared}=fixture();await shared.adopt({id:1,method:'thread/resume',params:{threadId:'phone'}});
  const params={threadId:'phone',input:[{type:'localImage',path:'C:/picture.png'}],approvalPolicy:'on-request',permissions:':workspace',collaborationMode:{mode:'plan',settings:{model:'native-model'}},futureNativeField:{opaque:true}};
  await shared.dispatch({id:2,method:'turn/start',params});assert.strictEqual(rpc.calls.at(-1).params,params);
});
test('native and phone server question IDs cannot collide and only joined-thread events are forwarded',async()=>{
  const {rpc,writes,shared}=fixture();await shared.adopt({id:1,method:'thread/resume',params:{threadId:'phone'}});writes.length=0;
  rpc.emit('request',{id:7,method:'item/tool/requestUserInput',params:{threadId:'phone'}});const question=writes[0];assert.notEqual(question.id,7);
  await shared.dispatch({id:question.id,result:{answers:{choice:{answers:['A']}}}});assert.equal(rpc.calls.at(-1).id,7);
  rpc.emit('notification',{method:'item/agentMessage/delta',params:{threadId:'foreign',delta:'other'}});assert.equal(writes.length,1);
  rpc.emit('notification',{method:'item/agentMessage/delta',params:{threadId:'phone',delta:'visible'}});assert.equal(writes.length,2);
});

test('a joined editor can read full item history when the backend leaves the item endpoint unimplemented',async()=>{
  const {rpc,writes,shared}=fixture();await shared.adopt({id:1,method:'thread/resume',params:{threadId:'phone'}});writes.length=0;
  const original=rpc.request;
  rpc.request=async(method,params)=>{
    if(method==='thread/items/list')throw Object.assign(Error('thread/items/list is not supported yet'),{code:-32601});
    if(method==='thread/turns/list'){assert.equal(params.itemsView,'full');return {data:[{id:'turn',itemsView:'full',items:[{id:'user',type:'userMessage',clientId:'original',content:[{type:'image',url:'original-photo'}]}]}],nextCursor:null,backwardsCursor:'turn-anchor'};}
    return original(method,params);
  };
  await shared.dispatch({id:'native-history',method:'thread/items/list',params:{threadId:'phone',limit:100,sortDirection:'desc'}});
  assert.equal(writes[0].id,'native-history');assert.equal(writes[0].result.data[0].item.clientId,'original');assert.equal(writes[0].result.data[0].item.content[0].url,'original-photo');
  assert.equal(rpc.calls.some(c=>/turn\/(?:start|steer|interrupt)|thread\/queue\//.test(c.method)),false);
});

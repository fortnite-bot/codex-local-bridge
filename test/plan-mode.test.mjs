import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { BridgeService } from '../src/service.mjs';

function fixture(t) {
  const rpc = new EventEmitter(), calls = [];
  rpc.epoch = 1;
  rpc.request = async (method, params) => { calls.push({method,params}); return {}; };
  const service = new BridgeService(rpc, {workspaces:[]});
  service.subscribed.set('chat',1);
  service.settings.set('chat',{model:'existing-model',collaborationMode:{mode:'default',settings:{model:'existing-model',reasoning_effort:'xhigh',developer_instructions:'previous mode instructions'}}});
  t.after(()=>service.dispose());
  return {service,calls};
}
test('Plan changes preserve the model and effort and request native built-in mode instructions',async t=>{
  const {service,calls}=fixture(t);
  await service.setPlanMode('chat',true);
  assert.deepEqual(calls,[{method:'thread/settings/update',params:{threadId:'chat',collaborationMode:{mode:'plan',settings:{model:'existing-model',reasoning_effort:'xhigh',developer_instructions:null}}}}]);
  await service.setPlanMode('chat',false);
  assert.equal(calls[1].params.collaborationMode.settings.reasoning_effort,'xhigh');
  assert.equal(calls[1].params.collaborationMode.mode,'default');
  assert.equal(calls.some(c=>c.params.approvalPolicy||c.params.sandboxPolicy),false);
});
test('Implement validates the current completed plan before mode or turn mutations',async t=>{
  const {service,calls}=fixture(t);
  const valid={activeTurn:null,turns:[{id:'turn',status:'completed'}],items:[{turnId:'turn',item:{id:'plan',type:'plan',text:'Synthetic plan'}}]};
  let detail=valid;
  service.read=async()=>detail;
  for(const changed of [{...valid,activeTurn:{id:'running'}},{...valid,turns:[{id:'newer',status:'completed'}]},{...valid,items:[]}, {...valid,items:[{turnId:'turn',item:{type:'userMessage',id:'steer'}},...valid.items]}, {...valid,items:[{turnId:'turn',item:{type:'plan',id:'newer_plan'}},...valid.items]}]){
    detail=changed;await assert.rejects(service.implementPlan('chat',{planId:'plan',turnId:'turn',requestId:'request'}),/plan changed/);
  }
  assert.equal(calls.length,0);
  detail=valid;
  service.send=async(id,body)=>{calls.push({method:'send',id,body});return {turnId:'implementation'};};
  assert.deepEqual(await service.implementPlan('chat',{planId:'plan',turnId:'turn',requestId:'original_request'}),{turnId:'implementation'});
  assert.equal(calls[0].params.collaborationMode.mode,'default');
  assert.deepEqual(calls[1],{method:'send',id:'chat',body:{text:'Please implement the plan.',mode:'start',requestId:'original_request'}});
});

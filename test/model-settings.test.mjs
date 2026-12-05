import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {BridgeService} from '../src/service.mjs';
import {nativeModels,modelSettingsRevision,selectedModelSettings} from '../src/model-settings.mjs';

const row=(model,efforts=['low','high'])=>({id:model,model,displayName:model+' display',defaultReasoningEffort:'low',supportedReasoningEfforts:efforts.map(reasoningEffort=>({reasoningEffort,description:reasoningEffort+' description'}))});
const catalogue={data:[row('synthetic-sol'),row('synthetic-astra',['high','ultra'])]};
const settings=()=>({model:'synthetic-sol',effort:'high',serviceTier:'default',permissions:'existing-permissions',collaborationMode:{mode:'plan',settings:{model:'synthetic-sol',reasoning_effort:'high',developer_instructions:'Native instructions must remain intact'}}});
const selection=saved=>({requestId:'synthetic_request',model:'synthetic-astra',effort:'ultra',expectedRevision:modelSettingsRevision(saved)});

test('model catalogue follows native pagination on the original owner without loading a writer',async()=>{
  const calls=[],owner={},rpc={hub:{routes:new Map([['synthetic_chat',owner]]),request:async(target,method,params)=>{
    assert.equal(target,owner);assert.equal(method,'model/list');assert.equal(params.includeHidden,false);calls.push(params);
    return params.cursor?{data:[row('synthetic-astra'),{...row('hidden'),hidden:true}]}:{data:[row('synthetic-sol')],nextCursor:'second'};
  }},request:()=>{throw Error('Must not query the fallback owner');}};
  const result=await nativeModels(rpc,'synthetic_chat');assert.deepEqual(result.data.map(row=>row.model),['synthetic-sol','synthetic-astra']);assert.equal(calls[1].cursor,'second');
  assert.equal(result.data[0].displayName,'synthetic-sol display');
  assert.deepEqual(result.data[0].supportedReasoningEfforts.map(row=>row.reasoningEffort),['low','high']);
});

test('incomplete or cyclic catalogues fail instead of presenting a partial model list',async()=>{
  await assert.rejects(nativeModels({request:async()=>({data:[row('one')],nextCursor:'same'})}),/did not finish/);
  await assert.rejects(nativeModels({request:async()=>({})}),/could not be loaded/);
});

test('model changes preserve Plan instructions and never introduce permissions or service-tier changes',()=>{
  const saved=settings(),update=selectedModelSettings(selection(saved),saved,catalogue);
  assert.deepEqual(update,{model:'synthetic-astra',effort:'ultra',collaborationMode:{mode:'plan',settings:{model:'synthetic-astra',reasoning_effort:'ultra',developer_instructions:'Native instructions must remain intact'}}});
  assert.equal(saved.model,'synthetic-sol');assert.equal(saved.effort,'high');
  assert.equal(update.permissions,undefined);assert.equal(update.serviceTier,undefined);
});

test('forged models, unsupported efforts, extra settings and stale editor revisions are rejected',()=>{
  const saved=settings(),body=selection(saved);
  for(const fields of [{model:'invented'},{effort:'max'},{permissions:'full'},{serviceTier:'priority'},{planMode:false},{expectedRevision:'a'.repeat(64)}])
    assert.throws(()=>selectedModelSettings({...body,...fields},saved,catalogue));
  assert.throws(()=>selectedModelSettings({...body,expectedRevision:null},saved,catalogue));
  for(const value of [null,undefined,[], 'invalid'])assert.throws(()=>selectedModelSettings(value,saved,catalogue),error=>error.status===400);
  assert.notEqual(modelSettingsRevision(saved),modelSettingsRevision({...saved,collaborationMode:{...saved.collaborationMode,mode:'default'}}));
});

test('service writes future-turn settings only and retains a later native settings notification',async t=>{
  const rpc=new EventEmitter(),calls=[];rpc.epoch=1;
  const service=new BridgeService(rpc,{workspaces:[]});t.after(()=>service.dispose());
  service.subscribed.set('synthetic_chat',1);const saved=settings();service.settings.set('synthetic_chat',saved);
  rpc.request=async(method,params)=>{
    calls.push({method,params});
    if(method==='model/list')return catalogue;
    assert.equal(method,'thread/settings/update');
    rpc.emit('notification',{method:'thread/settings/updated',params:{threadId:'synthetic_chat',threadSettings:{model:'later-native-choice',effort:'low'}}});
    return {};
  };
  await service.setModelSettings('synthetic_chat',selection(saved));
  assert.deepEqual(calls.map(row=>row.method),['model/list','thread/settings/update']);
  assert.equal(calls[1].params.collaborationMode.mode,'plan');
  assert.equal(service.settings.get('synthetic_chat').model,'later-native-choice');
});

test('invalid selection cannot resume or mutate an unloaded native chat',async t=>{
  const rpc=new EventEmitter(),calls=[];rpc.epoch=1;rpc.request=async method=>{calls.push(method);assert.equal(method,'model/list');return catalogue;};
  const service=new BridgeService(rpc,{workspaces:[]});t.after(()=>service.dispose());
  await assert.rejects(service.setModelSettings('synthetic_chat',{...selection(null),model:'invented'}));
  assert.deepEqual(calls,['model/list']);
});

test('new chats validate model and effort before creation and apply them before the first Plan turn',async t=>{
  const rpc=new EventEmitter(),calls=[];rpc.epoch=1;
  rpc.request=async(method,params)=>{
    calls.push({method,params});
    if(method==='model/list')return catalogue;
    if(method==='thread/start')return {thread:{id:'synthetic_chat'},model:params.model,reasoningEffort:'low'};
    if(method==='turn/start')return {turn:{id:'synthetic_turn',status:'inProgress'}};
    assert.equal(method,'thread/settings/update');return {};
  };
  const service=new BridgeService(rpc,{workspaces:[process.cwd()]});t.after(()=>service.dispose());
  const input={workspace:process.cwd(),text:'Synthetic request',model:'synthetic-astra',effort:'ultra',planMode:true};
  await assert.rejects(service.create({...input,effort:'max'}));assert.deepEqual(calls.map(row=>row.method),['model/list']);
  calls.length=0;await service.create(input);
  assert.deepEqual(calls.map(row=>row.method),['model/list','thread/start','thread/settings/update','thread/settings/update','turn/start']);
  assert.equal(calls[2].params.effort,'ultra');assert.equal(calls[4].params.collaborationMode.settings.model,'synthetic-astra');assert.equal(calls[4].params.collaborationMode.settings.reasoning_effort,'ultra');
  assert.equal(calls[4].params.collaborationMode.mode,'plan');
});

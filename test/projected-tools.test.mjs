import test from 'node:test';
import assert from 'node:assert/strict';
import {SavedTimeline} from '../src/saved-timeline.mjs';
import {ItemHistory} from '../src/item-history.mjs';
import {LiveState} from '../public/live-state.js';
import {BridgeService} from '../src/service.mjs';
import {EventEmitter} from 'node:events';

const record=(type,payload)=>({type,payload});
function fixture({commands=1,leadingImage=false}={}){
  const timeline=new SavedTimeline('thread');
  const event=(type,fields)=>timeline.consume(record('event_msg',{type,...fields}));
  if(leadingImage){event('task_started',{turn_id:'previous'});event('user_message',{message:'',images:['photo']});event('task_complete',{turn_id:'previous'});}
  event('task_started',{turn_id:'turn'});
  event('user_message',{message:'Run a command',client_id:'client'});
  event('agent_message',{message:'Working',phase:'commentary'});
  for(let n=0;n<commands;n++){
    timeline.consume(record('response_item',{type:'function_call',name:'exec_command',call_id:'call_'+n,arguments:JSON.stringify({cmd:'echo '+n})}));
    timeline.consume(record('response_item',{type:'function_call_output',call_id:'call_'+n,output:'Command result '+n}));
  }
  event('agent_message',{message:'Done',phase:'final_answer'});event('task_complete',{turn_id:'turn'});
  const turn={id:'turn',status:'completed',itemsView:'full',items:[
    {id:'item-1',type:'userMessage',clientId:'client',content:[{type:'text',text:'Run a command'}]},
    {id:'item-2',type:'agentMessage',phase:'commentary',text:'Working'},
    {id:'item-3',type:'agentMessage',phase:'final_answer',text:'Done'}
  ]};
  if(leadingImage)for(let n=0;n<turn.items.length;n++)turn.items[n].id='item-'+(n+2);
  return {timeline,turn,event};
}
test('completed projected turns recover saved commands between exact native message anchors',()=>{
  const {timeline,turn}=fixture(),recovered=timeline.projectedTools.recover(turn);
  assert.deepEqual(recovered.items.map(item=>item.type),['userMessage','agentMessage','savedToolCall','agentMessage']);
  assert.equal(recovered.items[2].commandPreview,'echo 0');assert.equal(recovered.items[2].bridgeRecoveredTurn,'turn');
  assert.equal(recovered.items[0],turn.items[0]);assert.equal(recovered.items[3],turn.items[2]);
  assert.equal(turn.items.length,3,'Original native result must stay untouched');
});
test('image-only messages preserve subsequent public ordinals without recovering unverified image turns',()=>{
  const {timeline,turn}=fixture({leadingImage:true});
  const recovered=timeline.projectedTools.recover(turn);
  assert.equal(recovered.items.filter(item=>item.type==='savedToolCall').length,1);
  assert.equal(recovered.items[0].id,'item-2');
});
test('recovery rejects active turns, changed ordinals, phase/content/turn mismatches and native tools',()=>{
  const {timeline,turn}=fixture();
  for(const changed of [
    {...turn,status:'inProgress'}, {...turn,id:'other'},
    {...turn,items:turn.items.map((item,n)=>n===1?{...item,id:'item-3'}:item)},
    {...turn,items:turn.items.map((item,n)=>n===1?{...item,phase:'final_answer'}:item)},
    {...turn,items:turn.items.map((item,n)=>n===1?{...item,text:'Changed'}:item)},
    {...turn,items:turn.items.map((item,n)=>n===0?{...item,clientId:'other'}:item)},
    {...turn,items:[...turn.items].reverse()},
    {...turn,items:[...turn.items,{id:'native',type:'commandExecution'}]}
  ])assert.equal(timeline.projectedTools.recover(changed),changed);
});
test('completed recovery waits for all public messages and tool completion to be saved',()=>{
  const {timeline,turn}=fixture();
  const missing={...turn,items:turn.items.slice(1)};assert.equal(timeline.projectedTools.recover(missing),missing);
  timeline.rows.find(row=>row.item.type==='savedToolCall').item.status='Running';
  assert.equal(timeline.projectedTools.recover(turn),turn);
});
test('recovered tools paginate inside a long turn without truncating commands or repeating anchors',async()=>{
 for(const direction of ['asc','desc']){
  const {timeline,turn}=fixture({commands:72});
  const rpc={epoch:1,request:async method=>{
    if(method==='thread/items/list')throw Object.assign(Error('thread/items/list not supported'),{code:-32601});
    assert.equal(method,'thread/turns/list');return {data:[turn],nextCursor:null,backwardsCursor:'same-turn'};
  }};
  const history=new ItemHistory(rpc,{completeTurn:async(id,value)=>timeline.projectedTools.recover(value)});
  const first=await history.list({threadId:'thread',limit:50,sortDirection:direction});
  const second=await history.list({threadId:'thread',limit:50,sortDirection:direction,cursor:first.nextCursor});
  const items=[...first.data,...second.data].map(entry=>entry.item);
  assert.equal(items.length,75);assert.equal(new Set(items.map(item=>item.id)).size,75);
  assert.equal(items.filter(item=>item.type==='savedToolCall').length,72);assert.equal(second.nextCursor,null);
  assert.equal(items[0].id,direction==='desc'?'item-3':'item-1');assert.equal(items.at(-1).id,direction==='desc'?'item-1':'item-3');
  const reverse=await history.list({threadId:'thread',limit:100,sortDirection:direction==='desc'?'asc':'desc',cursor:second.backwardsCursor});
  assert.deepEqual(reverse.data.map(entry=>entry.item.id),items.slice(0,50).reverse().map(item=>item.id));
 }
});
test('an already-open view replaces old native cards with recovered tools in chronological order',()=>{
  const live=new LiveState();live.envelope({streamId:'old'});
  live.snapshot([{id:'before',type:'agentMessage'},{id:'working',type:'agentMessage'},{id:'native',type:'commandExecution',bridgeTurnId:'turn'},{id:'done',type:'agentMessage'},{id:'later',type:'agentMessage'}],20);
  live.envelope({streamId:'new'});
  live.snapshot([{id:'working',type:'agentMessage'},{id:'saved',type:'savedToolCall',bridgeRecoveredTurn:'turn'},{id:'done',type:'agentMessage'}],1);
  assert.deepEqual([...live.items.keys()],['before','working','saved','done','later']);
  assert.equal(live.event({streamId:'new',revision:2,method:'item/completed',params:{turnId:'turn',item:{id:'native',type:'commandExecution'}}}),false);
  assert.equal(live.event({streamId:'new',revision:3,method:'item/started',params:{turnId:'next',item:{id:'new-tool',type:'commandExecution'}}}),true);
});
test('recovery cannot delete newer native output, and a complete native history can supersede recovery',()=>{
  const live=new LiveState();live.event({revision:5,method:'item/completed',params:{turnId:'turn',item:{id:'native',type:'commandExecution'}}});
  const saved={id:'saved',type:'savedToolCall',bridgeRecoveredTurn:'turn'};live.snapshot([saved],4);
  assert.deepEqual([...live.items.keys()],['native']);
  live.snapshot([saved],6);assert.deepEqual([...live.items.keys()],['saved']);
  live.snapshot([{id:'native',type:'commandExecution',bridgeTurnId:'turn'}],5);assert.deepEqual([...live.items.keys()],['saved']);
  live.snapshot([{id:'native',type:'commandExecution',bridgeTurnId:'turn'}],7);
  assert.deepEqual([...live.items.keys()],['native']);
});
test('connected service recovery preserves native messages and controls while replacing completed live tool copies',async()=>{
  const {timeline,turn}=fixture(),rpc=new EventEmitter(),savedQuestions=new EventEmitter();rpc.epoch=1;
  savedQuestions.files=new Map([['thread',{path:'fixture.jsonl',timeline}]]);savedQuestions.read=async()=>[];
  const calls=[];rpc.request=async(method,params)=>{
    calls.push(method);
    if(method==='thread/read')return {thread:{id:'thread',path:'fixture.jsonl',status:{type:'idle'}}};
    if(method==='thread/items/list')throw Object.assign(Error('thread/items/list not supported'),{code:-32601});
    if(method==='thread/turns/list')return {data:[turn],nextCursor:null};
    if(method==='thread/queue/list')return {data:[]};
    if(method==='thread/goal/get')return {goal:null};
    throw Error('Unexpected method '+method);
  };
  const service=new BridgeService(rpc,{},{savedQuestions});service.subscribed.set('thread',1);
  service.liveItems.set('thread',new Map([['native-tool',{turnId:'turn',item:{id:'native-tool',type:'commandExecution'}}]]));
  const detail=await service.read('thread',undefined,{connect:false});
  assert.equal(detail.controlled,true);assert.equal(detail.activeTurn,null);assert.equal(detail.historyView,'full');
  assert.equal(detail.items.filter(entry=>entry.item.type==='savedToolCall').length,1);
  assert.equal(detail.items.some(entry=>entry.item.id==='native-tool'),false);
  assert.deepEqual(detail.items.filter(entry=>entry.item.type==='agentMessage').map(entry=>entry.item.id),['item-3','item-2']);
  assert.equal(calls.filter(method=>method==='thread/read').length,1);
  assert.equal(calls.some(method=>/resume|steer|interrupt|queue\/add/.test(method)),false);
});

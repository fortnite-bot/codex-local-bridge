import test from 'node:test';
import assert from 'node:assert/strict';
import {ItemHistory} from '../src/item-history.mjs';

function fixture(){
  const turns=[{id:'one',itemsView:'full',items:[{id:'a',type:'userMessage',content:[{type:'text',text:'Hi'}]},{id:'b',type:'commandExecution',aggregatedOutput:'Full output'}]},{id:'two',itemsView:'full',items:[{id:'c',type:'userMessage',content:[{type:'image',url:'original'}]},{id:'d',type:'agentMessage',text:'Done'}]}];
  const rpc={epoch:1,calls:[],async request(method,params){this.calls.push({method,params});
    if(method==='thread/items/list')throw Object.assign(Error('thread/items/list is not supported yet'),{code:-32601});
    assert.equal(params.itemsView,'full');
    const direction=params.sortDirection,step=direction==='asc'?1:-1;
    const index=params.cursor?Number(params.cursor.slice(1)):direction==='asc'?0:turns.length-1;
    if(index<0||index>=turns.length)return {data:[],nextCursor:null,backwardsCursor:null};
    return {data:[turns[index]],nextCursor:index+step>=0&&index+step<turns.length?'t'+(index+step):null,backwardsCursor:'t'+index};
  }};
  return {rpc,history:new ItemHistory(rpc)};
}
test('unsupported item pages use exact full native turn items, preserve photos and page in both directions',async()=>{
  for(const direction of ['asc','desc']){
    const {rpc,history}=fixture();let cursor;const ids=[];
    do{const page=await history.list({threadId:'thread',sortDirection:direction,limit:1,...(cursor?{cursor}:{})});ids.push(...page.data.map(e=>e.item.id));cursor=page.nextCursor;}while(cursor);
    assert.deepEqual(ids,direction==='asc'?['a','b','c','d']:['d','c','b','a']);
    assert.equal(rpc.calls.filter(c=>c.method==='thread/items/list').length,1);
    const all=await history.list({threadId:'thread',limit:10,sortDirection:'asc'});
    assert.equal(all.data[1].item.aggregatedOutput,'Full output');assert.equal(all.data[2].item.content[0].url,'original');
  }
});
test('turn filters, exclusive item anchors and reverse cursors keep native item identities',async()=>{
  const {history}=fixture();
  const first=await history.list({threadId:'thread',turnId:'one',sortDirection:'asc',limit:1});
  assert.equal(first.data[0].item.id,'a');
  const next=await history.list({threadId:'thread',turnId:'one',sortDirection:'asc',limit:1,cursor:first.nextCursor});
  assert.equal(next.data[0].item.id,'b');assert.equal(next.nextCursor,null);
  const reverse=await history.list({threadId:'thread',turnId:'one',sortDirection:'desc',limit:10,cursor:next.backwardsCursor});
  assert.deepEqual(reverse.data.map(e=>e.item.id),['a']);
  const anchored=await history.list({threadId:'thread',turnId:'two',sortDirection:'desc',cursor:{type:'item',itemId:'d'}});
  assert.deepEqual(anchored.data.map(e=>e.item.id),['c']);
  await assert.rejects(history.list({threadId:'different',turnId:'one',cursor:first.nextCursor}),/does not match/);
});
test('working native endpoints and permission errors are never replaced by compatibility history',async()=>{
  const expected={data:[],nextCursor:null,backwardsCursor:null},params={threadId:'native',futureField:true};let received;
  const history=new ItemHistory({epoch:1,request:async(method,p)=>{assert.equal(method,'thread/items/list');received=p;return expected;}});
  assert.strictEqual(await history.list(params),expected);assert.strictEqual(received,params);
  history.rpc.request=async()=>{throw Object.assign(Error('Permission denied'),{code:-32600});};
  await assert.rejects(history.list(params),/Permission denied/);
});
test('reconnect probes support again and changed or unknown anchors fail without skipping history',async()=>{
  const {rpc,history}=fixture();const page=await history.list({threadId:'thread',limit:1});
  rpc.epoch++;await history.list({threadId:'thread',limit:1});
  assert.equal(rpc.calls.filter(c=>c.method==='thread/items/list').length,2);
  await assert.rejects(history.list({threadId:'thread',cursor:'unknown'}),/fresh item page/);
  const state=JSON.parse(decodeURIComponent(page.nextCursor.slice('bridge-items-v1:'.length)));state.itemId='missing';
  await assert.rejects(history.list({threadId:'thread',cursor:'bridge-items-v1:'+encodeURIComponent(JSON.stringify(state))}),/no longer available/);
});

test('unsupported capabilities are scoped to each thread owner and rechecked when its route changes',async()=>{
  const {rpc,history}=fixture();let route='first';rpc.epochFor=()=>route;
  await history.list({threadId:'thread',limit:1});
  const original=rpc.request;rpc.request=async(method,params)=>method==='thread/items/list'?{data:[{item:{id:'supported-owner'}}],nextCursor:null}:original.call(rpc,method,params);
  assert.equal((await history.list({threadId:'other',limit:1})).data[0].item.id,'supported-owner');
  route='new-owner';assert.equal((await history.list({threadId:'thread',limit:1})).data[0].item.id,'supported-owner');
});

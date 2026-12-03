import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {BridgeService} from '../src/service.mjs';

function fixture(){const rpc=new EventEmitter();rpc.calls=[];rpc.request=async(method,params)=>{rpc.calls.push({method,params});return method==='thread/queue/list'?{data:[{id:'a'},{id:'b'},{id:'c'},{id:'unseen-tail'}]}:{};};return {rpc,service:new BridgeService(rpc,{})};}
test('priority changes the actual native queue order and preserves unseen messages',async()=>{
  const {rpc,service}=fixture();const events=[];service.on('event',event=>events.push(event));
  await service.changeQueued('thread',{action:'reorder',queuedId:'c',position:1,expectedOrder:['a','b','c']});
  assert.deepEqual(rpc.calls.find(c=>c.method==='thread/queue/reorder').params,{threadId:'thread',queuedSubmissionIds:['c','a','b','unseen-tail']});
  assert.equal(events.at(-1).method,'bridge/queueChanged');
  assert.equal(rpc.calls.some(c=>/queue\/(add|delete|update|start)$/.test(c.method)),false);
});
test('a stale queue and invalid positions cannot reorder a different set of messages',async()=>{
  for(const body of [{position:0,expectedOrder:['a','b','c']},{position:1.5,expectedOrder:['a','b','c']},{position:4,expectedOrder:['a','b','c']},{position:1,expectedOrder:['b','a','c']},{position:1,expectedOrder:['a','a']}]){
    const {rpc,service}=fixture();await assert.rejects(service.changeQueued('thread',{action:'reorder',queuedId:'c',...body}));
    assert.equal(rpc.calls.some(c=>c.method==='thread/queue/reorder'),false);
  }
});

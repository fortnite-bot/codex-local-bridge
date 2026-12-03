import test from 'node:test';import assert from 'node:assert/strict';
import {PendingNativeRequests} from '../src/pending-native-requests.mjs';
const ask=id=>({id,method:'item/tool/requestUserInput',params:{threadId:'thread',questions:[{id:'choice',question:'Choose'}]}});
test('native callback snapshots keep numeric and string identities and remove answers made while offline',()=>{
  const pending=new PendingNativeRequests();pending.observe(ask(0));pending.observe(ask('0'));
  pending.observe({id:3,result:{}});pending.observe({method:'item/agentMessage/delta',params:{threadId:'thread'}});
  assert.deepEqual(pending.snapshot().map(m=>m.id),[0,'0']);
  pending.observe({method:'serverRequest/resolved',params:{requestId:0}});
  assert.deepEqual(pending.snapshot().map(m=>m.id),['0']);assert.equal(pending.complete,true);
});
test('callback memory is bounded and overflow can never claim an authoritative empty snapshot',()=>{
  const pending=new PendingNativeRequests({maxRequests:1,maxBytes:1000});pending.observe(ask(1));pending.observe(ask(2));
  assert.deepEqual(pending.snapshot().map(m=>m.id),[2]);assert.equal(pending.complete,false);
  pending.observe({...ask(3),params:{threadId:'thread',large:'x'.repeat(2000)}});
  assert.ok(pending.bytes<=1000);assert.equal(pending.complete,false);
  pending.observe({method:'serverRequest/resolved',params:{requestId:2}});assert.equal(pending.bytes,0);assert.equal(pending.complete,false);
});

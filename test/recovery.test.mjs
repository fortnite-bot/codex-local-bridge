import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {recoverBackend} from '../src/recovery.mjs';
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function client(){const rpc=new EventEmitter();rpc.ready=true;rpc.close=()=>{rpc.ready=false;rpc.emit('disconnected');};return rpc;}
test('engine recovery reuses the connector after disconnect and does not replay work',async()=>{
  const clients=[],states=[];let calls=0;
  const recovery=recoverBackend({retryMs:1,connect:async()=>{calls++;const rpc=client();clients.push(rpc);return {rpc,pid:calls};},connected:state=>states.push(state)});
  while(!states.length)await tick();clients[0].close();
  while(states.length<2)await tick();assert.equal(calls,2);assert.equal(states[1].pid,2);
  recovery.stop();await recovery.done;assert.equal(clients[1].ready,false);assert.equal(calls,2);
});
test('initial engine startup failures recover automatically; stopping cancels retries',async()=>{
  let calls=0;const failures=[];let connected=false;
  const recovery=recoverBackend({retryMs:1,connect:async()=>{if(++calls===1)throw new Error('temporary');return {rpc:client()};},connected:()=>{connected=true;},error:e=>failures.push(e.message)});
  while(!connected)await tick();assert.deepEqual(failures,['temporary']);recovery.stop();await recovery.done;assert.equal(calls,2);
});

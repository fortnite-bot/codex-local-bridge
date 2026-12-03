import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {once,EventEmitter} from 'node:events';
import {WebSocket} from 'ws';
import {OwnerHub,RoutedRpc} from '../src/owner-hub.mjs';
import {watchSavedState} from '../src/saved-state-watch.mjs';

test('owner channel rejects malformed envelopes without crashing the server',async t=>{
  const server=http.createServer(),hub=new OwnerHub(server,'test-only');
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>{hub.close();server.close();});
  for(const message of [null,[],{type:'hello',ownerId:'test',threads:Array(5001).fill('test')}]){
    const ws=new WebSocket(`ws://127.0.0.1:${server.address().port}/api/owner`,{headers:{Authorization:'Bearer test-only'}});
    await once(ws,'open');const closed=once(ws,'close');ws.send(JSON.stringify(message));
    assert.equal((await closed)[0],1008);
  }
  assert.equal(hub.owners.size,0);
});

test('native owners route controls and notifications to the same writer without ID collisions',async t=>{
  const server=http.createServer(),hub=new OwnerHub(server,'secret');
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const fallback=new EventEmitter();fallback.epoch=1;fallback.ready=true;fallback.request=async()=>({fallback:true});
  const rpc=new RoutedRpc(fallback,hub),events=[],questions=[];rpc.on('notification',m=>events.push(m));rpc.on('request',m=>questions.push(m));
  const ws=new WebSocket('ws://127.0.0.1:'+server.address().port+'/api/owner',{headers:{Authorization:'Bearer secret'}});
  t.after(()=>{rpc.dispose();ws.terminate();hub.close();server.close();});await once(ws,'open');
  const route=once(hub,'routeChanged');ws.send(JSON.stringify({type:'hello',ownerId:'native',version:'matching-editor',threads:['thread1']}));await route;
  assert.notEqual(rpc.epochFor('thread1'),rpc.epoch);assert.deepEqual(await rpc.request('thread/read',{threadId:'other'}),{fallback:true});
  ws.on('message',raw=>{const m=JSON.parse(raw);if(m.type==='request')ws.send(JSON.stringify({type:'reply',id:m.id,result:{native:true,method:m.method}}));});
  assert.deepEqual(await rpc.request('thread/goal/set',{threadId:'thread1',status:'paused'}),{native:true,method:'thread/goal/set'});
  const message={method:'item/agentMessage/delta',params:{threadId:'thread1',itemId:'message',delta:'direct'}};
  const seen=once(rpc,'notification');ws.send(JSON.stringify({type:'native',message}));await seen;
  fallback.emit('notification',message);assert.equal(events.length,1);
  const question=once(rpc,'request');ws.send(JSON.stringify({type:'native',message:{id:7,method:'item/tool/requestUserInput',params:{threadId:'thread1'}}}));await question;
  assert.notEqual(questions[0].id,7);
  const answer=once(ws,'message');await rpc.respond(questions[0].id,{answers:{}});assert.equal(JSON.parse((await answer)[0]).id,7);
  const lost=once(hub,'routeChanged');ws.close();await lost;assert.equal(hub.routes.has('thread1'),false);
});

test('database commit notifications refresh foreign queues without polling or hardcoded versions',()=>{
  let changed;const watcher=new EventEmitter();watcher.close=()=>{};
  const calls=[],streams={watches:new Map([['foreign',{latest:{params:{detail:{controlled:false}}}}],['shared',{latest:{params:{detail:{controlled:true}}}}]]),queueChanged:id=>calls.push('queue:'+id),invalidate:id=>calls.push('goal:'+id)};
  const stop=watchSavedState(streams,{home:'fixture',watchDirectory:(_path,_options,fn)=>{changed=fn;return watcher;}});
  changed('change','queue_42.sqlite-wal');changed('rename','goals_99.sqlite');changed('change','logs_2.sqlite-wal');
  assert.deepEqual(calls,['queue:foreign','goal:foreign']);stop();
});

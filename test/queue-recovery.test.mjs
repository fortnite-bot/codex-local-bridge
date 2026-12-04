import test from 'node:test';import assert from 'node:assert/strict';import {EventEmitter} from 'node:events';import {BridgeService} from '../src/service.mjs';

const receipt={state:'complete',operation:'send:thread',result:{threadId:'thread',queuedId:'queued',status:'queued'}};
function fixture(status,{holdHistory=false}={}){
 const rpc=new EventEmitter(),starts=[];let releaseHistory;const historyGate=holdHistory?new Promise(resolve=>releaseHistory=resolve):Promise.resolve();rpc.epoch=1;
 rpc.request=async(method,params)=>{if(method==='thread/loaded/list')return{data:['thread'],nextCursor:null};if(method==='thread/queue/list')return{data:[{id:'queued',clientUserMessageId:'original'}],nextCursor:null};if(method==='thread/turns/list'){await historyGate;return{data:[{id:'last',status}]};}if(method==='thread/queue/start'){starts.push(params.queuedSubmissionId);return{turn:{id:'next'}};}if(method==='thread/queue/add')return{queuedSubmission:{id:'added'}};throw Error('Unexpected request: '+method);};
 const service=new BridgeService(rpc,{workspaces:[]});service.attach=async()=>{};service.activeTurn=async()=>null;
 return{rpc,service,starts,releaseHistory,changed(){rpc.emit('notification',{method:'thread/queue/changed',params:{threadId:'thread'}});},settle:()=>new Promise(setImmediate)};
}

test('a recovered interrupted queue stays paused when a native queue notification arrives',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});const f=fixture('interrupted');await f.service.recoverQueues([receipt]);f.changed();await f.settle();t.mock.timers.tick(60000);await f.settle();assert.deepEqual(f.starts,[]);assert.equal(f.service.pausedQueues.has('thread'),true);
});

test('queue notifications cannot start a fallback while recovery is still reading the native pause state',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});const f=fixture('interrupted',{holdHistory:true});f.service.nativeFallbackIds.add('original');const recovering=f.service.recoverQueues([receipt]);await f.settle();f.changed();await f.settle();t.mock.timers.tick(60000);await f.settle();const before=f.starts.slice();f.releaseHistory();await recovering;await f.settle();assert.deepEqual(before,[]);assert.deepEqual(f.starts,[]);
});

test('a recovered completed queue still advances after the native idle grace period',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});const f=fixture('completed');await f.service.recoverQueues([receipt]);await f.settle();assert.deepEqual(f.starts,[]);t.mock.timers.tick(60000);await f.settle();assert.deepEqual(f.starts,['queued']);
});

test('maintenance suspension prevents idle fallback activation without erasing queue intent',async()=>{
  const f=fixture('completed');f.service.nativeFallbackIds.add('original');f.service.waitingQueues.add('thread');f.service.queues.suspended=true;
  f.service.advanceQueue('thread');await f.settle();assert.deepEqual(f.starts,[]);assert.ok(f.service.waitingQueues.has('thread'));
  f.service.queues.suspended=false;f.service.advanceQueue('thread');await f.settle();assert.deepEqual(f.starts,['queued']);f.service.dispose();
});

test('native-owner fallback queues omitted by the shared loaded list recover passively',async t=>{
  const f=fixture('completed'),base=f.rpc.request;let attaches=0;f.service.attach=async()=>attaches++;f.service.nativeFallbackIds.add('original');
  f.rpc.request=async(method,params)=>method==='thread/loaded/list'?{data:[],nextCursor:null}:base(method,params);
  await f.service.recoverQueues([receipt]);await f.settle();assert.equal(attaches,0);assert.deepEqual(f.starts,['queued']);f.service.dispose();
});

test('authoritative idle status advances a recovered fallback when completion was missed',async()=>{
  const f=fixture('completed');f.service.nativeFallbackIds.add('original');f.service.waitingQueues.add('thread');
  f.rpc.emit('notification',{method:'thread/status/changed',params:{threadId:'thread',status:{type:'idle'}}});await f.settle();assert.deepEqual(f.starts,['queued']);f.service.dispose();
});

test('explicit native Queue resumes a prior pause but cannot undo a later Stop',async()=>{
  for(const laterStop of [false,true]){
    const f=fixture('completed');let release,began;const entered=new Promise(resolve=>began=resolve);
    f.service.config.nativeQueueAdmission=true;f.service.editorHosts={admitQueue:async()=>{began();await new Promise(resolve=>release=resolve);return{messageId:'native-new'};}};
    f.service.pauseQueue('thread','old');const sending=f.service.send('thread',{mode:'queue',text:'Continue',requestId:'request_1234567890'});await entered;
    if(laterStop)f.service.pauseQueue('thread','new-stop');release();await sending;assert.equal(f.service.pausedQueues.has('thread'),laterStop);f.service.dispose();
  }
});

test('explicit Queue resumes a recovered paused queue without changing the existing FIFO head',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});const f=fixture('interrupted');await f.service.recoverQueues([receipt]);await f.service.send('thread',{mode:'queue',text:'Continue explicitly',requestId:'request_1234567890'});await f.settle();assert.equal(f.service.pausedQueues.has('thread'),false);t.mock.timers.tick(60000);await f.settle();assert.deepEqual(f.starts,['queued']);
});

test('a confirmed Stop stays paused even if the backend later reports a successful completion',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});const f=fixture('completed');await f.service.recoverQueues([receipt,{state:'complete',operation:'stop:thread',result:{threadId:'thread',turnId:'last',status:'stop_requested'}}]);f.changed();await f.settle();t.mock.timers.tick(60000);await f.settle();assert.deepEqual(f.starts,[]);assert.equal(f.service.pausedQueues.has('thread'),true);
});

test('an acknowledged Queue after Stop survives restart as an explicit resume',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});const f=fixture('interrupted');await f.service.recoverQueues([receipt,{state:'complete',operation:'stop:thread',result:{threadId:'thread',turnId:'last',status:'stop_requested'}},receipt]);await f.settle();t.mock.timers.tick(60000);await f.settle();assert.deepEqual(f.starts,['queued']);
});

test('a slow Queue receipt cannot overrule a later Stop request during recovery',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});const f=fixture('interrupted');await f.service.recoverQueues([{...receipt,requestedAt:'2026-01-01T00:00:01.000Z',at:'2026-01-01T00:00:04.000Z'},{state:'complete',operation:'stop:thread',requestedAt:'2026-01-01T00:00:02.000Z',at:'2026-01-01T00:00:03.000Z',result:{threadId:'thread',turnId:'last',status:'stop_requested'}}]);f.changed();await f.settle();t.mock.timers.tick(60000);await f.settle();assert.deepEqual(f.starts,[]);
});

test('an explicit Queue arriving during recovery wins over its older interrupted-history read',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});const f=fixture('interrupted',{holdHistory:true}),recovering=f.service.recoverQueues([receipt]);await f.settle();await f.service.send('thread',{mode:'queue',text:'Continue now',requestId:'request_1234567890'});f.releaseHistory();await recovering;await f.settle();t.mock.timers.tick(60000);await f.settle();assert.deepEqual(f.starts,['queued']);
});

test('a new native turn resumes previously paused observation without moving ownership',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});const f=fixture('interrupted');await f.service.recoverQueues([receipt]);let resumed=0;f.service.on('event',event=>{if(event.method==='bridge/queueResumed')resumed++;});f.rpc.emit('notification',{method:'turn/started',params:{threadId:'thread',turn:{id:'native-next'}}});assert.equal(f.service.pausedQueues.has('thread'),false);assert.equal(resumed,1);assert.deepEqual(f.starts,[]);
});

test('native resume re-arms accepted remaining work after the resumed turn completes',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});const f=fixture('interrupted');await f.service.recoverQueues([receipt]);
 f.rpc.emit('notification',{method:'turn/started',params:{threadId:'thread',turn:{id:'native-next'}}});f.rpc.emit('notification',{method:'turn/completed',params:{threadId:'thread',turn:{id:'native-next',status:'completed'}}});await f.settle();
 t.mock.timers.tick(59999);await f.settle();assert.deepEqual(f.starts,[]);t.mock.timers.tick(1);await f.settle();assert.equal(f.starts.length,1);
});

test('a native turn after interruption cannot adopt unrelated queue work without an accepted Bridge submission',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});const f=fixture('interrupted');
 f.rpc.emit('notification',{method:'turn/completed',params:{threadId:'thread',turn:{id:'last',status:'interrupted'}}});f.rpc.emit('notification',{method:'turn/started',params:{threadId:'thread',turn:{id:'native-next'}}});f.rpc.emit('notification',{method:'turn/completed',params:{threadId:'thread',turn:{id:'native-next',status:'completed'}}});t.mock.timers.tick(60000);await f.settle();assert.deepEqual(f.starts,[]);
});

test('native resume can re-arm a confirmed Queue when its owner joined after the loaded-thread snapshot',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});const f=fixture('interrupted'),base=f.rpc.request;f.rpc.request=async(method,params)=>method==='thread/loaded/list'?{data:[],nextCursor:null}:base(method,params);
 await f.service.recoverQueues([receipt,{state:'complete',operation:'stop:thread',result:{threadId:'thread',turnId:'last',status:'stop_requested'}}]);t.mock.timers.tick(60000);await f.settle();assert.deepEqual(f.starts,[]);
 f.rpc.emit('notification',{method:'turn/started',params:{threadId:'thread',turn:{id:'native-next'}}});f.rpc.emit('notification',{method:'turn/completed',params:{threadId:'thread',turn:{id:'native-next',status:'completed'}}});await f.settle();t.mock.timers.tick(60000);await f.settle();assert.deepEqual(f.starts,['queued']);
});

test('a Queue already in flight cannot undo a later Stop',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});const f=fixture('completed'),base=f.rpc.request;let release,began;const started=new Promise(resolve=>began=resolve);f.rpc.request=async(method,params)=>{if(method==='thread/queue/add'){began();await new Promise(resolve=>release=resolve);}return base(method,params);};const sending=f.service.send('thread',{mode:'queue',text:'Wait for me',requestId:'request_1234567890'});await started;f.service.pauseQueue('thread','last');release();await sending;await f.settle();t.mock.timers.tick(60000);await f.settle();assert.equal(f.service.pausedQueues.has('thread'),true);assert.deepEqual(f.starts,[]);
});

test('failed recovery never advances a queue whose native state is unknown',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});const f=fixture('completed'),base=f.rpc.request;let fail,began;const started=new Promise(resolve=>began=resolve);f.rpc.request=async(method,params)=>{if(method==='thread/turns/list'){began();await new Promise((_resolve,reject)=>fail=reject);}return base(method,params);};const recovering=f.service.recoverQueues([receipt]);await started;f.changed();await f.settle();fail(Error('Fixture read lost'));await recovering;t.mock.timers.tick(60000);await f.settle();assert.deepEqual(f.starts,[]);assert.equal(f.service.pausedQueues.has('thread'),true);
});

test('retiring a service cancels its pending queue timer and listeners',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});const f=fixture('completed');await f.service.recoverQueues([receipt]);await f.settle();assert.equal(f.service.queueTimers.size,1);f.service.dispose();assert.equal(f.service.queueTimers.size,0);assert.equal(f.rpc.listenerCount('notification'),0);t.mock.timers.tick(60000);await f.settle();assert.deepEqual(f.starts,[]);
});

test('Stop or retirement during a queue read prevents a late automatic send',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});for(const retire of [false,true]){const f=fixture('completed'),base=f.rpc.request;let release,began;const reading=new Promise(resolve=>began=resolve);f.rpc.request=async(method,params)=>{if(method==='thread/queue/list'){began();await new Promise(resolve=>release=resolve);}return base(method,params);};f.service.nativeFallbackIds.add('original');f.service.waitingQueues.add('thread');f.service.advanceQueue('thread');await reading;if(retire)f.service.dispose();else f.service.pauseQueue('thread','last');release();await f.settle();assert.deepEqual(f.starts,[]);}
});

test('native-only failures restore their interrupted state without attaching an editor writer',async()=>{
 for(const loaded of [true,false]){const f=fixture('interrupted'),base=f.rpc.request;let attaches=0;f.service.attach=async()=>attaches++;f.service.editorQueue={failedThreads:async()=>['thread']};f.rpc.request=async(method,params)=>method==='thread/loaded/list'?{data:loaded?['thread']:[],nextCursor:null}:base(method,params);await f.service.recoverQueues([]);assert.equal(f.service.pausedQueues.has('thread'),true);assert.equal(attaches,0);assert.deepEqual(f.starts,[]);}
});

test('an unreadable queue pauses only its thread while another recovered queue can advance',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});const f=fixture('completed'),base=f.rpc.request;f.rpc.request=async(method,params)=>{if(method==='thread/loaded/list')return{data:['bad','thread'],nextCursor:null};if(method==='thread/queue/list'&&params.threadId==='bad')throw Error('Fixture queue unavailable');return base(method,params);};await f.service.recoverQueues([receipt,{state:'complete',result:{threadId:'bad',queuedId:'bad-queued',status:'queued'}}]);await f.settle();t.mock.timers.tick(60000);await f.settle();assert.equal(f.service.pausedQueues.has('bad'),true);assert.deepEqual(f.starts,['queued']);
});

test('a native interruption pauses fallback even before a Bridge queue was observed',()=>{
 const f=fixture('completed');f.rpc.emit('notification',{method:'turn/completed',params:{threadId:'thread',turn:{id:'native-stop',status:'interrupted'}}});assert.equal(f.service.pausedQueues.has('thread'),true);assert.equal(f.service.stoppedQueueTurns.get('thread'),'native-stop');assert.deepEqual(f.starts,[]);
});

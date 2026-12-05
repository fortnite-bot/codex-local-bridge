import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { ThreadStatus } from '../src/thread-status.mjs';
import { RolloutActivity } from '../src/thread-streams.mjs';
import { BridgeService } from '../src/service.mjs';
import { threadStatusLabel } from '../public/live-state.js';

const rows = (n) =>
  Array.from({ length: n }, (_, i) => ({ id: 'synthetic_' + i, status: { type: 'notLoaded' } }));
const line = (type, turn = 'synthetic_turn') =>
  JSON.stringify({ type: 'event_msg', payload: { type, turn_id: turn } }) + '\n';

test('a same-turn terminal warning clears the previous actionable review summary', () => {
  const cache = new ThreadStatus({request:async()=>({})});
  try {
    const turn={id:'review-turn',status:'failed',error:{codexErrorInfo:'misalignmentPolicyViolation',misalignment:{detailedExplanation:'Synthetic findings',steer:{message:'Native continuation'}}}};
    cache.notify({method:'turn/completed',params:{threadId:'synthetic',turn}});
    assert.equal(cache.entries.get('synthetic').summary.reviewRequired,true);
    delete turn.error.misalignment.steer;
    cache.notify({method:'turn/completed',params:{threadId:'synthetic',turn}});
    assert.equal(cache.entries.get('synthetic').summary.reviewRequired,false);
  } finally {cache.close();}
});

test('activity uses exactly five labels, with reviews and questions taking priority over work',()=>{
  const active={status:{type:'active'}};
  assert.equal(threadStatusLabel({...active,goalStatus:'active'}),'Goal running');
  assert.equal(threadStatusLabel({...active,goalStatus:'active',questionPending:true}),'Question');
  assert.equal(threadStatusLabel({...active,questionPending:true,reviewRequired:true}),'Review');
  assert.equal(threadStatusLabel({status:{type:'active',activeFlags:['waitingOnApproval']}}),'Review');
  assert.equal(threadStatusLabel({...active,approvals:[{method:'item/tool/requestUserInput'}]}),'Question');
  assert.equal(threadStatusLabel({...active,approvals:[{method:'item/tool/requestUserInput',status:'queued'}]}),'Running');
  assert.equal(threadStatusLabel({reviewRequired:true,turns:[{status:'failed',error:{codexErrorInfo:'misalignmentPolicyViolation',misalignment:{detailedExplanation:'Findings',steer:{message:'Native continuation'}}}}]}),'Review');
  for(const misalignment of [undefined,{detailedExplanation:'Ended findings'},{detailedExplanation:'Ended findings',steer:{message:' '}}])assert.equal(threadStatusLabel({turns:[{status:'failed',error:{codexErrorInfo:'misalignmentPolicyViolation',misalignment}}]}),'Stopped');
  assert.equal(threadStatusLabel({reviewRequired:true,turns:[{status:'failed',error:{codexErrorInfo:'misalignmentPolicyViolation'}}]}),'Review','Verified native paused state survives missing saved detail fields');
  const ended={status:'failed',error:{codexErrorInfo:'misalignmentPolicyViolation',misalignment:{detailedExplanation:'Ended findings'}}};
  assert.equal(threadStatusLabel({reviewRequired:true,turns:[ended]}),'Stopped','A stale cached Review flag cannot override the latest terminal turn');
  assert.equal(threadStatusLabel({reviewRequired:true,turns:[ended],questionPending:true}),'Question','Ignoring terminal safety warnings must preserve genuine questions');
  assert.equal(threadStatusLabel({status:{type:'notLoaded'},statusKnown:false}),'Stopped');
  assert.equal(threadStatusLabel({...active,statusKnown:false,statusStale:true}),'Running');
  assert.equal(threadStatusLabel({goal:{status:'paused'},status:{type:'idle'}}),'Stopped');
});

test('one list request warms all remaining summaries with bounded concurrency and one pushed refresh',async()=>{
  let running=0,peak=0,calls=0,changed=0;
  const cache=new ThreadStatus({request:async(_method,body)=>{
    running++;peak=Math.max(peak,running);calls++;
    await new Promise(resolve=>setTimeout(resolve,2));running--;
    return {thread:{id:body.threadId,status:{type:body.threadId==='synthetic_49'?'active':'idle'}}};
  }},{describe:async id=>({goalStatus:id==='synthetic_48'?'active':null,reviewRequired:id==='synthetic_47'}),changed:()=>changed++});
  const page=rows(50);await cache.rows(page);await cache.warming;
  assert.equal(calls,50);assert.ok(peak<=6);assert.equal(changed,1);
  const result=await cache.rows(page);
  assert.equal(calls,50,'A pushed refresh reuses the warmed cache');
  assert.equal(threadStatusLabel(result[47]),'Review');
  assert.equal(threadStatusLabel(result[48]),'Goal running');
  assert.equal(threadStatusLabel(result[49]),'Running');
  cache.unavailable();
  assert.equal(threadStatusLabel(cache.project(page[49],cache.entries.get(page[49].id))),'Running');
  assert.equal(cache.project(page[49],cache.entries.get(page[49].id)).statusKnown,false);
  cache.close();
});

test('slow page warming does not turn its own pushed refresh into a polling sweep',async()=>{
  let now=0,calls=0,changed=0;
  const cache=new ThreadStatus({request:async(_method,body)=>{calls++;now+=20000;return {thread:{id:body.threadId,status:{type:'idle'}}};}},{now:()=>now,changed:()=>changed++});
  await cache.rows(rows(20));await cache.warming;
  assert.equal(calls,20);assert.equal(changed,1);
  await cache.rows(rows(20));
  assert.equal(calls,26,'Only the normal six foreground probes run on refresh');
  assert.equal(cache.warming,null);assert.equal(cache.warmQueue.size,0);assert.equal(changed,1);
  cache.close();
});

test('notLoaded is a connection observation and does not erase the last running activity',async()=>{
  let status='active';
  const cache=new ThreadStatus({request:async(_method,body)=>({thread:{id:body.threadId,status:{type:status}}})});
  await cache.rows(rows(1));cache.unavailable();status='notLoaded';
  let row=(await cache.rows(rows(1)))[0];
  assert.equal(threadStatusLabel(row),'Running');assert.equal(row.statusKnown,false);
  cache.notify({method:'thread/status/changed',params:{threadId:'synthetic_0',status:{type:'notLoaded'}}});
  row=cache.project(rows(1)[0],cache.entries.get('synthetic_0'));
  assert.equal(threadStatusLabel(row),'Running');assert.equal(row.statusKnown,false);
  cache.notify({method:'thread/status/changed',params:{threadId:'synthetic_0',status:{type:'idle'}}});
  assert.equal(threadStatusLabel(cache.project(rows(1)[0],cache.entries.get('synthetic_0'))),'Stopped');
});
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-thread-status-'));
  t.after(() => {
    const actual = fs.realpathSync(root);
    assert.equal(path.dirname(actual), fs.realpathSync(os.tmpdir()));
    assert.ok(path.basename(actual).startsWith('bridge-thread-status-'));
    fs.rmSync(actual, { recursive: true, force: true });
  });
  return path.join(root, 'synthetic.jsonl');
}

test('large list refreshes cap owner probes, warm caches avoid RPCs, and expired rows are explicitly stale', async () => {
  let now = 1000,
    calls = 0;
  const rpc = {
    request: async (method, body) => {
      assert.equal(method, 'thread/read');
      assert.equal(body.includeTurns, false);
      calls++;
      return { thread: { id: body.threadId, status: { type: 'active' } } };
    }
  };
  const cache = new ThreadStatus(rpc, { now: () => now }),
    page = rows(50);
  let result = await cache.rows(page);
  assert.equal(calls, 6);
  assert.equal(result.filter((row) => row.statusKnown).length, 6);
  assert.equal(result.filter((row) => row.statusStale).length, 44);
  for (let i = 0; i < 8; i++) {
    const before = calls;
    result = await cache.rows(page);
    assert.ok(calls - before <= 6);
  }
  assert.equal(calls, 50);
  assert.equal(result.filter((row) => row.statusKnown).length, 50);
  await cache.rows(page);
  assert.equal(calls, 50);
  now += 15001;
  const before = calls;
  result = await cache.rows(page);
  assert.equal(calls - before, 6);
  assert.equal(result.filter((row) => row.statusStale).length, 44);
  assert.equal(threadStatusLabel(result.find((row) => row.statusStale)), 'Running');
});

test('concurrent list calls share bounded probes and delayed pre-disconnect results cannot restore confirmed running', async () => {
  const releases = [];
  let calls = 0;
  const cache = new ThreadStatus({
    request: async (_method, body) => {
      calls++;
      return new Promise((resolve) =>
        releases.push(() => resolve({ thread: { id: body.threadId, status: { type: 'active' } } }))
      );
    }
  });
  const page = rows(50),
    first = cache.rows(page),
    second = cache.rows(page);
  assert.equal(calls, 6);
  assert.equal(cache.pending.size, 6);
  cache.unavailable();
  releases.forEach((release) => release());
  const results = await Promise.all([first, second]);
  for (const result of results)
    assert.ok(result.every((row) => row.statusKnown === false && row.statusStale));
  assert.equal(cache.pending.size, 0);
  const tiny = new ThreadStatus(
    {
      request: async (_method, body) => ({
        thread: { id: body.threadId, status: { type: 'idle' } }
      })
    },
    { maxEntries: 4, maxProbes: 2 }
  );
  await tiny.rows(rows(4));
  await tiny.rows(rows(4).map((row) => ({ ...row, id: row.id + '_other' })));
  assert.equal(tiny.entries.size, 4);
});

test('saved activity reuses one bounded reader and checks mtime without repeated native RPCs or unchanged file scans', async (t) => {
  const file = fixture(t);
  fs.writeFileSync(file, 'synthetic ignored line\n'.repeat(40000) + line('task_started'));
  let now = Date.now(),
    nativeCalls = 0,
    stats = 0,
    reads = 0,
    readers = 0;
  const cache = new ThreadStatus(
    {
      request: async (_method, body) => {
        nativeCalls++;
        return { thread: { id: body.threadId, status: { type: 'notLoaded' }, path: file } };
      }
    },
    {
      now: () => now,
      stat: async (file) => {
        stats++;
        return fs.statSync(file);
      },
      activity: () => {
        readers++;
        const reader = new RolloutActivity();
        return {
          read: async (...args) => {
            reads++;
            return reader.read(...args);
          }
        };
      }
    }
  );
  let result = (await cache.rows(rows(1)))[0];
  assert.equal(threadStatusLabel(result), 'Running');
  assert.equal(result.statusKnown, false);
  assert.equal(result.statusStale, true);
  await cache.rows(rows(1));
  assert.deepEqual([nativeCalls, stats, reads, readers], [1, 1, 1, 1]);
  now += 1001;
  await cache.rows(rows(1));
  assert.deepEqual([nativeCalls, stats, reads, readers], [1, 2, 1, 1]);
  fs.appendFileSync(file, line('task_complete'));
  now += 1001;
  result = (await cache.rows(rows(1)))[0];
  assert.equal(result.status.type, 'idle');
  assert.equal(result.statusObserved, true);
  assert.deepEqual([nativeCalls, stats, reads, readers], [1, 3, 2, 1]);
  fs.unlinkSync(file);
  now += 1001;
  result = (await cache.rows(rows(1)))[0];
  assert.equal(result.statusFileUnavailable, true);
  assert.equal(result.statusKnown, false);
});

test('owner crash and backend disconnect retain unmatched saved starts solely as last-observed evidence', async (t) => {
  const file = fixture(t);
  fs.writeFileSync(file, line('task_started'));
  const rpc = new EventEmitter(),
    calls = [];
  let available = true;
  rpc.request = async (method, body) => {
    calls.push(method);
    if (method === 'thread/list')
      return { data: [{ id: 'synthetic_chat', status: { type: 'notLoaded' } }] };
    if(method==='thread/goal/get')return {goal:null};
    if(method==='thread/turns/list')return {data:[]};
    assert.equal(method, 'thread/read');
    if (!available) throw Error('Synthetic owner crashed');
    return { thread: { id: body.threadId, status: { type: 'active' }, path: file } };
  };
  const service = new BridgeService(rpc, { workspaces: [] });
  t.after(() => service.dispose());
  let row = (await service.list()).data[0];
  assert.equal(row.statusKnown, true);
  assert.equal(threadStatusLabel(row), 'Running');
  available = false;
  rpc.emit('routeChanged', 'synthetic_chat');
  row = (await service.list()).data[0];
  assert.equal(row.statusKnown, false);
  assert.equal(row.statusStale, true);
  assert.equal(row.statusObserved, true);
  assert.equal(threadStatusLabel(row), 'Running');
  rpc.emit('disconnected');
  row = (await service.list()).data[0];
  assert.equal(row.statusKnown, false);
  assert.equal(threadStatusLabel(row), 'Running');
  assert.ok(calls.every((method) => ['thread/list', 'thread/read', 'thread/goal/get', 'thread/turns/list'].includes(method)));
  // No saved evidence is allowed to silently replace the observation flags.
  assert.equal(row.statusKnown, false);
  assert.equal(row.statusSource, 'saved');
});

test('public status events update warm rows without owner probes and reconnect invalidates them', async (t) => {
  const rpc = new EventEmitter();
  let reads = 0;
  rpc.request = async (method, body) =>
    method === 'thread/list'
      ? { data: [{ id: 'synthetic_chat', status: { type: 'notLoaded' } }] }
      : method==='thread/read' ? (reads++, { thread: { id: body.threadId, status: { type: 'active' } } }) : method==='thread/goal/get' ? {goal:null} : {data:[]};
  const service = new BridgeService(rpc, { workspaces: [] });
  t.after(() => service.dispose());
  assert.equal((await service.list()).data[0].statusKnown, true);
  assert.equal(reads, 1);
  rpc.emit('notification', {
    method: 'thread/status/changed',
    params: { threadId: 'synthetic_chat', status: { type: 'idle' } }
  });
  const row = (await service.list()).data[0];
  assert.equal(row.status.type, 'idle');
  assert.equal(row.statusKnown, true);
  assert.equal(reads, 1);
  rpc.emit('routeChanged', 'synthetic_chat');
  await service.list();
  assert.equal(reads, 2);
});

test('same-size rollout replacement and mtime changes reset the incremental activity reader', async (t) => {
  const file = fixture(t),
    reader = new RolloutActivity();
  fs.writeFileSync(file, line('task_started', 'one'));
  assert.equal((await reader.read(file, fs.statSync(file))).activeTurn.id, 'one');
  const size = fs.statSync(file).size;
  fs.writeFileSync(file, line('task_started', 'two'));
  const future = new Date(Date.now() + 2000);
  fs.utimesSync(file, future, future);
  assert.equal(fs.statSync(file).size, size);
  assert.equal((await reader.read(file, fs.statSync(file))).activeTurn.id, 'two');
  assert.equal(JSON.stringify(reader.value).includes('synthetic ignored line'), false);
});


test('four newly created active chats remain visible while the upstream index catches up, without duplicate rows or archived resurrection',async()=>{
 let sequence=0,index=[];const rpc=new EventEmitter();rpc.epoch=1;
 rpc.request=async(method,body)=>{
 if(method==='thread/start')return {thread:{id:'new_'+(++sequence)}};
 if(method==='turn/start')return {turn:{id:'turn_'+body.threadId,status:'inProgress'}};
 if(method==='thread/name/set'||method==='thread/archive')return {};
 if(method==='thread/list')return {data:index,nextCursor:null};
 if(method==='thread/read')return {thread:{id:body.threadId,status:{type:'active'}}};
 throw Error('Unexpected request '+method);
 };
 const service=new BridgeService(rpc,{workspaces:[process.cwd()]});
 try{
 for(let i=0;i<4;i++)await service.create({workspace:process.cwd(),title:'Fixture '+i,text:'Synthetic fixture'});
 let result=await service.list();assert.equal(result.data.length,4);assert.ok(result.data.every(row=>row.status.type==='active'&&row.statusKnown));
 assert.equal((await service.list(null,'Fixture 1')).data.length,1);
 index=[{id:'new_1',name:'Indexed fixture',status:{type:'active'}}];result=await service.list();assert.equal(result.data.length,4);assert.equal(result.data.filter(row=>row.id==='new_1').length,1);assert.equal(service.recentCreations.has('new_1'),false);
 await service.archive('new_2');assert.equal((await service.list()).data.some(row=>row.id==='new_2'),false);
 rpc.emit('notification',{method:'thread/archived',params:{threadId:'new_3'}});assert.equal((await service.list()).data.some(row=>row.id==='new_3'),false);
 assert.equal((await service.list('next-page')).data.length,1);
 assert.equal(JSON.stringify([...service.recentCreations.values()]).includes('Synthetic fixture'),false);
 }finally{service.dispose();}assert.equal(service.recentCreations.size,0);
});

test('paused review presentation survives unavailable native controls and partial saved details',async()=>{
  const turn={id:'current',status:'failed',error:{codexErrorInfo:'misalignmentPolicyViolation',misalignment:{detailedExplanation:'Findings',steer:{message:'Context'}}}};
  for(const native of [null,{turnId:'other',canContinue:true,canSendToChat:true},{turnId:'current',canContinue:false,canSendToChat:false},{turnId:'current',canContinue:true,canSendToChat:false}])assert.equal(await BridgeService.prototype.reviewPresentation.call({readReview:async()=>({review:native})},'synthetic',turn),true);
  assert.equal(await BridgeService.prototype.reviewPresentation.call({readReview:async()=>{throw Error('Disconnected');}},'synthetic',turn),true);
  const partial={id:'current',status:'failed',error:{codexErrorInfo:'misalignmentPolicyViolation'}};
  assert.equal(await BridgeService.prototype.reviewPresentation.call({readReview:async()=>({review:{turnId:'current',canContinue:true,canSendToChat:true}})},'synthetic',partial),true,'Matching native evidence resolves missing saved misalignment details');
});
test('late native review capability cannot resurrect a review after terminal, new work or close',async()=>{
  for(const replacement of ['terminal','started','closed']){
    let release,changed=0;
    const cache=new ThreadStatus({request:async()=>({})},{review:()=>new Promise(resolve=>{release=resolve;}),changed:()=>changed++});
    const turn={id:'review',status:'failed',error:{codexErrorInfo:'misalignmentPolicyViolation',misalignment:{detailedExplanation:'Findings',steer:{message:'Context'}}}};
    cache.notify({method:'turn/completed',params:{threadId:'synthetic',turn}});
    const entry=cache.entries.get('synthetic');assert.equal(entry.summary.reviewRequired,true);
    await new Promise(resolve=>setImmediate(resolve));
    if(replacement==='closed')cache.close();
    else if(replacement==='started')cache.notify({method:'turn/started',params:{threadId:'synthetic',turn:{id:'next',status:'inProgress'}}});
    else cache.notify({method:'turn/completed',params:{threadId:'synthetic',turn:{...turn,error:{codexErrorInfo:'misalignmentPolicyViolation',misalignment:{detailedExplanation:'Ended'}}}}});
    release(true);await new Promise(resolve=>setImmediate(resolve));
    assert.equal(entry.summary.reviewRequired,replacement==='closed');assert.equal(changed,0);cache.close();
  }
});

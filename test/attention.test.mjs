import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {AttentionIndex} from '../src/attention.mjs';
import {RequestDismissals} from '../public/attention.js';

function fixture(t){
  const calls=[],watchers=[],saved=new Map(),live=new Map();
  const service={approvals:live,disposed:false,rpc:{hub:{routes:new Map([['native',{}]])},async request(method,params){calls.push({method,params});if(method==='thread/loaded/list')return{data:['loaded']};if(method==='thread/read')return{thread:{id:params.threadId,name:'Chat '+params.threadId,path:'/fixture/'+params.threadId+'.jsonl'}};throw Error('Unexpected writer operation');}},savedQuestions:{files:new Map(),async read(thread){return saved.get(thread.id)||[];}},approvalViews(id){return [...live.values()].filter(request=>request.params.threadId===id);}};
  const index=new AttentionIndex({service:()=>service,watchFile(directory,options,callback){const watcher=new EventEmitter();watcher.close=()=>watcher.closed=true;watchers.push({directory,options,callback,watcher});return watcher;}});t.after(()=>index.close());
  return{index,service,calls,watchers,saved,live};
}
const question=(id,threadId,status='pending')=>({id,method:'item/tool/requestUserInput',status,params:{threadId,questions:[{question:'Public question',isSecret:true}],privateData:'not exported'}});

test('home discovers native and loaded questions passively and exports only attention summaries',async t=>{
  const f=fixture(t);f.live.set('live',question('live','native'));f.saved.set('loaded',[question('saved','loaded'),question('queued','loaded','queued')]);
  const value=await f.index.read();assert.equal(value.data.length,2);assert.equal(value.incomplete,false);assert.equal(value.data.find(g=>g.threadId==='loaded').requests.length,1);
  assert.equal(JSON.stringify(value).includes('privateData'),false);assert.equal(f.calls.some(c=>/resume|start|steer/.test(c.method)),false);
  const count=f.calls.length;await f.index.read();assert.equal(f.calls.length,count);assert.equal(f.watchers.length,2);
});

test('ordinary rollout output does not query all chats again; a changed question invalidates the index',async t=>{
  const f=fixture(t);await f.index.read();const count=f.calls.length,watcher=f.watchers.find(w=>w.directory==='/fixture');
  watcher.callback('change','native.jsonl');await new Promise(setImmediate);await f.index.read();assert.equal(f.calls.length,count);
  f.saved.set('native',[question('new','native')]);watcher.callback('change','native.jsonl');await new Promise(setImmediate);
  const value=await f.index.read();assert.equal(value.data[0].requests[0].id,'new');assert.ok(f.calls.length>count);
});

test('unreadable metadata is reported as partial and reconnect errors can be retried',async t=>{
  const f=fixture(t),base=f.service.rpc.request;let fail=true;f.service.rpc.request=async(method,params)=>{if(fail&&method==='thread/loaded/list')throw Error('Disconnected');if(method==='thread/read'&&params.threadId==='native')throw Error('Read failed');return base(method,params);};
  await assert.rejects(f.index.read(),/Disconnected/);fail=false;const result=await f.index.read();assert.equal(result.incomplete,true);
});

test('dismissals persist only request identities, remain reversible and tolerate unavailable storage',()=>{
  let value='[]';const storage={getItem:()=>value,setItem:(_key,next)=>value=next},dismissed=new RequestDismissals(storage);
  dismissed.set('thread','question',true);assert.equal(new RequestDismissals(storage).has('thread','question'),true);assert.equal(dismissed.has('other','question'),false);
  dismissed.set('thread','question',false);assert.equal(dismissed.has('thread','question'),false);
  const denied={getItem(){throw Error('Denied');},setItem(){throw Error('Denied');}},memory=new RequestDismissals(denied);memory.set('thread','question',true);assert.equal(memory.has('thread','question'),true);
});

test('a cold home snapshot returns immediately while saved question discovery is still running',async t=>{
  const f=fixture(t),base=f.service.rpc.request;let release,began;const entered=new Promise(resolve=>began=resolve);
  f.service.rpc.request=async(method,params)=>{if(method==='thread/loaded/list'){began();await new Promise(resolve=>release=resolve);}return base(method,params);};
  const reading=f.index.read();await entered;const snapshot=f.index.snapshot();assert.deepEqual(snapshot.data,[]);assert.equal(snapshot.loading,true);assert.equal(snapshot.incomplete,true);release();await reading;assert.equal(f.index.snapshot().loading,false);
});

test('historical owner claims do not rescan archived chats; the owner loaded list is authoritative',async t=>{
  const f=fixture(t),owner={};f.service.rpc.hub={owners:new Map([['owner',owner]]),routes:new Map([['stale-archived',owner]]),async request(target,method){assert.equal(target,owner);assert.equal(method,'thread/loaded/list');return{data:['native']};}};
  await f.index.read();assert.equal(f.calls.some(call=>call.params?.threadId==='stale-archived'),false);assert.equal(f.calls.some(call=>call.params?.threadId==='native'),true);
});

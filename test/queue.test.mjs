import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {BridgeService} from '../src/service.mjs';
import {displayUserText} from '../public/queue.js';

test('a Bridge queue waits a native idle minute after a successful turn',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  for (const status of ['completed','interrupted','failed']) {
    const rpc=new EventEmitter(), started=[];
    rpc.epoch=1;
    let active=true;
    rpc.request=async(method,params)=>{
      if (method==='thread/read') return {thread:{status:{type:active?'active':'idle'}}};
      if (method==='thread/turns/list') return {data:active?[{id:'current',status:'inProgress'}]:[]};
      if (method==='thread/queue/add') return {queuedSubmission:{id:'next'}};
      if (method==='thread/queue/list') return {data:[{id:'first'}]};
      if (method==='thread/queue/start') started.push(params.queuedSubmissionId);
      return {};
    };
    const service=new BridgeService(rpc,{workspaces:[]});
    await service.send('thread',{mode:'queue',text:'When ready',requestId:'receipt_1234567890'});
    await new Promise(setImmediate);assert.deepEqual(started,[]);
    active=false;
    rpc.emit('notification',{method:'turn/completed',params:{threadId:'thread',turn:{id:'current',status}}});
    await new Promise(setImmediate);
    assert.deepEqual(started,[]);
    t.mock.timers.tick(60000);await new Promise(setImmediate);
    assert.deepEqual(started,status==='completed'?['first']:[]);
  }
});

test('rejecting a queued steer keeps its original native submission',async()=>{
  const rpc=new EventEmitter(), calls=[];
  rpc.epoch=1;
  rpc.request=async(method,params)=>{
    calls.push(method);
    if(method==='thread/queue/list')return {data:[{id:'queued',input:[{type:'text',text:'guide'}],clientUserMessageId:'original'}]};
    if(method==='turn/steer') {assert.equal(params.expectedTurnId,'old');assert.equal(params.clientUserMessageId,'original');throw Error('Turn changed');}
    return {};
  };
  const service=new BridgeService(rpc,{workspaces:[]});
  await assert.rejects(service.changeQueued('thread',{queuedId:'queued',action:'steer',expectedTurnId:'old'}),/Turn changed/);
  assert.ok(!calls.includes('thread/queue/delete'));
});

test('the idle fallback yields when native delivery wins or another turn starts',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const rpc=new EventEmitter(),calls=[];
  rpc.epoch=1;
  let queue=[{id:'native'}],active=false;
  rpc.request=async(method,params)=>{
    calls.push({method,params});
    if(method==='thread/read')return {thread:{status:{type:active?'active':'idle'}}};
    if(method==='thread/turns/list')return {data:active?[{id:'next',status:'inProgress'}]:[]};
    if(method==='thread/queue/list')return {data:queue};
    return {};
  };
  const service=new BridgeService(rpc,{workspaces:[]});
  service.waitingQueues.add('thread');service.advanceQueue('thread');
  await new Promise(setImmediate);
  t.mock.timers.tick(59999);
  assert.equal(calls.some(c=>c.method==='thread/queue/start'),false);
  queue=[];t.mock.timers.tick(1);await new Promise(setImmediate);
  assert.equal(calls.some(c=>c.method==='thread/queue/start'),false);
  queue=[{id:'other'}];service.advanceQueue('thread');await new Promise(setImmediate);
  active=true;rpc.emit('notification',{method:'turn/started',params:{threadId:'thread',turn:{id:'next',status:'inProgress'}}});
  t.mock.timers.tick(60000);await new Promise(setImmediate);
  assert.equal(calls.some(c=>c.method==='thread/queue/start'),false);
});

test('saved queue contents remain readable without acquiring the IDE writer',async()=>{
  const rpc=new EventEmitter();rpc.epoch=1;rpc.calls=[];
  const message={id:'queue1',input:[{type:'text',text:'Waiting instruction'}],clientUserMessageId:'client1',responsesapiClientMetadata:{private:'not displayed'}};
  rpc.request=async(method,params)=>{
    rpc.calls.push({method,params});
    if(method==='thread/read')return {thread:{id:'thread1',status:{type:'notLoaded'}}};
    if(method==='thread/resume')throw new Error('another active writer');
    if(method==='thread/turns/list'||method==='thread/items/list')return {data:[]};
    if(method==='thread/queue/list')return {data:[message],nextCursor:'page2'};
    return {};
  };
  const service=new BridgeService(rpc,{workspaces:[]});const detail=await service.read('thread1',undefined,{connect:false});
  assert.equal(detail.controlled,false);assert.equal(detail.queue.data[0].input[0].text,'Waiting instruction');assert.equal(detail.queue.nextCursor,'page2');
  assert.equal('responsesapiClientMetadata' in detail.queue.data[0],false);assert.equal(rpc.calls.some(c=>c.method==='thread/resume'),false);
  await service.queue('thread1','page2');assert.equal(rpc.calls.at(-1).params.cursor,'page2');
});
test('question replies display the question and answer without native wire markup',()=>{
  const text='<send_user_message_question_reply>\n'+JSON.stringify([{questionItemId:'native_id',question:'Which color?',answer:'Blue'}])+'\n</send_user_message_question_reply>';
  assert.equal(displayUserText(text),'Which color?\n\nAnswer: Blue');assert.equal(displayUserText('Ordinary instruction'),'Ordinary instruction');
  assert.equal(displayUserText(text,{answerFirst:true}),'Answer: Blue\n\nWhich color?');
  assert.equal(displayUserText('<send_user_message_question_reply>invalid</send_user_message_question_reply>'),'<send_user_message_question_reply>invalid</send_user_message_question_reply>');
});
test('a recovered idle engine can use the fallback after its native idle minute',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const rpc=new EventEmitter();rpc.epoch=1;rpc.calls=[];
  rpc.request=async(method,params)=>{
    rpc.calls.push({method,params});
    if(method==='thread/read')return {thread:{id:'thread1',status:{type:'idle'}}};
    if(method==='thread/turns/list')return {data:[{id:'crashed_turn',status:'inProgress'}]};
    if(method==='thread/queue/add')return {queuedSubmission:{id:'queue1'}};
    if(method==='thread/queue/list')return {data:[{id:'queue1'}]};
    return {};
  };
  const service=new BridgeService(rpc,{workspaces:[]});
  await service.send('thread1',{mode:'queue',text:'Continue after recovery',requestId:'receipt_1234567890'});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(rpc.calls.some(c=>c.method==='thread/queue/start'),false);
  t.mock.timers.tick(60000);await new Promise(setImmediate);
  assert.ok(rpc.calls.some(c=>c.method==='thread/queue/start'&&c.params.queuedSubmissionId==='queue1'));
});

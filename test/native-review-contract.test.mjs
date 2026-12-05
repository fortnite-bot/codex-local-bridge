import test from 'node:test';
import assert from 'node:assert/strict';
import review from '../editor-owner/native-review.cjs';
import {nativeReviewOwner,validateReviewRequest,validReviewReply} from '../src/native-review.mjs';
import {NativeQueueHost} from '../editor-owner/native-queue-host.cjs';
import path from 'node:path';
import os from 'node:os';
function fixture() {
  const turn = {turnId:'blocked',status:'failed',error:{codexErrorInfo:'misalignmentPolicyViolation',misalignment:{detailedExplanation:'Full synthetic findings',reviewTarget:'server-issued-target',steer:{message:'Native continuation context'}}}};
  const conversation = {resumeState:'resumed',turns:[turn]};
  const calls = [];
  const native = {manager:{hasLocalHistorySubscription:()=>true,assertHistoryAttached(){},getConversation:()=>conversation,requestClient:{getAppServerVersion:()=> '0.169.0'},startTurn:async(...args)=>{calls.push(args);}}};
  const request = () => ({threadId:'chat',turnId:'blocked',revision:review.readNativeReview(native,'chat').revision,acknowledged:true});
  return {native,turn,conversation,calls,request};
}
test('reading full native findings is passive; continuation requires exact explicit acknowledgment',async()=>{
  const f=fixture(),snapshot=review.readNativeReview(f.native,'chat');
  assert.equal(snapshot.explanation,'Full synthetic findings');
  assert.equal(snapshot.canContinue,true);assert.equal(f.calls.length,0);
  assert.equal('message' in snapshot,false);assert.equal('target' in snapshot,false);
  await assert.rejects(review.continueNativeReview(f.native,{...f.request(),acknowledged:false}));
  await assert.rejects(review.continueNativeReview(f.native,{...f.request(),message:'injected'}));
  await review.continueNativeReview(f.native,f.request());
  assert.equal(f.calls.length,1);
  assert.deepEqual(f.calls[0],[ 'chat', {context:{responseItems:[{type:'message',role:'developer',content:[{type:'input_text',text:'Native continuation context'}]}]},request:{threadId:'chat',input:[],responsesapiClientMetadata:{misalignment_override:JSON.stringify({review_target:'server-issued-target'})}}} ]);
});
test('changed findings, latest turn, target or ownership invalidate an earlier decision',async()=>{
  for(const change of [f=>{f.turn.error.misalignment.detailedExplanation='Changed findings';},f=>{f.turn.error.misalignment.reviewTarget='new-target';},f=>{f.conversation.turns.push({turnId:'new',status:'inProgress'});},f=>{f.native.manager.hasLocalHistorySubscription=()=>false;}]) {
    const f=fixture(),request=f.request();change(f);
    await assert.rejects(review.continueNativeReview(f.native,request));assert.equal(f.calls.length,0);
  }
});
test('Send to Chat puts the server-owned findings in the same native continuation, with no second send',async()=>{
  const f=fixture();
  await review.continueNativeReview(f.native,{...f.request(),action:'send-to-chat'});
  assert.equal(f.calls.length,1);
  const input=f.calls[0][1].request.input;
  assert.equal(input.length,1);assert.equal(input[0].type,'text');
  assert.match(input[0].text,/verify these safety review findings before continuing other work/);
  assert.ok(input[0].text.includes('<review_findings>\nFull synthetic findings\n</review_findings>'));
  await assert.rejects(review.continueNativeReview(f.native,{...f.request(),action:'anything-else'}));
  assert.equal(f.calls.length,1);
});
test('unknown capability, missing explanation, mandatory target and incomplete tail fail closed',()=>{
  let f=fixture();f.native.manager.requestClient.getAppServerVersion=()=>null;assert.equal(review.readNativeReview(f.native,'chat').canContinue,false);
  f=fixture();f.turn.error.misalignment.detailedExplanation='';assert.equal(review.readNativeReview(f.native,'chat'),null);
  f=fixture();f.turn.requiresMisalignmentReviewTarget=true;delete f.turn.error.misalignment.reviewTarget;assert.equal(review.readNativeReview(f.native,'chat').canContinue,false);
  f=fixture();f.conversation.turnHistory={islands:[{newerBoundary:{status:'unloaded'},entries:[{value:'key'}]}],entitiesByKey:{key:f.turn}};assert.equal(review.readNativeReview(f.native,'chat'),null);
});
test('server review contract rejects browser supplied native context and ambiguous editor owners',async()=>{
  assert.throws(()=>validateReviewRequest({threadId:'chat',turnId:'blocked',revision:'a'.repeat(64),acknowledged:true,steer:'injected'}));
  const r={threadId:'chat',turnId:'blocked',revision:'a'.repeat(64),explanation:'Findings',canContinue:true};
  assert.equal(validReviewReply({review:r},'reviewSnapshot','other'),false);
  const hub={hosts:new Map([['1',{file:'one',writable:true,nativeReviewVersion:1}],['2',{file:'two',writable:true,nativeReviewVersion:1}]]),request:async()=>({review:r})};
  await assert.rejects(nativeReviewOwner(hub,'chat'),/More than one/);
  hub.request=async()=>{throw Error('Disconnected');};await assert.rejects(nativeReviewOwner(hub,'chat'),/could not be verified/);
});
test('capability discovery does not wait for queue initialization, while real queue access does',async()=>{
  const host=new NativeQueueHost({queuePath:path.join(os.tmpdir(),'review-fixture','queued-follow-ups.json')});
  let release;
  const ready=new Promise(resolve=>{release=resolve;});
  host.withNative=callback=>callback({coordinator:{executionReady:ready}});
  let reads=0;host.readRows=async()=> {reads++;return '[]';};host.serverInterface=()=>null;host.dispatchInterface=()=>null;host.admissionInterface=()=>null;
  const capabilities=await host.snapshot('bridge_queue_capabilities');
  assert.equal(capabilities.queueEditingVersion,2);assert.equal(reads,0);
  let read=false;const actual=host.snapshot('actual_chat').then(()=>{read=true;});
  await new Promise(resolve=>setImmediate(resolve));assert.equal(read,false);
  release();await actual;assert.equal(read,true);assert.equal(reads,1);host.close();
});

test('terminal native safety failures without same-chat continuation are omitted and never sent',async()=>{
  for(const steer of [undefined,{}, {message:''},{message:'  '},{message:42}]){
    const f=fixture(),request=f.request();f.turn.error.misalignment.steer=steer;
    assert.equal(review.readNativeReview(f.native,'chat'),null);
    await assert.rejects(review.continueNativeReview(f.native,request));
    assert.equal(f.calls.length,0);
  }
});

test('paused findings remain readable when native continuation is temporarily unavailable',()=>{
  const f=fixture();f.native.manager.requestClient.getAppServerVersion=()=>null;
  const snapshot=review.readNativeReview(f.native,'chat');
  assert.equal(snapshot.explanation,'Full synthetic findings');assert.equal(snapshot.canContinue,false);assert.equal(snapshot.canSendToChat,false);assert.equal(f.calls.length,0);
});

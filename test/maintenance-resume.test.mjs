import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {StorageCipher,readProtectedFile,writeProtectedFile} from '../src/protected-storage.mjs';
import {resumeMaintenanceWork} from '../scripts/resume-maintenance-work.mjs';

function fixture(t,goal=false){
 const runtime=fs.mkdtempSync(path.join(os.tmpdir(),'bridge-maintenance-resume-')),cipher=new StorageCipher(Buffer.alloc(32,7)),file=path.join(runtime,'maintenance-resume-plan.cbe');
 t.after(()=>{const actual=fs.realpathSync(runtime);assert.equal(path.dirname(actual),fs.realpathSync(os.tmpdir()));assert.ok(path.basename(actual).startsWith('bridge-maintenance-resume-'));fs.rmSync(actual,{recursive:true,force:true});});
 const row={threadId:'other_chat',status:'paused',originalTurn:{id:'prior'},originalGoal:goal?{status:'active',objective:'SYNTHETIC_ORIGINAL_GOAL'}:null,resumeRequestId:'original_goal_request',continuationRequestId:'original_continue_request',resumeGoalBody:{requestId:'original_goal_request'},resumeBody:{requestId:'original_continue_request',mode:'start',text:'SYNTHETIC_CONTINUATION'}};
 const plan={version:1,exclude:['supervisor','worker_one','worker_two'],resumeDeadline:'2026-12-05T23:15:00Z',targets:[row]};
 const save=()=>writeProtectedFile(file,Buffer.from(JSON.stringify(plan)),cipher);save();
 return{runtime,cipher,file,plan,row,save,readPlan:()=>JSON.parse(readProtectedFile(file,cipher))};
}
test('recovery waits for its deadline, stores protected original identities, and does not poll',async t=>{
 const f=fixture(t);let calls=0;
 const result=await resumeMaintenanceWork({...f,now:0,read:async()=>{calls++;}});
 assert.deepEqual(result,{due:false});assert.equal(calls,0);assert.equal(fs.readFileSync(f.file).includes(Buffer.from('SYNTHETIC_CONTINUATION')),false);
});
test('paused goals restore through the intended goal control without interrupting an already running turn',async t=>{
 const f=fixture(t,true),calls=[];
 const options={...f,force:true,read:async()=>({activeTurn:{id:'still_running'},turns:[{id:'prior',status:'inProgress'}],goal:{status:'paused',objective:f.row.originalGoal.objective}}),request:async(_runtime,url,body)=>{calls.push({url,body});return{status:'goal_resumed',turnId:'still_running'};}};
 assert.equal((await resumeMaintenanceWork(options)).complete,true);
 await resumeMaintenanceWork(options);assert.equal(calls.length,1);assert.match(calls[0].url,/\/resume-goal$/);assert.equal(calls[0].body.requestId,'original_goal_request');
});
test('an interrupted ordinary chat resumes the original continuation once, never as Steer',async t=>{
 const f=fixture(t),calls=[];
 const options={...f,force:true,read:async()=>({turns:[{id:'prior',status:'interrupted'}]}),request:async(_runtime,url,body)=>{calls.push({url,body});return{status:'inProgress',turnId:'continued'};}};
 assert.equal((await resumeMaintenanceWork(options)).complete,true);await resumeMaintenanceWork(options);
 assert.equal(calls.length,1);assert.equal(calls[0].body.mode,'start');assert.equal(calls[0].body.requestId,'original_continue_request');
});
test('later user work and new native reviews never trigger replay or automatic acknowledgement',async t=>{
 const later=fixture(t);let calls=0;
 const result=await resumeMaintenanceWork({...later,force:true,read:async()=>({turns:[{id:'new_user_work',status:'completed'}]}),request:async()=>{calls++;}});
 assert.equal(result.superseded,1);assert.equal(calls,0);
 const review=fixture(t,true);const blocked=await resumeMaintenanceWork({...review,force:true,read:async()=>({reviewRequired:true,goal:{status:'blocked',objective:review.row.originalGoal.objective}}),request:async()=>{calls++;}});
 assert.equal(blocked.needsAttention,1);assert.equal(blocked.complete,false);assert.equal(calls,0);
});
test('a lost acknowledgement keeps its original identity and observes running work before retrying',async t=>{
 const f=fixture(t);let running=false,calls=0;
 const options={...f,force:true,read:async()=>running?{activeTurn:{id:'continued'}}:{turns:[{id:'prior',status:'interrupted'}]},request:async()=>{calls++;running=true;throw Error('Synthetic acknowledgement lost');}};
 assert.equal((await resumeMaintenanceWork(options)).needsAttention,1);assert.equal(f.readPlan().targets[0].continuationRequestId,'original_continue_request');
 assert.equal((await resumeMaintenanceWork(options)).complete,true);assert.equal(calls,1);
});
test('excluded supervisor/worker IDs are rejected before any recovery action',async t=>{
 const f=fixture(t);f.plan.targets.push({...f.row,threadId:'worker_one'});f.save();let calls=0;
 await assert.rejects(resumeMaintenanceWork({...f,force:true,read:async()=>{calls++;}}),/Invalid maintenance recovery plan/);assert.equal(calls,0);
});

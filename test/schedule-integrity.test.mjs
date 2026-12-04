import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {ScheduleStore,verifyScheduleAudit,auditHash} from '../src/schedule-integrity.mjs';
import {MessageScheduler} from '../src/scheduler.mjs';

const now=Date.parse('2026-12-04T10:00:00Z');
function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bridge-schedule-integrity-'));
  t.after(()=>{const resolved=fs.realpathSync(dir);if(path.dirname(resolved)!==fs.realpathSync(os.tmpdir())||!path.basename(resolved).startsWith('bridge-schedule-integrity-'))throw Error('Unexpected fixture');fs.rmSync(resolved,{recursive:true,force:true});});
  const file=path.join(dir,'schedules.json'),key=path.join(dir,'signing.pem'),store=new ScheduleStore(file,key);
  return {dir,file,key,store,load:()=>new ScheduleStore(file,key).read()};
}
const input={threadId:'fixture',text:'Private schedule prompt',mode:'queue',timeZone:'UTC',dueLocal:'2026-12-04T11:00:00'};

test('authorized create/edit/cancel appends signed before/after hashes and request identities',t=>{
  const f=fixture(t),scheduler=new MessageScheduler({file:f.file,storage:f.store,now:()=>now,deliver:()=>{}});
  const job=scheduler.create(input,{kind:'create',requestId:'a'.repeat(16),source:{surface:'ios_browser'}}),first=f.store.export();
  scheduler.update(job.id,{...input,dueLocal:'2026-12-04T12:00:00'},{kind:'update',requestId:'b'.repeat(16)});
  scheduler.cancel(job.id,{kind:'cancel',requestId:'c'.repeat(16)});
  const audit=f.store.export(),verified=verifyScheduleAudit(audit,audit.publicKey,first);
  assert.equal(verified.head.sequence,3);assert.equal(audit.events[1].changes[0].before,audit.events[0].changes[0].after);
  assert.equal(audit.events[1].context.requestId,'b'.repeat(16));assert.equal(audit.events[2].context.kind,'cancel');
  assert.equal(JSON.stringify(audit).includes(input.text),false);assert.equal(JSON.stringify(audit).includes('PRIVATE KEY'),false);
  assert.equal(f.load().jobs[0].status,'cancelled');
  const exportFile=path.join(f.dir,'audit.json'),publicKey=path.join(f.dir,'public.pem');fs.writeFileSync(exportFile,JSON.stringify(audit));fs.writeFileSync(publicKey,audit.publicKey);
  assert.match(execFileSync(process.execPath,['scripts/verify-schedule-audit.mjs',exportFile,publicKey],{encoding:'utf8'}),/Verified 3 signed/);
});

test('legacy migration preserves all jobs, retains unsigned backup and marks the trust baseline honestly',t=>{
  const f=fixture(t),jobs=[{id:'one',text:'Old prompt',status:'scheduled',dueAt:'2026-12-10T10:00:00Z'},{id:'two',status:'delivered'}];
  const original=JSON.stringify({version:1,jobs});fs.writeFileSync(f.file,original);
  assert.deepEqual(f.store.read().jobs,jobs);assert.equal(fs.readFileSync(f.file+'.unsigned-backup','utf8'),original);
  assert.equal(f.store.export().events[0].context.kind,'legacy-baseline');assert.deepEqual(f.load().jobs,jobs);
});

test('tampered jobs, ordering, signatures, reordered history and missing signed records are rejected',t=>{
  for(const damage of [
    value=>value.jobs[0].text='Altered',
    value=>value.jobs.reverse(),
    value=>value.audit.events[0].context.source='Forged',
    value=>value.audit.events[0].signature='0'.repeat(128),
    value=>value.audit.events.reverse(),
    value=>value.audit.events.splice(0,1),
    value=>{value.jobs[0].text='Forged';value.audit.events.at(-1).changes[0].after=auditHash(value.jobs[0]);}
  ]){
    const f=fixture(t);f.store.read();f.store.write({jobs:[{id:'one',text:'Original'},{id:'two',text:'Another'}]});f.store.write({jobs:[{id:'one',text:'Edited'},{id:'two',text:'Another'}]});
    const saved=JSON.parse(fs.readFileSync(f.file,'utf8'));damage(saved);fs.writeFileSync(f.file,JSON.stringify(saved));assert.throws(f.load,/integrity/);
  }
});

test('missing keys, store deletion and unsigned downgrade never regenerate trust silently',t=>{
  for(const damage of ['key','file','downgrade']){
    const f=fixture(t);f.store.read();f.store.write({jobs:[{id:'fixture'}]});
    if(damage==='key')fs.unlinkSync(f.key);else if(damage==='file')fs.unlinkSync(f.file);else fs.writeFileSync(f.file,JSON.stringify({version:1,jobs:[]}));
    assert.throws(f.load,/integrity/);
  }
});

test('an externally pinned checkpoint detects rollback of a valid signed prefix',t=>{
  const f=fixture(t);f.store.read();f.store.write({jobs:[{id:'fixture',value:1}]});const earlier=f.store.export();
  f.store.write({jobs:[{id:'fixture',value:2}]});const later=f.store.export();
  assert.doesNotThrow(()=>verifyScheduleAudit(earlier,earlier.publicKey));
  assert.throws(()=>verifyScheduleAudit(earlier,earlier.publicKey,later),/integrity/);
  const wrongKey=crypto.generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'pem'});
  assert.throws(()=>verifyScheduleAudit(later,wrongKey),/integrity/);
});

test('editing the live store blocks edits and delivery before any upstream action',async t=>{
  const f=fixture(t);let clock=now,sends=0,opens=0;
  const scheduler=new MessageScheduler({file:f.file,storage:f.store,now:()=>clock,prepare:async()=>opens++,deliver:async()=>sends++});
  const job=scheduler.create(input);const damaged=JSON.parse(fs.readFileSync(f.file,'utf8'));damaged.jobs[0].text='Tampered';fs.writeFileSync(f.file,JSON.stringify(damaged));
  assert.throws(()=>scheduler.update(job.id,{...input,text:'Overwrite'}),/integrity/);
  clock+=2*60*60*1000;await assert.rejects(scheduler.tick(),/integrity/);assert.equal(sends,0);assert.equal(opens,0);
  assert.equal(JSON.parse(fs.readFileSync(f.file,'utf8')).jobs[0].text,'Tampered');
});

test('signed dispatch recovery preserves uncertainty and does not replay a possibly sent message',async t=>{
  const f=fixture(t);let sends=0;const scheduler=new MessageScheduler({file:f.file,storage:f.store,now:()=>now,deliver:async()=>sends++});
  const job=scheduler.create(input);scheduler.jobs.get(job.id).status='dispatching';scheduler.save();
  const recovered=new MessageScheduler({file:f.file,storage:new ScheduleStore(f.file,f.key),now:()=>now+86400000,receipt:()=>({state:'pending'}),deliver:async()=>sends++});
  await recovered.tick();assert.equal(recovered.get(job.id).status,'unknown');assert.equal(sends,0);
});

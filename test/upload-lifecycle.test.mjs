import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {UploadLifecycle} from '../src/upload-lifecycle.mjs';
import {StorageCipher,loadStorageCipher,writeProtectedFile,readProtectedFile,isProtected} from '../src/protected-storage.mjs';
import {ScheduleStore} from '../src/schedule-integrity.mjs';
import {Journal} from '../src/journal.mjs';
import {createStateBackup,verifyStateBackup,restoreStateBackup} from '../src/state-backup.mjs';

function fixture(t){
  const runtime=fs.mkdtempSync(path.join(os.tmpdir(),'bridge-upload-lifecycle-')),wrapper=new StorageCipher(crypto.randomBytes(32));let key,now=1000;
  const protect=(bytes,{decrypt=false}={})=>{if(decrypt)return wrapper.open(bytes,'synthetic-wrap');key=Buffer.from(bytes);return wrapper.seal(bytes,'synthetic-wrap');};
  const cipher=loadStorageCipher(runtime,{create:true,protect}),lifecycle=new UploadLifecycle({runtime,cipher,now:()=>now,graceMs:100});
  fs.mkdirSync(path.join(runtime,'uploads'));
  t.after(()=>{const actual=fs.realpathSync(runtime);assert.equal(path.dirname(actual),fs.realpathSync(os.tmpdir()));assert.ok(path.basename(actual).startsWith('bridge-upload-lifecycle-'));fs.rmSync(actual,{recursive:true,force:true});});
  const create=(registered=true)=>{const id=crypto.randomUUID();writeProtectedFile(path.join(runtime,'uploads',id),Buffer.from('SYNTHETIC_IMAGE_'+id),cipher);if(registered)lifecycle.register(id,'uploader');return id;};
  return {runtime,cipher,lifecycle,key,create,expire:()=>{now+=101;}};
}

test('only cancelled, expired, newly owned images are collected; unknown and unsent images stay intact',t=>{
  const f=fixture(t),cancelled=f.create(),pending=f.create(),historical=f.create(false);
  assert.throws(()=>f.lifecycle.release(cancelled,'other-uploader'),error=>error.status===403);
  f.lifecycle.release(cancelled,'uploader');assert.equal(f.lifecycle.collect().removed,0);
  f.expire();assert.equal(f.lifecycle.collect().removed,1);
  assert.equal(fs.existsSync(path.join(f.runtime,'uploads',cancelled)),false);
  for(const id of [pending,historical])assert.equal(fs.existsSync(path.join(f.runtime,'uploads',id)),true);
  assert.equal(f.lifecycle.release(historical,'uploader').releaseScheduled,false);
  assert.ok(isProtected(fs.readFileSync(f.lifecycle.file)));
  assert.equal(fs.readFileSync(f.lifecycle.file).includes(Buffer.from('uploader')),false);
});

test('immutable exposure pins survive stale registry copies and cannot be undone by cancellation claims',t=>{
  const f=fixture(t),id=f.create();f.lifecycle.release(id,'uploader');
  const stale=fs.readFileSync(f.lifecycle.file);f.lifecycle.pin([id]);fs.writeFileSync(f.lifecycle.file,stale);
  assert.equal(f.lifecycle.release(id,'uploader',{unused:true}).releaseScheduled,false);
  f.expire();assert.equal(f.lifecycle.collect().removed,0);assert.equal(fs.existsSync(path.join(f.runtime,'uploads',id)),true);
  assert.ok(isProtected(fs.readFileSync(f.lifecycle.guardFile(id))));
});

test('cleanup claims exclude new consumers and resume safely after interruption before unlink',t=>{
  const f=fixture(t),id=f.create();f.lifecycle.release(id,'uploader');f.expire();
  const row=f.lifecycle.load().records[id];f.lifecycle.createGuard(id,{kind:'claim',digest:row.digest,owner:row.owner,releasedAt:row.releasedAt,at:1101});
  assert.equal(fs.existsSync(path.join(f.runtime,'uploads',id)),true);
  assert.throws(()=>f.lifecycle.pin([id]),error=>error.status===409);
  assert.equal(f.lifecycle.collect().removed,1);assert.equal(f.lifecycle.collect().removed,0);
  assert.throws(()=>f.lifecycle.pin([id]),error=>error.status===409);
});

test('a different process pins prepared encrypted work before publishing it',t=>{
  const f=fixture(t),id=f.create();f.lifecycle.release(id,'uploader');f.expire();
  const code=`import {StorageCipher} from ${JSON.stringify(new URL('../src/protected-storage.mjs',import.meta.url).href)};import {prepareSupervisorRequest} from ${JSON.stringify(new URL('../scripts/chat-supervisor.mjs',import.meta.url).href)};prepareSupervisorRequest(process.env.SYNTHETIC_RUNTIME,{threadId:'synthetic_chat',text:'Use image '+process.env.SYNTHETIC_IMAGE_ID},{cipher:new StorageCipher(Buffer.from(process.env.SYNTHETIC_KEY,'hex'))});`;
  execFileSync(process.execPath,['--input-type=module','-e',code],{env:{...process.env,SYNTHETIC_RUNTIME:f.runtime,SYNTHETIC_IMAGE_ID:id,SYNTHETIC_KEY:f.key.toString('hex')},stdio:'pipe',windowsHide:true});
  assert.equal(f.lifecycle.guard(id).kind,'pin');assert.equal(f.lifecycle.collect().removed,0);
  const prepared=fs.readdirSync(f.runtime).find(name=>name.startsWith('supervisor-request-'));assert.ok(prepared);assert.ok(isProtected(fs.readFileSync(path.join(f.runtime,prepared))));
});

test('saved drafts and future schedules protect their attachment references',t=>{
  const f=fixture(t),draft=f.create(),scheduled=f.create();for(const id of [draft,scheduled])f.lifecycle.release(id,'uploader');f.expire();
  fs.mkdirSync(path.join(f.runtime,'drafts'));
  writeProtectedFile(path.join(f.runtime,'drafts','a'.repeat(64)+'.cbe'),Buffer.from(JSON.stringify({attachments:[draft]})),f.cipher);
  writeProtectedFile(path.join(f.runtime,'schedules.json'),Buffer.from(JSON.stringify({jobs:[{options:{attachments:[scheduled]}}]})),f.cipher);
  assert.equal(f.lifecycle.collect().removed,0);assert.equal(f.lifecycle.guard(draft).kind,'pin');assert.equal(f.lifecycle.guard(scheduled).kind,'pin');
});

test('modified image bytes and invalid encrypted ownership state never authorize deletion',t=>{
  const f=fixture(t),id=f.create();f.lifecycle.release(id,'uploader');f.expire();
  writeProtectedFile(path.join(f.runtime,'uploads',id),Buffer.from('CHANGED_IMAGE'),f.cipher);
  assert.throws(()=>f.lifecycle.collect(),/Upload bytes changed/);assert.equal(f.lifecycle.guard(id),null);
  const broken=fs.readFileSync(f.lifecycle.file);broken[broken.length-1]^=1;fs.writeFileSync(f.lifecycle.file,broken);
  assert.throws(()=>f.lifecycle.collect());assert.ok(fs.existsSync(path.join(f.runtime,'uploads',id)));
});

test('signed backups retain encrypted upload ownership and immutable exposure guards across restore',async t=>{
  const f=fixture(t),id=f.create();f.lifecycle.release(id,'uploader');f.lifecycle.pin([id]);
  fs.writeFileSync(path.join(f.runtime,'config.json'),'{}');for(const name of ['access-token','backend-token'])fs.writeFileSync(path.join(f.runtime,name),crypto.randomBytes(32).toString('base64url'));
  const journal=new Journal(path.join(f.runtime,'receipts.jsonl'),{cipher:f.cipher,autoCompact:false});await journal.run('synthetic_backup','fixture',{},async()=>({ok:true}));
  const store=new ScheduleStore(path.join(f.runtime,'schedules.json'),path.join(f.runtime,'schedule-signing-key.pem'),{cipher:f.cipher});store.read();store.write({jobs:[]});
  const result=await createStateBackup(f.runtime,{cipher:f.cipher,version:'synthetic'}),backup=path.join(f.runtime,'backups',result.backupId);
  const manifest=await verifyStateBackup(backup,store.publicKey,{cipher:f.cipher});assert.ok(manifest.files.some(row=>row.name==='upload-lifecycle.cbe'));assert.ok(manifest.files.some(row=>row.name===path.basename(f.lifecycle.guardFile(id))));
  const restored=path.join(f.runtime,'restored');await restoreStateBackup(backup,restored,store.publicKey,{cipher:f.cipher});
  const lifecycle=new UploadLifecycle({runtime:restored,cipher:f.cipher,now:()=>9999999,graceMs:100});assert.equal(lifecycle.collect().removed,0);
  assert.equal(readProtectedFile(path.join(restored,'uploads',id),f.cipher).toString(),'SYNTHETIC_IMAGE_'+id);
});

test('one expiry deadline survives restart; untracked older writers invalidate deletion eligibility',t=>{
  const f=fixture(t),first={pid:123,startedAt:'2026-12-05T00:00:00Z'},second={pid:124,startedAt:'2026-12-05T01:00:00Z'};
  f.lifecycle.beginWriter(null,first);const id=f.create();f.lifecycle.release(id,'uploader');
  const timers=[];const restarted=new UploadLifecycle({runtime:f.runtime,cipher:f.cipher,now:()=>1050,graceMs:100,setTimer:(fn,delay)=>{const entry={fn,delay};timers.push(entry);return entry;},clearTimer:()=>{}});
  restarted.beginWriter(first,second);restarted.start(()=>restarted.collect());assert.equal(timers.at(-1).delay,50);assert.equal(restarted.nextAt,1100);restarted.stop();
  const unknown={pid:125,startedAt:'2026-12-05T02:00:00Z'};f.lifecycle.beginWriter(unknown,{pid:126,startedAt:'2026-12-05T03:00:00Z'});f.expire();assert.equal(f.lifecycle.collect().removed,0);assert.ok(fs.existsSync(path.join(f.runtime,'uploads',id)));
});

test('cancelled-image cleanup uses a due-time wakeup, not an idle interval or backup setting',async t=>{
  const f=fixture(t),timers=[];let now=1000,runs=0;
  const lifecycle=new UploadLifecycle({runtime:f.runtime,cipher:f.cipher,now:()=>now,graceMs:100,setTimer:(fn,delay)=>{const entry={fn,delay};timers.push(entry);return entry;},clearTimer:()=>{}});
  lifecycle.start(()=>{runs++;return lifecycle.collect();});assert.equal(timers.length,0);
  const id=f.create();lifecycle.release(id,'uploader');assert.equal(timers.at(-1).delay,100);assert.equal(runs,0);
  now=1101;await timers.at(-1).fn();assert.equal(runs,1);assert.equal(lifecycle.nextAt,null);assert.equal(fs.existsSync(path.join(f.runtime,'uploads',id)),false);lifecycle.stop();
});

test('uncertain cleanup retains bytes and backs off instead of spinning on an overdue deadline',async t=>{
  const f=fixture(t),id=f.create(),timers=[];let now=1000;
  const lifecycle=new UploadLifecycle({runtime:f.runtime,cipher:f.cipher,now:()=>now,graceMs:100,setTimer:(fn,delay)=>{const entry={fn,delay};timers.push(entry);return entry;},clearTimer:()=>{}});
  lifecycle.start(()=>lifecycle.collect());lifecycle.release(id,'uploader');
  writeProtectedFile(path.join(f.runtime,'uploads',id),Buffer.from('CHANGED_IMAGE'),f.cipher);now=1101;
  await timers.at(-1).fn();assert.equal(timers.at(-1).delay,300000);assert.ok(lifecycle.error);assert.ok(fs.existsSync(path.join(f.runtime,'uploads',id)));lifecycle.stop();
});

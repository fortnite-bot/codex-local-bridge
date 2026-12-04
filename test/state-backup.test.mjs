import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {Journal} from '../src/journal.mjs';
import {ScheduleStore} from '../src/schedule-integrity.mjs';
import {createStateBackup,verifyStateBackup,restoreStateBackup} from '../src/state-backup.mjs';
import {StateMaintenance} from '../src/state-maintenance.mjs';

async function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'bridge-state-backup-')),runtime=path.join(root,'runtime');fs.mkdirSync(runtime);
  t.after(()=>{const resolved=fs.realpathSync(root);if(path.dirname(resolved)!==fs.realpathSync(os.tmpdir())||!path.basename(resolved).startsWith('bridge-state-backup-'))throw Error('Unexpected fixture');fs.rmSync(resolved,{recursive:true,force:true});});
  fs.writeFileSync(path.join(runtime,'config.json'),JSON.stringify({fixture:true}));for(const name of ['access-token','backend-token'])fs.writeFileSync(path.join(runtime,name),crypto.randomBytes(32).toString('base64url'));
  const journal=new Journal(path.join(runtime,'receipts.jsonl'),{autoCompact:false});await journal.run('known_request_1234','send:fixture',{},async()=>({status:'queued'}));
  const storage=new ScheduleStore(path.join(runtime,'schedules.json'),path.join(runtime,'schedule-signing-key.pem'));storage.read();storage.write({jobs:[]});
  fs.mkdirSync(path.join(runtime,'uploads'));const photo=crypto.randomUUID();fs.writeFileSync(path.join(runtime,'uploads',photo),Buffer.from('binary fixture\0with bytes'));
  return{root,runtime,journal,storage,photo};
}

test('signed consistent backup restores exact state and photos into a fresh guarded destination',async t=>{
  const f=await fixture(t),result=await createStateBackup(f.runtime,{version:'fixture'}),backup=path.join(f.runtime,'backups',result.backupId),publicKey=f.storage.publicKey;
  const verified=await verifyStateBackup(backup,publicKey);assert.equal(verified.backupId,result.backupId);assert.equal(verified.files.some(file=>/backend\.json|bridge\.json/.test(file.name)),false);
  const destination=path.join(f.root,'restored'),restored=await restoreStateBackup(backup,destination,publicKey);assert.equal(restored.reviewRequired,true);assert.ok(fs.existsSync(path.join(destination,'restore-review.json')));assert.equal(JSON.parse(fs.readFileSync(path.join(destination,'config.json'),'utf8')).restoreReviewRequired,true);
  assert.deepEqual(fs.readFileSync(path.join(destination,'uploads',f.photo)),fs.readFileSync(path.join(f.runtime,'uploads',f.photo)));
  assert.deepEqual([...new Journal(path.join(destination,'receipts.jsonl'),{autoCompact:false}).entries],[...f.journal.entries]);
  const keyFile=path.join(f.root,'trusted-public.pem');fs.writeFileSync(keyFile,publicKey);assert.match(execFileSync(process.execPath,['scripts/state-maintenance.mjs','verify','--backup',backup,'--trusted-key',keyFile],{encoding:'utf8'}),/verified/);
  await assert.rejects(restoreStateBackup(backup,destination,publicKey),/EEXIST/);
});

test('backup tampering, foreign signing identity and unexpected files are refused before restore writes',async t=>{
  const f=await fixture(t),result=await createStateBackup(f.runtime,{version:'fixture'}),backup=path.join(f.runtime,'backups',result.backupId),key=f.storage.publicKey;
  const foreign=crypto.generateKeyPairSync('ed25519').publicKey.export({format:'pem',type:'spki'});await assert.rejects(verifyStateBackup(backup,foreign),/trusted key/);
  fs.writeFileSync(path.join(backup,'unexpected.txt'),'Not in manifest');await assert.rejects(verifyStateBackup(backup,key),/Unexpected file/);fs.unlinkSync(path.join(backup,'unexpected.txt'));
  fs.appendFileSync(path.join(backup,'receipts.jsonl'),'tampered');const target=path.join(f.root,'must-not-exist');await assert.rejects(restoreStateBackup(backup,target,key),/integrity/);assert.equal(fs.existsSync(target),false);
});

test('maintenance drains writers and suspends automatic queues before snapshot, then restores readiness',async t=>{
  const f=await fixture(t);let finish,began;const entered=new Promise(resolve=>began=resolve),service={maintenance:false,queues:{suspended:false},queueOperations:new Map(),waitingQueues:new Set(),advanceQueue(){}};
  const scheduler={started:true,storage:f.storage,stop(){this.started=false;},start(){this.started=true;},whenIdle:()=>Promise.resolve()};
  const maintenance=new StateMaintenance({...f,scheduler,service:()=>service,version:'fixture'});
  const active=f.journal.run('held_backup_request','send:fixture',{},async()=>{began();await new Promise(resolve=>finish=resolve);return{status:'queued'};});await entered;
  const backing=maintenance.run('backup_request_123','backup');await new Promise(setImmediate);assert.equal(service.maintenance,true);assert.equal(service.queues.suspended,true);assert.equal(scheduler.started,false);
  finish();await active;const result=await backing;assert.equal(service.maintenance,false);assert.equal(scheduler.started,true);
  const backup=path.join(f.runtime,'backups',result.backupId);await verifyStateBackup(backup,f.storage.publicKey);assert.equal(new Journal(path.join(backup,'receipts.jsonl'),{autoCompact:false}).entries.get('held_backup_request').state,'complete');
  const blocked=new StateMaintenance({...f,scheduler,service:()=>service,version:'fixture',restoreBlocked:true});await assert.rejects(blocked.run('blocked_request_12','compact'),/reconciliation/);
});

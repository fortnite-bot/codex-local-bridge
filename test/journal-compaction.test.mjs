import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {Journal} from '../src/journal.mjs';

function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'bridge-compact-'));t.after(()=>{const resolved=fs.realpathSync(root);if(path.dirname(resolved)!==fs.realpathSync(os.tmpdir())||!path.basename(resolved).startsWith('bridge-compact-'))throw Error('Unexpected fixture');fs.rmSync(resolved,{recursive:true,force:true});});return path.join(root,'receipts.jsonl');}

test('compaction retains every latest identity, Stop/resume intent and uncertain outcome after restart',async t=>{
  const file=fixture(t),journal=new Journal(file,{autoCompact:false});let sends=0;
  await journal.run('complete_request_1','send:fixture',{},async()=>({threadId:'fixture',queuedId:'queued',status:'queued'}));
  await journal.run('stop_request_1234','stop:fixture',{},async()=>({threadId:'fixture',turnId:'turn',status:'stop_requested'}));
  await assert.rejects(journal.run('uncertain_request','send:fixture',{},async()=>{throw Error('Unknown outcome');}));
  const before=[...journal.entries];const compacted=await journal.compact();assert.equal(compacted.before,6);assert.equal(compacted.after,3);
  const recovered=new Journal(file,{autoCompact:false});assert.deepEqual([...recovered.entries],before);
  await recovered.run('complete_request_1','send:fixture',{},async()=>sends++);
  await assert.rejects(recovered.run('uncertain_request','send:fixture',{},async()=>sends++),error=>error.code==='delivery_unknown');assert.equal(sends,0);
});

test('in-flight delivery and simultaneous appends remain serialized around compaction',async t=>{
  const file=fixture(t),journal=new Journal(file,{autoCompact:false});let release,began;const entered=new Promise(resolve=>began=resolve);
  const first=journal.run('held_request_12345','send:fixture',{},async()=>{began();await new Promise(resolve=>release=resolve);return{status:'queued'};});await entered;
  const compacting=journal.compact(),second=journal.run('later_request_1234','send:fixture',{},async()=>({status:'queued'}));await compacting;
  assert.equal(new Journal(file,{autoCompact:false}).entries.get('held_request_12345').state,'pending');release();await Promise.all([first,second]);
  assert.deepEqual([...new Journal(file,{autoCompact:false}).entries],[...journal.entries]);
});

test('an interrupted atomic replacement preserves the old log and later requests',async t=>{
  const file=fixture(t),journal=new Journal(file,{autoCompact:false});await journal.run('before_request_123','send:fixture',{},async()=>({status:'queued'}));const before=fs.readFileSync(file);
  const mock=t.mock.method(fs.promises,'rename',async()=>{throw Error('Injected replacement failure');});await assert.rejects(journal.compact(),/replacement failure/);mock.mock.restore();assert.deepEqual(fs.readFileSync(file),before);
  await journal.run('after_request_1234','send:fixture',{},async()=>({status:'queued'}));assert.equal(new Journal(file,{autoCompact:false}).entries.size,2);
});

test('automatic compaction bounds superseded records without deleting request tombstones',async t=>{
  const file=fixture(t),operation='send:fixture',input={};
  const fingerprint=crypto.createHash('sha256').update(JSON.stringify([operation,input])).digest('hex');
  const seed=[],expected=new Map(),requestedAt='2026-01-01T00:00:00.000Z';
  for(let i=0;i<200;i++){
    const id='request_'+String(i).padStart(16,'0'),pending={id,fingerprint,operation,state:'pending',at:requestedAt,requestedAt};
    const complete={...pending,state:'complete',result:{status:'queued',ordinal:i}};
    seed.push(pending,complete);expected.set(id,complete);
  }
  // Exactly at the startup boundary: 400 is not greater than 200*1.5+100.
  // Seed the valid history in one durable write, retaining real flushes for the
  // single new action and the atomic automatic-compaction transition below.
  fs.writeFileSync(file,seed.map(record=>JSON.stringify(record)).join('\n')+'\n',{mode:0o600,flush:true});
  const seededBytes=fs.readFileSync(file),journal=new Journal(file,{compactAfterBytes:1});
  await new Promise(setImmediate);await journal.writing;
  assert.equal(journal.records,400);assert.equal(journal.entries.size,200);
  assert.deepEqual([...journal.entries],[...expected]);assert.deepEqual(fs.readFileSync(file),seededBytes);
  let actions=0;
  const id='request_'+String(200).padStart(16,'0'),result={status:'queued',ordinal:200};
  await journal.run(id,operation,input,async()=>{actions++;return result;});
  await new Promise(setImmediate);await journal.writing;
  // Pending alone reaches 401<=401.5; its complete record reaches 402>401.5.
  assert.equal(actions,1);assert.equal(journal.entries.size,201);assert.equal(journal.records,201);
  for(const [oldId,record]of expected)assert.deepEqual(journal.entries.get(oldId),record);
  assert.equal(journal.entries.get(id).state,'complete');assert.deepEqual(journal.entries.get(id).result,result);
  const compactedBytes=fs.readFileSync(file),recovered=new Journal(file,{autoCompact:false});
  assert.equal(compactedBytes.toString('utf8').trimEnd().split('\n').length,201);
  assert.deepEqual([...recovered.entries],[...journal.entries]);
  const oldId='request_'+String(150).padStart(16,'0');
  assert.deepEqual(await recovered.run(oldId,operation,input,async()=>{actions++;return{};}),expected.get(oldId).result);
  assert.equal(actions,1);assert.deepEqual(fs.readFileSync(file),compactedBytes);
  assert.deepEqual([...new Journal(file,{autoCompact:false}).entries],[...journal.entries]);
});

test('streamed startup handles Unicode and safely appends after a valid legacy final line without newline',async t=>{
  const file=fixture(t),record={id:'unicode_request_12',fingerprint:'a'.repeat(64),operation:'send:fixture',state:'complete',result:{text:'ë'.repeat(70000)}};
  fs.writeFileSync(file,JSON.stringify(record));const journal=new Journal(file,{autoCompact:false});assert.deepEqual(journal.entries.get(record.id),record);
  await journal.run('next_request_12345','send:fixture',{},async()=>({status:'queued'}));assert.equal(new Journal(file,{autoCompact:false}).entries.size,2);
});

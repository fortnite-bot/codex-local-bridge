import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Journal} from '../src/journal.mjs';
import {MessageScheduler, deliveryId} from '../src/scheduler.mjs';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-bridge-restore-'));
  t.after(() => {
    const resolved = fs.realpathSync(root), parent = fs.realpathSync(os.tmpdir());
    if (path.dirname(resolved) !== parent || !path.basename(resolved).startsWith('codex-bridge-restore-')) throw Error('Unexpected restore fixture path');
    fs.rmSync(resolved, {recursive:true, force:true});
  });
  return root;
}

test('a consistent receipt/schedule/upload backup restores without replaying completed or uncertain sends', async t => {
  const root = fixture(t), original = path.join(root, 'original'), restored = path.join(root, 'restored');
  fs.mkdirSync(original); fs.mkdirSync(restored);
  const receiptFile = path.join(original, 'receipts.jsonl'), journal = new Journal(receiptFile);
  const result = {threadId:'fixture', status:'queued', queuedId:'original_queue_id'};
  await journal.run(deliveryId('completed_job'), 'send:fixture', {text:'Completed fixture'}, async () => result);
  await assert.rejects(journal.run(deliveryId('uncertain_job'), 'send:fixture', {text:'Uncertain fixture'}, async () => { throw Error('Connection lost after dispatch'); }));
  fs.writeFileSync(path.join(original, 'schedules.json'), JSON.stringify({version:1, jobs:[
    {id:'completed_job', threadId:'fixture', status:'dispatching'},
    {id:'uncertain_job', threadId:'fixture', status:'dispatching'}
  ]}));
  const photo = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==', 'base64');
  fs.writeFileSync(path.join(original, 'upload-fixture'), photo);
  // All fixture writers are settled before taking this consistency snapshot.
  await journal.writing;
  for (const name of ['receipts.jsonl', 'schedules.json', 'upload-fixture']) fs.copyFileSync(path.join(original, name), path.join(restored, name));
  const recovered = new Journal(path.join(restored, 'receipts.jsonl'));
  let sends = 0;
  const scheduler = new MessageScheduler({file:path.join(restored, 'schedules.json'), receipt:id=>recovered.entries.get(id), ready:()=>true, deliver:async()=>{ sends++; }});
  t.after(()=>scheduler.stop());
  await scheduler.tick();
  assert.equal(scheduler.get('completed_job').status, 'delivered');
  assert.deepEqual(scheduler.get('completed_job').result, result);
  assert.equal(scheduler.get('uncertain_job').status, 'unknown');
  assert.equal(sends, 0);
  assert.deepEqual(fs.readFileSync(path.join(restored, 'upload-fixture')), photo);
  assert.deepEqual(await recovered.run(deliveryId('completed_job'), 'send:fixture', {text:'Completed fixture'}, async()=>{ sends++; }), result);
  await assert.rejects(recovered.run(deliveryId('uncertain_job'), 'send:fixture', {text:'Uncertain fixture'}, async()=>{ sends++; }), error=>error.code==='delivery_unknown');
  assert.equal(sends, 0);
});

test('damaged receipt backups fail closed without disclosing record contents or changing the file', t => {
  const root = fixture(t), file = path.join(root, 'receipts.jsonl');
  for (const content of ['{"private_fixture":"unfinished', 'null\n', '{}\n', '[]\n', '{"id":"short","state":"complete"}\n']) {
    fs.writeFileSync(file, content);
    assert.throws(()=>new Journal(file), error=>/Receipt storage/.test(error.message) && !error.message.includes('private_fixture'));
    assert.equal(fs.readFileSync(file, 'utf8'), content);
  }
});

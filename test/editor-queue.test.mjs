import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import {EditorQueue} from '../src/editor-queue.mjs';

test('native composer text and photos mirror on atomic saves without changing native permissions or files',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'bridge-editor-queue-')),file=path.join(dir,'queued-follow-ups.json');
  t.after(async()=>{const absolute=await fs.realpath(dir);if(path.dirname(absolute)!==await fs.realpath(os.tmpdir()) || !path.basename(absolute).startsWith('bridge-editor-queue-'))throw Error('Unexpected cleanup path');await fs.rm(absolute,{recursive:true,force:true});});
  const image='data:image/png;base64,aGVsbG8=',data={thread:[{id:'native',text:'Keep my photo',context:{imageAttachments:[{id:'picture',src:image}]},submissionOptions:{agentMode:'full-access',permissionProfileId:':danger-full-access'}}]};
  const original=JSON.stringify(data);await fs.writeFile(file,original);
  const queue=new EditorQueue([file]);t.after(()=>queue.close());const rows=await queue.read('thread');
  assert.equal(rows[0].source,'editor');assert.equal(rows[0].input[1].url,image);assert.equal('submissionOptions' in rows[0],false);assert.equal(await fs.readFile(file,'utf8'),original);
  const changed=once(queue,'changed');await fs.writeFile(file+'.tmp',JSON.stringify({thread:[]}));await fs.rename(file+'.tmp',file);await changed;
  assert.deepEqual(await queue.read('thread'),[]);
});

test('an unsupported native state format does not crash the Bridge or clear the native file',async t=>{
  const file=path.join(os.tmpdir(),'bridge-editor-queue-invalid-'+process.pid+'.json');await fs.writeFile(file,'not json');
  t.after(()=>fs.unlink(file));const queue=new EditorQueue([file]);t.after(()=>queue.close());
  assert.deepEqual(await queue.read('thread'),[]);assert.equal(queue.errors.size,1);assert.equal(await fs.readFile(file,'utf8'),'not json');
});

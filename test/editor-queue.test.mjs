import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import {createHash} from 'node:crypto';
import {EditorQueue,defaultEditorQueues} from '../src/editor-queue.mjs';
import {NativeQueueFallback} from '../src/native-queue-fallback.mjs';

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

test('native queues in named VS Code profiles are discovered alongside the default profile',async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'bridge-queue-profiles-'));
  t.after(async()=>{const absolute=await fs.realpath(root);if(path.dirname(absolute)!==await fs.realpath(os.tmpdir())||!path.basename(absolute).startsWith('bridge-queue-profiles-'))throw Error('Unexpected cleanup path');await fs.rm(absolute,{recursive:true,force:true});});
  const profile=path.join(root,'profiles','existing-profile'),queueFile=path.join(profile,'globalStorage','openai.chatgpt','queued-follow-ups.json');
  await fs.mkdir(path.dirname(queueFile),{recursive:true});
  await fs.writeFile(path.join(root,'profiles','not-a-profile'),'ignored');
  await fs.writeFile(queueFile,JSON.stringify({thread:[{id:'profile-message',text:'From another profile'}]}));
  const files=defaultEditorQueues(root);
  assert.deepEqual(files,[path.join(root,'globalStorage','openai.chatgpt','queued-follow-ups.json'),queueFile]);
  const queue=new EditorQueue(files);t.after(()=>queue.close());
  assert.equal((await queue.read('thread'))[0].clientUserMessageId,'profile-message');
});

test('native revisions change only for the affected chat, include hidden metadata, and refuse ambiguous profiles',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'bridge-editor-queue-'));
  t.after(async()=>{const absolute=await fs.realpath(dir);if(path.dirname(absolute)!==await fs.realpath(os.tmpdir())||!path.basename(absolute).startsWith('bridge-editor-queue-'))throw Error('Unexpected cleanup path');await fs.rm(absolute,{recursive:true,force:true});});
  const file=path.join(dir,'queued-follow-ups.json'),other=path.join(dir,'another.json');
  const data={first:[{id:'one',text:'Photo',context:{imageAttachments:[{src:'data:image/png;base64,eA=='}]}}],second:[{id:'two',text:'Other chat'}]};
  await fs.writeFile(file,JSON.stringify(data));
  const queue=new EditorQueue([file]);t.after(()=>queue.close());await queue.ready;
  const changes=[];queue.on('changed',id=>changes.push(id));
  await queue.load(file);assert.deepEqual(changes,[]);
  const before=await queue.scope('first');
  assert.equal(before.revision,createHash('sha256').update(JSON.stringify(data.first)).digest('hex'));
  data.first[0].pausedReason='Could not be sent';await fs.writeFile(file,JSON.stringify(data));await queue.load(file);
  assert.deepEqual(changes,['first']);assert.notEqual((await queue.scope('first')).revision,before.revision);
  await fs.writeFile(other,JSON.stringify({first:data.first}));await queue.add(other);assert.equal(await queue.scope('first'),null);
  await fs.writeFile(file,'invalid');await assert.rejects(queue.load(file));assert.equal(await queue.scope('second'),null);
});

test('a queue whose profile directory is created after startup is discovered from filesystem events',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'bridge-editor-queue-'));
  t.after(async()=>{const absolute=await fs.realpath(dir);if(path.dirname(absolute)!==await fs.realpath(os.tmpdir())||!path.basename(absolute).startsWith('bridge-editor-queue-'))throw Error('Unexpected cleanup path');await fs.rm(absolute,{recursive:true,force:true});});
  const file=path.join(dir,'new-profile','globalStorage','openai.chatgpt','queued-follow-ups.json');
  const queue=new EditorQueue([file]);t.after(()=>queue.close());await queue.ready;
  const changed=once(queue,'changed',{signal:AbortSignal.timeout(5000)});
  await fs.mkdir(path.dirname(file),{recursive:true});await fs.writeFile(file,JSON.stringify({thread:[{id:'new',text:'Created later'}]}));
  assert.deepEqual(await changed,['thread']);assert.equal((await queue.read('thread'))[0].input[0].text,'Created later');
  assert.equal(queue.watchers.get(file).directory,path.dirname(file));
});

test('Stop-paused native messages remain readable and never become fallback sends after recovery',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'bridge-editor-queue-')),file=path.join(dir,'queued-follow-ups.json');
  t.after(async()=>{const real=await fs.realpath(dir);if(path.dirname(real)!==await fs.realpath(os.tmpdir())||!path.basename(real).startsWith('bridge-editor-queue-'))throw Error('Unexpected cleanup path');await fs.rm(real,{recursive:true,force:true});});
  const original=JSON.stringify({paused:[{id:'paused',text:'Keep waiting',pausedReason:'Interrupted before the steer was accepted.'}],failed:[{id:'failed',text:'Retry real failure',pausedReason:'This queued message could not be sent.'}],unknown:[{id:'unknown',text:'Unknown format',pausedReason:{type:'future'}}]});await fs.writeFile(file,original);
  const entries=new Map(),calls=[],service={nativeFallbackIds:new Set(),nativeFallbackThreads:new Set(),async fallbackNative(id){calls.push(id);return {status:'already_delivered'};}};
  const journal={entries,async run(id,operation,input,action){const result=await action();entries.set(id,{state:'complete',fingerprint:createHash('sha256').update(JSON.stringify([operation,input])).digest('hex'),result});return result;}};
  for(let restart=0;restart<2;restart++){
    const queue=new EditorQueue([file]);try{
      assert.equal((await queue.read('paused')).length,1);assert.deepEqual(await queue.failed('paused'),[]);assert.deepEqual(await queue.failedThreads(),['failed']);
      const fallback=new NativeQueueFallback({editorQueue:queue,journal,service:()=>service,onError:(_id,error)=>{throw error;}});await fallback.recover();await fallback.changed('paused');
    }finally{queue.close();}
  }
  assert.deepEqual(calls,['failed']);assert.equal(entries.size,1);assert.equal(await fs.readFile(file,'utf8'),original);
});

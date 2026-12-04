import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {ScheduledEditor,scheduledEditorEnv} from '../src/scheduled-editor.mjs';

test('scheduled launches coalesce, reuse the tracked window across service restart, and preserve owner sessions',async t=>{
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'bridge-scheduled-editor-'));
  t.after(()=>{const root=fs.realpathSync(folder);if(path.dirname(root)!==fs.realpathSync(os.tmpdir())||!path.basename(root).startsWith('bridge-scheduled-editor-'))throw Error('Unexpected fixture');fs.rmSync(root,{recursive:true,force:true});});
  let owned=false,running=false,now=100000;const calls=[];
  const options={file:path.join(folder,'starts.json'),hasOwner:()=>owned,workspace:async()=>folder,find:()=>({executable:'fixture-Code',cli:'fixture-cli'}),running:async()=>running,now:()=>now,launch:async(command,args)=>{calls.push({command,args});running=true;}};
  const starter=new ScheduledEditor(options);
  await Promise.all([starter.prepare({threadId:'fixture'}),starter.prepare({threadId:'fixture'})]);
  assert.equal(calls.length,2);assert.ok(calls[0].args.includes('--new-window'));
  assert.equal(calls[1].args.at(-1),'vscode://openai.chatgpt/local/fixture');
  await new ScheduledEditor(options).prepare({threadId:'fixture'});assert.equal(calls.length,2);
  now+=60001;await new ScheduledEditor(options).prepare({threadId:'fixture'});assert.equal(calls.length,3);assert.equal(calls[2].args.includes('--new-window'),false);
  owned=true;await starter.prepare({threadId:'other'});assert.equal(calls.length,3);
  await assert.rejects(starter.prepare({threadId:'../invalid'}));
});

test('VS Code launcher clears inherited editor/debug state without changing the caller environment',()=>{
  const original={PATH:'fixture',VSCODE_IPC_HOOK:'wrong-editor',NODE_OPTIONS:'--inspect',ELECTRON_RUN_AS_NODE:'wrong'};
  const env=scheduledEditorEnv(original);assert.equal(env.PATH,'fixture');assert.equal(env.VSCODE_IPC_HOOK,undefined);assert.equal(env.NODE_OPTIONS,undefined);assert.equal(env.ELECTRON_RUN_AS_NODE,'1');assert.equal(original.VSCODE_IPC_HOOK,'wrong-editor');
});

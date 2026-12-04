import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import {DatabaseSync} from 'node:sqlite';
import {EditorDrafts,extractDrafts} from '../src/editor-drafts.mjs';

const state=prompt=>({'persisted-atom-state':{'composer-prompt-drafts-v2':{'local:thread':{prompt}}}});
test('native text drafts preserve paragraphs, use dynamic schema versions and flag rich context',()=>{
  const prompt={document:{type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'First'}]},{type:'paragraph',content:[{type:'text',text:'Second'}]}]}};
  assert.equal(extractDrafts(state(prompt)).get('thread').text,'First\nSecond');
  assert.equal(extractDrafts(state(prompt)).get('thread').hasRichContext,false);
  prompt.document.content.push({type:'fileReference',attrs:{path:'private'}});
  assert.equal(extractDrafts(state(prompt)).get('thread').hasRichContext,true);
  const newer=state('old');newer['persisted-atom-state']['composer-prompt-drafts-v12']={'local:thread':{prompt:'new'}};
  assert.equal(extractDrafts(newer).get('thread').text,'new');
  newer['persisted-atom-state']['composer-prompt-drafts-v12']={};assert.equal(extractDrafts(newer).size,0);
  assert.equal(extractDrafts(state({unknown:true})).size,0);
});

test('read-only database mirror observes commits, draft deletion and never changes native state',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'bridge-drafts-')),file=path.join(directory,'state.vscdb');
  const db=new DatabaseSync(file);db.exec('PRAGMA journal_mode=WAL; CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value TEXT)');
  const write=value=>db.prepare('INSERT OR REPLACE INTO ItemTable VALUES (?,?)').run('openai.chatgpt',JSON.stringify(value));
  write(state('Unsent native text'));const mirror=new EditorDrafts({userRoot:null,files:[file]});
  t.after(()=>{mirror.close();db.close();const real=fs.realpathSync(directory);if(path.dirname(real)!==fs.realpathSync(os.tmpdir())||!path.basename(real).startsWith('bridge-drafts-'))throw Error('Unexpected cleanup path');fs.rmSync(real,{recursive:true});});
  assert.equal(mirror.read('thread').text,'Unsent native text');
  async function commit(value){let timer;const changed=once(mirror,'changed');try{write(value);await Promise.race([changed,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Draft change event did not arrive')),5000);})]);}finally{clearTimeout(timer);}}
  await commit(state('Updated native draft'));
  assert.equal(mirror.read('thread').text,'Updated native draft');
  assert.equal(JSON.parse(db.prepare('SELECT value FROM ItemTable WHERE key=?').get('openai.chatgpt').value)['persisted-atom-state']['composer-prompt-drafts-v2']['local:thread'].prompt,'Updated native draft');
  await commit(state(''));assert.equal(mirror.read('thread'),null);
});

test('plain supported wrappers decode the nested draft without treating the wrapper as rich context',()=>{
 const wrapper={draft:{prompt:'Wrapped plain text',pullRequestChecks:[]},viewState:{imageAttachments:[],fileAttachments:[],attachmentOrder:[]}};const value={'persisted-atom-state':{'composer-prompt-drafts-v2':{'local:thread':wrapper}}};
 const before=structuredClone(value),draft=extractDrafts(value).get('thread');assert.equal(draft.text,'Wrapped plain text');assert.equal(draft.hasRichContext,false);assert.equal(draft.hasAttachments,false);assert.deepEqual(value,before);
});

test('known wrapper attachments remain intact and disable text-only import, including attachment-only drafts',()=>{
 const wrapper={draft:{prompt:'Caption',pullRequestChecks:[],imageAttachments:[{id:'synthetic_nested',path:'synthetic-photo.png'}]},viewState:{fileAttachments:[{path:'synthetic-file.txt'}],attachmentOrder:['synthetic_nested']}};
 const value={'persisted-atom-state':{'composer-prompt-drafts-v2':{'local:thread':wrapper}}},before=structuredClone(value),draft=extractDrafts(value).get('thread');
 assert.equal(draft.text,'Caption');assert.equal(draft.hasRichContext,true);assert.equal(draft.hasAttachments,true);assert.deepEqual(value,before);
 wrapper.draft.prompt='';assert.equal(extractDrafts(value).get('thread').hasAttachments,true);
});

test('unknown or ambiguous wrapper semantics are rejected instead of flattened',()=>{
 for(const wrapper of [{draft:{prompt:'Text'},prompt:'Conflicting outer text'},{draft:{prompt:'Text'},futureFlag:false},{draft:{prompt:'Text',futureMode:'unknown'}},{draft:{prompt:'Text'},viewState:{futureContext:[]}},{draft:'Unknown wrapper shape'},{draft:{prompt:'Text'},viewState:null},{draft:{prompt:'Text',pullRequestChecks:null}}]){
   const value={'persisted-atom-state':{'composer-prompt-drafts-v2':{'local:thread':wrapper}}},before=structuredClone(value);assert.equal(extractDrafts(value).size,0);assert.deepEqual(value,before);
 }
});

import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium,webkit} from 'playwright';

const bundle=await build({stdin:{contents:`
import {Schema} from 'prosemirror-model';
import {EditorState} from 'prosemirror-state';
import {EditorView} from 'prosemirror-view';
import {installLiveDraftRenderer} from './editor-owner/live-draft-renderer.cjs';
window.fixture={Schema,EditorState,EditorView,installLiveDraftRenderer};`,resolveDir:process.cwd()},bundle:true,write:false,platform:'browser',format:'iife'});
const browser=process.argv.includes('--webkit')?await webkit.launch():await chromium.launch({channel:'chrome',headless:true});
try{
  const page=await browser.newPage();
  await page.setContent('<!doctype html><html><body><div id="editor"></div></body></html>');
  await page.addScriptTag({content:bundle.outputFiles[0].text});
  const result=await page.evaluate(async()=>{
    const {Schema,EditorState,EditorView,installLiveDraftRenderer}=window.fixture;
    const schema=new Schema({nodes:{doc:{content:'paragraph+'},paragraph:{content:'text*',attrs:{paragraphGap:{default:false}},toDOM:()=>['p',0],parseDOM:[{tag:'p'}]},text:{}},marks:{strong:{toDOM:()=>['strong',0]}}});
    const root=document.querySelector('#editor'),thread='11111111-2222-4333-8444-555555555555';
    root.setAttribute('data-thread-id',thread);
    const view=new EditorView({mount:root},{state:EditorState.create({schema})});
    root.__reactFiber$fixture={memoizedProps:{view}};
    const replies=[];let acquires=0;
    window.acquireVsCodeApi=()=>{if(++acquires>1)throw Error('Native API acquired twice');return{postMessage:value=>replies.push(value)};};
    const actor=installLiveDraftRenderer(window,{epoch:'66666666-7777-4888-8999-aaaaaaaaaaaa',token:'synthetic-secret',contextReader:({threadId})=>({threadId,hasContext:false,pending:false,canWrite:true,revision:'synthetic-context-1'})});
    window.acquireVsCodeApi();
    const before=actor.snapshot(),text='First line\n\nLast line';
    const written=actor.compareAndSet({threadId:thread,expectedRevision:before.revision,text});
    const stale=actor.compareAndSet({threadId:thread,expectedRevision:before.revision,text:'MUST_NOT_REPLACE'});
    const paragraph=view.dom.querySelector('p');paragraph.textContent='Buffered native edit';
    const buffered=actor.compareAndSet({threadId:thread,expectedRevision:written.snapshot.revision,text:'MUST_NOT_REPLACE_BUFFER'});
    const keptBuffered=actor.snapshot();
    root.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));let ime;
    try{actor.snapshot();}catch(error){ime=error.message;}
    root.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));
    const clean=actor.compareAndSet({threadId:thread,expectedRevision:actor.snapshot().revision,text:''});
    const epochRevision=clean.snapshot.revision;
    const frame={type:'codex-phone-control-draft',token:'synthetic-secret',epoch:'66666666-7777-4888-8999-aaaaaaaaaaaa',id:10,operation:'compareAndSet',request:{threadId:thread,expectedRevision:epochRevision,text:'One acknowledged write'}};
    window.dispatchEvent(new MessageEvent('message',{data:frame}));
    window.dispatchEvent(new MessageEvent('message',{data:{...frame,request:{...frame.request,text:'Replay must not replace'}}}));
    const replayKept=actor.snapshot().text;
    const replyCount=replies.length;
    window.dispatchEvent(new MessageEvent('message',{data:{...frame,token:'wrong-token',id:11}}));
    const forgedFrameIgnored=replies.length===replyCount;
    const prior=actor.snapshot();root.setAttribute('data-thread-id','bbbbbbbb-cccc-4ddd-8eee-ffffffffffff');
    const changedChat=actor.compareAndSet({threadId:thread,expectedRevision:prior.revision,text:'WRONG_CHAT'});
    root.setAttribute('data-thread-id',thread);
    view.updateState(EditorState.create({schema,doc:schema.node('doc',null,[schema.node('paragraph',null,[schema.text('Rich text',[schema.mark('strong')])])])}));
    let rich;
    try{actor.compareAndSet({threadId:thread,expectedRevision:actor.snapshot().revision,text:'Do not flatten'});}catch(error){rich=error.message;}
    const richKept=view.state.doc.firstChild.firstChild.marks[0].type.name;
    const other=document.createElement('div');document.body.append(other);const second=new EditorView({mount:other},{state:EditorState.create({schema})});let ambiguous;
    try{actor.snapshot();}catch(error){ambiguous=error.message;}
    second.destroy();actor.dispose();view.destroy();
    return{written,stale,buffered,keptBuffered,ime,clean,replayKept,forgedFrameIgnored,acquires,changedChat,rich,richKept,ambiguous};
  });
  assert.equal(result.written.applied,true);assert.equal(result.written.snapshot.text,'First line\n\nLast line');
  assert.equal(result.stale.conflict,true);assert.equal(result.stale.snapshot.text,'First line\n\nLast line');
  assert.equal(result.buffered.conflict,true);assert.equal(result.keptBuffered.text,'Buffered native edit\n\nLast line');
  assert.equal(result.ime,'composer_composition_active');assert.equal(result.clean.snapshot.text,'');
  assert.equal(result.replayKept,'One acknowledged write');assert.equal(result.forgedFrameIgnored,true);assert.equal(result.acquires,1);
  assert.equal(result.changedChat.conflict,true);assert.equal(result.rich,'composer_context_unsupported');assert.equal(result.richKept,'strong');
  assert.equal(result.ambiguous,'composer_missing_or_ambiguous');
  console.log('PASS Real ProseMirror transactions: multiline write/clear, buffered DOM-edit conflict, IME guard, exact chat/revision, replay/token checks, rich-context retention and ambiguous-composer refusal.');
}finally{await browser.close();}

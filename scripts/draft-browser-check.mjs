import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {chromium} from 'playwright';
import {EditorDrafts} from '../src/editor-drafts.mjs';
import {SecureChannel} from '../public/channel-crypto.js';
import {assets,assetContents,buildId} from '../src/assets.mjs';

// Account-free integration: real native storage format -> watch -> encrypted
// channel -> real application UI. No production database is opened for writing.
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'bridge-draft-browser-')),file=path.join(directory,'state.vscdb');
const db=new DatabaseSync(file);db.exec('PRAGMA journal_mode=WAL;CREATE TABLE ItemTable (key TEXT PRIMARY KEY,value TEXT)');
const write=text=>db.prepare('INSERT OR REPLACE INTO ItemTable VALUES (?,?)').run('openai.chatgpt',JSON.stringify({'persisted-atom-state':{'composer-prompt-drafts-v2':{'local:fixture':{prompt:text}}}}));
write('Native draft one');const mirror=new EditorDrafts({userRoot:null,files:[file]});
const browser=await chromium.launch({channel:'chrome',headless:true}),origin='http://127.0.0.1:38919';
try{
  const context=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:3,isMobile:true,hasTouch:true,serviceWorkers:'block'});
  const page=await context.newPage(),errors=[],requests=[];let send,sockets=0,revision=0;
  page.on('pageerror',error=>errors.push(error.message));
  const thread={id:'fixture',name:'Draft integration fixture',cwd:'fixture'},detail=()=>({thread,controlled:true,activeTurn:null,goal:null,items:[],approvals:[],turns:[],queue:{data:[],nextCursor:null},nativeDraft:mirror.read('fixture')});
  const push=()=>send?.({event:{method:'bridge/threadSnapshot',streamId:'fixture',revision:++revision,params:{threadId:'fixture',detail:detail()}}});
  mirror.on('changed',push);
  await page.route(origin+'/**',async route=>{
    const url=new URL(route.request().url()),p=url.pathname;
    if(p.startsWith('/api/'))requests.push(p);
    if(p==='/api/status')return route.fulfill({json:{backendReady:true,hostname:'fixture',workspaces:['fixture'],serverNow:new Date(),buildId}});
    if(p==='/api/threads/fixture')return route.fulfill({json:detail()});
    if(p==='/api/threads')return route.fulfill({json:{data:[thread]}});
    if(p==='/api/schedules')return route.fulfill({json:{data:[]}});
    const asset=assets[p];assert.ok(asset,'Unexpected route '+p);
    return route.fulfill({contentType:asset[1],body:assetContents[asset[0]].toString().replaceAll('__BRIDGE_BUILD__',buildId)});
  });
  await page.routeWebSocket('**/api/live',socket=>{
    sockets++;const channel=new SecureChannel('server');
    send=async frame=>socket.send(Buffer.from(await channel.seal(frame)));
    socket.onMessage(async raw=>{
      if(!channel.ready){socket.send(Buffer.from(await channel.handshake(raw)));return;}
      const frame=await channel.open(raw);
      if(frame.subscribe){push();return send({id:frame.id,result:{threadId:frame.subscribe}});}
      if(frame.path.startsWith('/api/threads/fixture'))return send({id:frame.id,result:detail()});
      return send({id:frame.id,result:{data:frame.path.startsWith('/api/threads?')?[thread]:[]}});
    });
  });
  await page.goto(origin+'/?chat=fixture');await page.locator('#native-draft').waitFor({state:'visible'});
  await page.locator('#native-draft').evaluate(node=>node.open=true);
  assert.equal(await page.locator('#native-draft-text').textContent(),'Native draft one');
  await page.getByRole('button',{name:'Use text on phone'}).click();assert.equal(await page.locator('#message').inputValue(),'Native draft one');
  await page.locator('#message').fill('Keep my phone edit');const reads=requests.length;
  write('Native draft two');await page.waitForFunction(()=>document.getElementById('native-draft-text').textContent==='Native draft two');
  assert.equal(await page.locator('#message').inputValue(),'Keep my phone edit');
  await page.getByRole('button',{name:'Use text on phone'}).click();assert.equal(await page.locator('#message').inputValue(),'Keep my phone edit');
  write('');await page.locator('#native-draft').waitFor({state:'hidden'});
  assert.equal(requests.length,reads);assert.equal(sockets,1);assert.deepEqual(errors,[]);
  assert.equal(await page.locator('#owner-note').count(),0);assert.equal(await page.locator('#composer-usage').count(),0);
  console.log('PASS Native-format draft commits and deletion update the open phone view through one encrypted socket, with zero HTTP checks and no lost phone edits. Obsolete banner and duplicate Usage are absent.');
}finally{
  mirror.close();await browser.close();db.close();
  const resolved=fs.realpathSync(directory);if(path.dirname(resolved)!==fs.realpathSync(os.tmpdir())||!path.basename(resolved).startsWith('bridge-draft-browser-'))throw Error('Unexpected cleanup target');
  fs.rmSync(resolved,{recursive:true});
}

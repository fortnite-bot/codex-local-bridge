import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {chromium,webkit} from 'playwright';
import {EditorDrafts} from '../src/editor-drafts.mjs';
import {SecureChannel} from '../public/channel-crypto.js';
import {assets,assetContents,buildId} from '../src/assets.mjs';
import {ScheduleStore,verifyScheduleAudit} from '../src/schedule-integrity.mjs';

// Account-free integration: real native storage format -> watch -> encrypted
// channel -> real application UI. No production database is opened for writing.
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'bridge-draft-browser-')),file=path.join(directory,'state.vscdb');
const auditStore=new ScheduleStore(path.join(directory,'schedules.json'),path.join(directory,'signing.pem'));auditStore.read();auditStore.write({jobs:[{id:'fixture',text:'Synthetic private prompt'}]});
const db=new DatabaseSync(file);db.exec('PRAGMA journal_mode=WAL;CREATE TABLE ItemTable (key TEXT PRIMARY KEY,value TEXT)');
const write=text=>db.prepare('INSERT OR REPLACE INTO ItemTable VALUES (?,?)').run('openai.chatgpt',JSON.stringify({'persisted-atom-state':{'composer-prompt-drafts-v2':{'local:fixture':{prompt:text}}}}));
write('Native draft one');const mirror=new EditorDrafts({userRoot:null,files:[file]});
const browser=process.argv.includes('--webkit')?await webkit.launch():await chromium.launch({channel:'chrome',headless:true}),origin='http://127.0.0.1:38919';
try{
  const context=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:3,isMobile:true,hasTouch:true,serviceWorkers:'block'});
  const page=await context.newPage(),errors=[],requests=[],scheduled=[];let send,sockets=0,revision=0,activeTurn=null,plan=false;const actions=[];
  let reset=Math.floor(Date.now()/1000)+3600,usageAvailable=true;
  page.on('pageerror',error=>errors.push(error.message));
  const thread={id:'fixture',name:'Draft integration fixture',cwd:'fixture'},detail=()=>({thread,controlled:true,activeTurn,goal:null,settings:{collaborationMode:{mode:plan?'plan':'default'}},items:plan?[{turnId:'planned_turn',item:{type:'plan',id:'ready_plan',text:'Synthetic implementation plan'}}]:[],approvals:[],turns:[{id:'planned_turn',status:'completed'}],queue:{data:[],nextCursor:null},nativeDraft:mirror.read('fixture')});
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
      if(frame.subscribe!==undefined){if(frame.subscribe)push();return send({id:frame.id,result:{threadId:frame.subscribe}});}
      if(frame.path==='/api/schedules/audit')return send({id:frame.id,result:auditStore.export()});
      if(frame.path==='/api/usage')return send({id:frame.id,result:{windows:usageAvailable?[{remainingPercent:0,resetsAt:reset}]:[]}});
      if(frame.path==='/api/schedules'&&frame.body){scheduled.push(frame.body);return send({id:frame.id,result:{status:'scheduled'}});}
      if(frame.path==='/api/threads/fixture/settings'){actions.push(frame);plan=frame.body.planMode;return send({id:frame.id,result:{planMode:plan}});}
      if(frame.path==='/api/threads/fixture/implement-plan'){actions.push(frame);plan=false;activeTurn={id:'implementation',status:'inProgress'};return send({id:frame.id,result:{turnId:'implementation'}});}
      if(frame.path.startsWith('/api/threads/fixture'))return send({id:frame.id,result:detail()});
      return send({id:frame.id,result:{data:frame.path.startsWith('/api/threads?')?[thread]:[]}});
    });
  });
  await page.goto(origin+'/?chat=fixture');await page.locator('#composer-more').waitFor({state:'visible'});
  assert.equal(await page.locator('#plan-mode').isVisible(),false);
  await page.locator('#composer-more').click();await page.locator('#enable-plan').click();
  await page.locator('#plan-mode').waitFor({state:'visible'});
  assert.match(await page.locator('#message').getAttribute('placeholder'),/generate a plan/);
  await page.getByRole('button',{name:'Yes, implement this plan',exact:true}).click();
  await page.locator('.plan-ready').waitFor({state:'hidden'});
  assert.equal(actions.length,2);assert.equal(actions[1].body.planId,'ready_plan');assert.equal(actions[1].body.turnId,'planned_turn');
  assert.equal(await page.locator('#plan-mode').isVisible(),false);
  for(const size of [{width:390,height:844},{width:390,height:404},{width:844,height:390}]){await page.setViewportSize(size);const box=await page.locator('#composer').boundingBox();assert.ok(box.x>=0&&box.x+box.width<=size.width+1);}
  assert.deepEqual(errors,[]);assert.equal(sockets,1);
  console.log('PASS Plan menu/chip, completed-plan Implement transition and iPhone 13 Pro layouts over one encrypted WebSocket.');
}finally{mirror.close();await browser.close();db.close();const resolved=fs.realpathSync(directory);if(path.dirname(resolved)!==fs.realpathSync(os.tmpdir())||!path.basename(resolved).startsWith('bridge-draft-browser-'))throw Error('Unexpected cleanup target');fs.rmSync(resolved,{recursive:true});}

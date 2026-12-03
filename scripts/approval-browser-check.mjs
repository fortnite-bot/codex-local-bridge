import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {chromium,webkit} from 'playwright';
import {BridgeService} from '../src/service.mjs';
import {SecureChannel} from '../public/channel-crypto.js';
import {assets,assetContents,buildId} from '../src/assets.mjs';

// Account-free native protocol -> service -> encrypted socket -> real phone UI.
// Responses end in a fixture RPC object; no host permission is granted.
const rpc=new EventEmitter();rpc.epoch=1;rpc.sent=[];
let ownerAvailable=true;rpc.canRespond=()=>ownerAvailable;
rpc.respond=async(id,result)=>{
  rpc.sent.push({id,result});
  queueMicrotask(()=>rpc.emit('notification',{method:'serverRequest/resolved',params:{threadId:'fixture',requestId:id}}));
};
const service=new BridgeService(rpc,{workspaces:[]});
const thread={id:'fixture',name:'Permission fixture',cwd:'fixture'};
const detail=()=>({thread,controlled:ownerAvailable,activeTurn:{id:'fixture-turn'},goal:null,items:[],turns:[],queue:{data:[]},approvals:service.approvalViews('fixture')});
let send,revision=0;
const push=()=>send?.({event:{method:'bridge/threadSnapshot',streamId:'fixture',revision:++revision,params:{threadId:'fixture',detail:detail()}}});
service.on('event',push);
const ask=(id,method,params)=>rpc.emit('request',{id,method,params:{threadId:'fixture',turnId:'fixture-turn',itemId:id,...params}});
const permissions={network:{enabled:true},fileSystem:{read:['/fixture/<svg onload="window.permissionXss=true">'],write:['/fixture/output'],entries:[{path:{type:'glob_pattern',pattern:'/fixture/*.txt'},access:'write'}]}};
ask('permission','item/permissions/requestApproval',{reason:'Native permission fixture',permissions});
const browser=process.argv.includes('--webkit')?await webkit.launch():await chromium.launch({channel:'chrome',headless:true}),origin='http://127.0.0.1:38919';
try{
  const context=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:3,isMobile:true,hasTouch:true,serviceWorkers:'block'});
  const page=await context.newPage(),errors=[],requests=[];let sockets=0;
  page.on('pageerror',error=>errors.push(error.message));
  await page.route(origin+'/**',async route=>{
    const p=new URL(route.request().url()).pathname;if(p.startsWith('/api/'))requests.push(p);
    if(p==='/api/status')return route.fulfill({json:{backendReady:true,hostname:'fixture',workspaces:['fixture'],serverNow:new Date(),buildId}});
    if(p==='/api/threads/fixture')return route.fulfill({json:detail()});
    if(p==='/api/threads')return route.fulfill({json:{data:[thread]}});
    if(p==='/api/schedules')return route.fulfill({json:{data:[]}});
    const asset=assets[p];assert.ok(asset,'Unexpected route '+p);
    return route.fulfill({contentType:asset[1],body:assetContents[asset[0]].toString().replaceAll('__BRIDGE_BUILD__',buildId)});
  });
  await page.routeWebSocket('**/api/live',socket=>{
    sockets++;const channel=new SecureChannel('server');send=async frame=>socket.send(Buffer.from(await channel.seal(frame)));
    socket.onMessage(async raw=>{
      if(!channel.ready){socket.send(Buffer.from(await channel.handshake(raw)));return;}
      const frame=await channel.open(raw);
      try{
        if(frame.subscribe){push();return send({id:frame.id,result:{threadId:'fixture'}});}
        let result;
        if(frame.path.startsWith('/api/approvals/'))result=await service.answer(frame.path.split('/').at(-1),frame.body);
        else if(frame.path.startsWith('/api/threads/fixture'))result=detail();
        else result={data:frame.path.startsWith('/api/threads?')?[thread]:[]};
        await send({id:frame.id,result});
      }catch(error){await send({id:frame.id,error:{message:error.message,code:error.code}});}
    });
  });
  await page.goto(origin+'/?chat=fixture');
  const card=page.locator('form.approval').filter({hasText:'Native permission fixture'});await card.waitFor();
  assert.match(await card.textContent(),/Internet access: requested/);assert.match(await card.textContent(),/Write: \/fixture\/output/);
  assert.equal(await card.locator('svg,img').count(),0);assert.equal(await page.evaluate(()=>window.permissionXss),undefined);
  const reads=requests.length;
  await card.getByRole('button',{name:'Allow for this turn'}).click();await card.waitFor({state:'detached'});
  assert.deepEqual(rpc.sent[0],{id:'permission',result:{permissions,scope:'turn'}});
  ask('future','item/permissions/requestApproval',{reason:'Future permission fixture',permissions:{futureAccess:{all:true}}});
  const future=page.locator('form.approval').filter({hasText:'Future permission fixture'});await future.waitFor();
  assert.equal(await future.getByRole('button',{name:'Allow for this turn'}).isDisabled(),true);
  await future.getByRole('button',{name:'Decline',exact:true}).click();await future.waitFor({state:'detached'});
  assert.deepEqual(rpc.sent[1],{id:'future',result:{permissions:{},scope:'turn'}});
  ask('command','item/commandExecution/requestApproval',{reason:'Command permission fixture',command:'echo exact-command',cwd:'/fixture'});
  const command=page.locator('form.approval').filter({hasText:'Command permission fixture'});await command.waitFor();
  assert.match(await command.textContent(),/echo exact-command/);
  await command.getByRole('button',{name:'Decline',exact:true}).click();await command.waitFor({state:'detached'});
  assert.deepEqual(rpc.sent[2],{id:'command',result:{decision:'decline'}});
  ask('session-command','item/commandExecution/requestApproval',{reason:'Native session choice fixture',command:'echo session-choice',availableDecisions:['acceptForSession','cancel']});
  const session=page.locator('form.approval').filter({hasText:'Native session choice fixture'});await session.waitFor();
  assert.equal(await session.getByRole('button',{name:'Allow once',exact:true}).count(),0);
  await session.getByRole('button',{name:'Allow for this session',exact:true}).click();await session.waitFor({state:'detached'});
  assert.deepEqual(rpc.sent[3],{id:'session-command',result:{decision:'acceptForSession'}});
  const questionParams={questions:[{id:'answer',question:'Reconnect draft fixture'}]};
  ask('draft-question','item/tool/requestUserInput',questionParams);
  const question=page.locator('form.approval').filter({hasText:'Reconnect draft fixture'});await question.waitFor();
  await question.locator('textarea').fill('Keep this phone answer');await question.evaluate(node=>window.fixtureQuestionCard=node);
  ownerAvailable=false;push();await page.waitForFunction(()=>document.querySelector('form.approval fieldset').disabled);
  assert.equal(await question.locator('textarea').inputValue(),'Keep this phone answer');assert.match(await question.textContent(),/Waiting for Codex to reconnect/);
  ownerAvailable=true;ask('draft-question','item/tool/requestUserInput',questionParams);push();
  await page.waitForFunction(()=>!document.querySelector('form.approval fieldset').disabled);
  assert.equal(await question.evaluate(node=>node===window.fixtureQuestionCard),true);assert.equal(await question.locator('textarea').inputValue(),'Keep this phone answer');
  await question.getByRole('button',{name:'Send answers'}).click();await question.waitFor({state:'detached'});
  assert.deepEqual(JSON.parse(JSON.stringify(rpc.sent[4])),{id:'draft-question',result:{answers:{answer:{answers:['Keep this phone answer']}}}});
  assert.equal(requests.length,reads);assert.equal(sockets,1);assert.deepEqual(errors,[]);
  console.log('PASS Permission grants preserve exact native access with turn scope; unknown formats can be declined; command reason and command remain visible.');
  console.log('PASS iPhone 13 Pro UI replies through one encrypted socket, zero HTTP checks, no script injection, and exact backend request IDs.');
  console.log('PASS A native owner disconnect preserves the question card and typed phone answer, disables sending while offline, and re-enables it after replay.');
}finally{await browser.close();}

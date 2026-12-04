import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {pairingDevices} from '../src/setup-operations.mjs';
import {SetupFlow} from '../src/setup-flow.mjs';
import {FixtureSetupOperations} from '../src/setup-fixture.mjs';
import {tailscaleReadiness,ownedRouteStillMatches} from '../src/tailscale-readiness.mjs';
import {healthReport,healthDisplay,backendHealth} from '../src/health-report.mjs';
import {discoverEditors,validateWorkspace} from '../src/setup-discovery.mjs';
import {restoreOwnedSetting} from '../src/editor-settings.mjs';
async function fixture(t){const root=await fs.mkdtemp(path.join(os.tmpdir(),'bridge-setup-source-'));t.after(async()=>{const real=await fs.realpath(root),parent=await fs.realpath(os.tmpdir());if(path.dirname(real)!==parent||!path.basename(real).startsWith('bridge-setup-source-'))throw Error('Unexpected fixture root');await fs.rm(real,{recursive:true,force:true});});return root;}

test('seven-step setup keeps cancellation and browser-key approval explicit, preserves selected settings and emits safe diagnostics',async t=>{
 const workspace=await fixture(t),operations=new FixtureSetupOperations({workspace}),flow=new SetupFlow(operations,{fixture:true});
 let model=await flow.handle('initialize');assert.equal(model.fixture,true);assert.ok(model.timeZones.length>100);
 for(let i=0;i<3;i++)model=await flow.handle('next');assert.equal(model.step,3);
 await flow.handle('select',{timeZone:'America/New_York',keepAwake:'ac',startup:false});
 await flow.handle('back');model=await flow.handle('next');assert.equal(model.values.workspace,workspace);assert.equal(model.values.timeZone,'America/New_York');
 model=await flow.handle('next');assert.equal(model.step,4);assert.equal(model.tailscale.code,'signed_out');
 model=await flow.handle('recheck');assert.equal(model.tailscale.code,'offline');
 model=await flow.handle('next');assert.equal(model.step,5);assert.match(model.pair.qr,/^data:image\/png;base64,/);
 model=await flow.handle('next');assert.equal(model.step,5);assert.match(model.error,/Compare and approve/);
 model=await flow.handle('recheck');const device=model.pair.devices[0];
 model=await flow.handle('approve-browser',{deviceId:device.id,keyId:'different-key'});assert.equal(model.pair.confirmed,false);
 model=await flow.handle('approve-browser',{deviceId:device.id,keyId:device.keyId});assert.equal(model.pair.confirmed,true);
 model=await flow.handle('next');assert.equal(model.step,6);assert.equal(model.health.components.native.state,'partial');
 const diagnostic=await flow.handle('copy-report');assert.equal(diagnostic.diagnostic.components.web.state,'ready');assert.equal(JSON.stringify(diagnostic).includes('synthetic-fixture-only'),false);assert.equal(JSON.stringify(diagnostic).includes(workspace),false);
 model=await flow.handle('cancel');assert.equal(model.cancelled,true);assert.equal(model.values.timeZone,'America/New_York');
});

test('unknown or invalid background settings never reach setup operations',async t=>{
 const workspace=await fixture(t),flow=new SetupFlow(new FixtureSetupOperations({workspace}));await flow.handle('initialize');const before=structuredClone(flow.values);
 for(const input of [{keepAwake:'sometimes'},{startup:'false'},{timeZone:'Private/Invalid'},{httpsPort:80},{httpsPort:0},{codexPath:'private-marker'}]){const result=await flow.handle('select',input);assert.ok(result.error);assert.deepEqual(flow.values,before);}
 await flow.handle('select',{httpsPort:443,keepAwake:'always'});assert.equal(flow.values.httpsPort,443);assert.equal(flow.values.keepAwake,'always');
});

test('Tailscale states distinguish missing, sign-in, offline, route conflict, public Funnel and ready without replacing unrelated routes',()=>{
 const status={BackendState:'Running',Self:{Online:true,DNSName:'synthetic.example.ts.net.'}},base={status,serve:{},webPort:4999,httpsPort:8443},host='synthetic.example.ts.net:8443',target='http://127.0.0.1:4999';
 assert.equal(tailscaleReadiness({available:false}).code,'missing');assert.equal(tailscaleReadiness({status:{BackendState:'NeedsLogin'}}).code,'signed_out');assert.equal(tailscaleReadiness({...base,status:{...status,Self:{...status.Self,Online:false}}}).code,'offline');
 assert.equal(tailscaleReadiness(base).code,'needs_route');
 assert.equal(tailscaleReadiness({...base,serve:{Web:{[host]:{Handlers:{'/':{Proxy:'http://127.0.0.1:4000'}}}}}}).code,'route_conflict');
 assert.equal(tailscaleReadiness({...base,serve:{Web:{[host]:{Handlers:{'/other':{Proxy:target}}}}}}).code,'route_conflict');
 assert.equal(tailscaleReadiness({...base,serve:{TCP:{8443:{HTTPS:false}}}}).code,'route_conflict');
 assert.equal(tailscaleReadiness({...base,serve:{AllowFunnel:{[host]:true}}}).code,'public_route');
 const serve={TCP:{8443:{HTTPS:true}},Web:{[host]:{Handlers:{'/':{Proxy:target}}},'other.example.ts.net:8999':{Handlers:{'/':{Proxy:'http://127.0.0.1:9999'}}}}};const before=JSON.stringify(serve);assert.equal(tailscaleReadiness({...base,serve}).code,'ready');assert.equal(JSON.stringify(serve),before);
 const owned={created:true,host,target};assert.equal(ownedRouteStillMatches(owned,serve),true);assert.equal(ownedRouteStillMatches({...owned,created:false},serve),false);assert.equal(ownedRouteStillMatches(owned,{...serve,AllowFunnel:{[host]:true}}),false);
 assert.equal(tailscaleReadiness({...base,origin:'https://foreign.example.test:8443'}).code,'origin_mismatch');assert.equal(tailscaleReadiness({...base,httpsPort:443}).code,'needs_route');
});

test('diagnostic exports accept only known fields, states, version syntax and error codes',()=>{
 const privateValue='private_fixture_account_token';
 const report=healthReport({credential:privateValue,path:privateValue,versions:{installed:'0.5.0-dev.1',running:'1.0.0-private-name',node:'v26.12.1',ownerInstalled:privateValue},web:{state:'ready',code:privateValue,message:privateValue},watchers:{state:'untrusted-marker',code:'watcher_stale'},phone:{state:'disabled',code:'phone_disabled',deviceId:privateValue}});
 assert.equal(JSON.stringify(report).includes(privateValue),false);assert.equal(report.versions.running,null);assert.equal(report.versions.installed,'0.5.0-dev.1');assert.equal(report.versions.node,'26.12.1');assert.equal(report.components.web.code,'not_checked');assert.equal(report.components.watchers.state,'unavailable');
});

test('editor discovery binds the CLI to each official extension and rejects ambiguity, wrong publishers and obsolete installations',async t=>{
 const root=await fixture(t),editor=path.join(root,'Microsoft VS Code'),extensions=path.join(root,'extensions');await fs.mkdir(path.join(editor,'resources/app'),{recursive:true});await fs.writeFile(path.join(editor,'Code.exe'),'synthetic editor');await fs.writeFile(path.join(editor,'resources/app/product.json'),JSON.stringify({applicationName:'code',quality:'stable'}));await fs.writeFile(path.join(editor,'resources/app/package.json'),JSON.stringify({version:'1.0.0'}));await fs.mkdir(extensions);
 async function extension(name,publisher='openai',platforms=['windows-x86_64']){const folder=path.join(extensions,name);await fs.mkdir(path.join(folder,'bin'),{recursive:true});await fs.writeFile(path.join(folder,'package.json'),JSON.stringify({publisher,name:'chatgpt',version:'0.0.1'}));for(const platform of platforms){await fs.mkdir(path.join(folder,'bin',platform));await fs.writeFile(path.join(folder,'bin',platform,'codex.exe'),'synthetic CLI');}return folder;}
 const first=await extension('openai.chatgpt-0.0.1');await extension('openai.chatgpt-foreign','foreign');await extension('openai.chatgpt-ambiguous','openai',['windows-x86_64','windows-x86_64-extra']);await extension('openai.chatgpt-obsolete');await fs.writeFile(path.join(extensions,'.obsolete'),JSON.stringify({'openai.chatgpt-obsolete':true}));
 const reads=[];let result=await discoverEditors({editorRoots:[editor],extensionRoots:[extensions],arch:'x64',versionOf:async file=>{reads.push(file);return 'codex-cli 0.0.1';}});assert.equal(result.state,'detected');assert.equal(result.extensions.length,1);assert.equal(result.extensions[0].path,path.join(first,'bin/windows-x86_64/codex.exe'));assert.deepEqual(reads,[result.extensions[0].path]);assert.ok(result.issues.includes('codex_unverified'));
 await extension('openai.chatgpt-0.0.2');result=await discoverEditors({editorRoots:[editor],extensionRoots:[extensions],arch:'x64',versionOf:async()=> 'codex-cli 0.0.1'});assert.equal(result.state,'choice_required');assert.equal(result.extensions.length,2);
 assert.equal(await validateWorkspace(root),await fs.realpath(root));await assert.rejects(validateWorkspace('relative'),/Browse/);await assert.rejects(validateWorkspace(path.join(root,'Code.exe')));
});

test('uninstall restores only the still-owned editor override while preserving comments, other settings and later choices',()=>{
 for(const source of ['{ // retained\n "chatgpt.cliExecutable":"owned", "custom":true,\n}', '{"custom":true, /* retained */ "chatgpt.cliExecutable":"owned"}', '{"chatgpt.cliExecutable":"owned",}']){const result=restoreOwnedSetting(source,{ownedValues:['owned'],previousPresent:false});assert.equal(result.changed,true);assert.equal(result.source.includes('chatgpt.cliExecutable'),false);if(source.includes('retained'))assert.ok(result.source.includes('retained'));}
 const source='{"chatgpt.cliExecutable":"owned", "custom":{"keep":true}}',restored=restoreOwnedSetting(source,{ownedValues:['owned'],previousPresent:true,previousValue:'previous'});assert.equal(JSON.parse(restored.source)['chatgpt.cliExecutable'],'previous');assert.deepEqual(JSON.parse(restored.source).custom,{keep:true});
 assert.equal(restoreOwnedSetting(source.replace('owned','later-user-choice'),{ownedValues:['owned'],previousPresent:false}).changed,false);
 assert.throws(()=>restoreOwnedSetting('{"chatgpt.cliExecutable":"owned","chatgpt.cliExecutable":"owned"}',{ownedValues:['owned'],previousPresent:false}),/Duplicate/);
 assert.throws(()=>restoreOwnedSetting('{"chatgpt.cliExecutable":()=>"owned"}',{ownedValues:['owned'],previousPresent:false}),/not supported JSON/);
});

test('pairing hides only the protected local key, never a browser fingerprint claim',()=>{
const local={deviceId:'local',keyId:'trusted'};
const rows=[{id:'local',keyId:'trusted',status:'approved'},{id:'phone',keyId:'phone-key',status:'pending',fingerprint:{kind:'local-maintenance-tool'},secret:'hidden'},{id:'local',keyId:'changed',status:'pending'}];
const visible=pairingDevices(rows,local);assert.equal(visible.length,2);assert.equal(visible[0].id,'phone');assert.equal(visible[1].keyId,'changed');assert.equal(JSON.stringify(visible).includes('fingerprint'),false);assert.equal(JSON.stringify(visible).includes('secret'),false);assert.equal(pairingDevices(rows,null).length,3);
});
test('health normalizes nested component states without inventing disk statistics or repair work',()=>{
const result=healthDisplay({components:{web:{state:'ready',code:'web_ready'},phone:{state:'approved',code:'phone_approved'}},storage:{state:'ready',code:'storage_ready'}});
assert.equal(result.components.web.state,'ready');assert.equal(result.components.web.action,'');assert.equal(result.components.phone.action,'');assert.equal(result.storage,undefined);assert.ok(result.components.backend.action);
});
test('route ownership requires the same private HTTPS listener and sole handler',()=>{
const host='synthetic.example.ts.net:8443',target='http://127.0.0.1:4999',owned={created:true,host,target};const serve={TCP:{8443:{HTTPS:true}},Web:{[host]:{Handlers:{'/':{Proxy:target}}}}};
assert.equal(ownedRouteStillMatches(owned,serve),true);assert.equal(ownedRouteStillMatches(owned,{...serve,TCP:{}}),false);assert.equal(ownedRouteStillMatches(owned,{...serve,TCP:{8443:{HTTPS:false}}}),false);
assert.equal(tailscaleReadiness({status:{BackendState:'Running',Self:{Online:true,DNSName:'synthetic.example.ts.net'}},serve:{...serve,TCP:{}},webPort:4999}).code,'route_conflict');
});

test('backend doctor distinguishes transport, authentication and unsupported replies without exporting identity',async()=>{
assert.deepEqual(await backendHealth(null),{state:'unavailable',code:'backend_unavailable'});
const make=value=>({ready:true,request:async(method,params,timeout)=>{assert.equal(method,'account/read');assert.deepEqual(params,{refreshToken:false});assert.equal(timeout,2500);return value;}});
assert.equal((await backendHealth(make({requiresOpenaiAuth:true,account:null}))).state,'signed_out');
assert.equal((await backendHealth(make({requiresOpenaiAuth:true,account:{type:'chatgpt',email:'private-fixture'}}))).state,'ready');
assert.equal((await backendHealth(make({requiresOpenaiAuth:false}))).state,'ready');
assert.equal((await backendHealth(make({}))).state,'partial');
assert.equal((await backendHealth({ready:true,request:async()=>{throw Error('private-fixture')}})).state,'partial');
assert.equal(JSON.stringify(await backendHealth(make({requiresOpenaiAuth:true,account:{email:'private-fixture'}}))).includes('private-fixture'),false);
});

test('graphical repair uses discovered replacement selection and returns to health without an install',async t=>{
 const workspace=await fixture(t),operations=new FixtureSetupOperations({workspace}),flow=new SetupFlow(operations);let repairs=0;operations.repair=async(values,discovery)=>{assert.equal(values.extensionId,discovery.extensions[0].id);repairs++;};operations.install=async()=>{throw Error('Repair must not install');};
 await flow.handle('initialize');let model=await flow.handle('begin-repair');assert.equal(model.step,2);assert.equal(model.repairMode,true);model=await flow.handle('next');assert.equal(model.error,null);assert.equal(model.step,0);assert.equal(model.view,'health');assert.equal(repairs,1);
 await flow.handle('begin-repair');model=await flow.handle('back');assert.equal(model.step,0);assert.equal(model.repairMode,false);assert.equal(repairs,1);
});

import http from 'node:http';
import { installLiveSocket } from './live-socket.mjs';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import QRCode from 'qrcode';
import {uploadImage,imageLimit,configureUploadStorage,readUploadedImage} from './uploads.mjs';
import { ROOT, RUNTIME, loadConfig, secrets, readCredential, delay } from './config.mjs';
import { connectBackend } from './backend.mjs';
import { BridgeService, checkId, limitOutput } from './service.mjs';
import { HttpError, Journal } from './journal.mjs';
import { MessageScheduler, DEFAULT_TIME_ZONE } from './scheduler.mjs';
import { ThreadStreams } from './thread-streams.mjs';
import {watchSavedState} from './saved-state-watch.mjs';
import {OwnerHub,RoutedRpc} from './owner-hub.mjs';
import {EditorHostHub} from './editor-host-hub.mjs';
import {EditorQueue,defaultEditorQueues} from './editor-queue.mjs';
import { SavedQuestions } from './saved-questions.mjs';
import { recoverBackend } from './recovery.mjs';
import { assets, assetContents, buildId, shellPaths, staticAsset } from './assets.mjs';
import { usageWindows } from './usage.mjs';
import {validateInput} from './input-security.mjs';
import {NativeQueueFallback} from './native-queue-fallback.mjs';
import {EditorDrafts} from './editor-drafts.mjs';
import {ScheduledEditor} from './scheduled-editor.mjs';
import {ScheduleStore} from './schedule-integrity.mjs';
import {AttentionIndex} from './attention.mjs';
import {quiesceWriters} from './lifecycle-quiescence.mjs';
import {healthDisplay,healthReport} from './health-report.mjs';
import {StateMaintenance} from './state-maintenance.mjs';
import {AutomaticMaintenance} from './automatic-maintenance.mjs';
import {openPromptStorage} from './prompt-storage.mjs';
import {acquireStorageStartup} from './storage-startup.mjs';
import {loadStorageCipher,readProtectedFile} from './protected-storage.mjs';
import {DeviceAttribution} from './device-attribution.mjs';
import {createSessionCodec} from './browser-session.mjs';
import {BridgeSupervisor} from './chat-supervisor.mjs';
import {installProtectedLogging,appendProtectedLog} from './protected-logging.mjs';

const config = loadConfig();
// Refuse damaged authentication before acquiring storage, binding, or starting a backend.
const { accessToken, backendToken } = secrets();
const managedId=process.env.CODEX_BRIDGE_INSTALLATION_ID;
const sameInstallationPath=(left,right)=>{const a=fs.realpathSync(left),b=fs.realpathSync(right);return process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;};
const installationIdentity=managedId||crypto.createHash('sha256').update(ROOT.toLowerCase()).digest('hex').slice(0,16);
let hostControlToken=null;
if(managedId){
  const managedRoot=process.env.CODEX_BRIDGE_INSTALLATION_ROOT,record=JSON.parse(fs.readFileSync(path.join(managedRoot||'', 'installation.json'),'utf8'));
  if(!/^[a-f0-9-]{36}$/.test(managedId)||record.id!==managedId||process.argv[2]!=='--installation-id'||process.argv[3]!==managedId||!sameInstallationPath(RUNTIME,path.join(managedRoot,'data'))||!sameInstallationPath(ROOT,path.join(managedRoot,'versions',record.active?.id||'')))throw Error('The active installation identity does not match this payload.');
  hostControlToken=readCredential(path.join(RUNTIME,'host-token'));
}
let lifecycleMaintenance=false;
const restoreBlocked=config.restoreReviewRequired===true||fs.existsSync(path.join(RUNTIME,'restore-review.json'));
const storageStartup=await acquireStorageStartup(RUNTIME,config);
process.once('exit',()=>storageStartup.release());
const storageCipher=restoreBlocked?undefined:loadStorageCipher(RUNTIME,{create:true});
if(storageCipher){installProtectedLogging(RUNTIME,storageCipher);await openPromptStorage(RUNTIME,{cipher:storageCipher});configureUploadStorage(storageCipher);}
const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const journal = new Journal(path.join(RUNTIME,restoreBlocked?'guarded-receipts-unused':'receipts.jsonl'),{autoCompact:!restoreBlocked,cipher:storageCipher});
const clients = new Set();
const browserMutations=new Set(),browserMutationContext=Symbol('browserMutation');
let activeMaintenanceMutation;
const streamId = crypto.randomUUID();
let streamRevision = 0;
const nextRevision = () => ++streamRevision;
const threadStreams = new ThreadStreams({
  read: async (id, options) => {
    requireBackend();
    const detail = await service.read(id, undefined, options);
    // Service.read merges the current live cache synchronously before it
    // returns. This barrier includes every delta already in that snapshot.
    return { ...detail, revision: nextRevision() };
  },
  readSaved: async previous => {
    requireBackend();
    const detail = await service.readSaved(previous);
    return {...detail,revision:nextRevision()};
  },
  readQueue: id => { requireBackend(); return service.queue(id); },
  revision: nextRevision
});
const attempts = new Map();
const editorQueueFiles=()=>[...new Set([...defaultEditorQueues(),...defaultEditorQueues(path.join(RUNTIME,'vscode-data','User'))])];
const editorQueue=new EditorQueue(editorQueueFiles());
const editorDrafts=new EditorDrafts();
editorDrafts.on('changed',id=>threadStreams.invalidate(id,0));
editorQueue.on('changed',id=>{threadStreams.queueChanged(id);nativeFallback?.changed(id);});
const stopSavedStateWatch=watchSavedState(threadStreams);
const baseHosts = ['127.0.0.1', '[::1]', 'localhost', os.hostname().toLowerCase()];
const allowedHosts = new Set([...baseHosts, ...(config.allowedHosts || [])]);
let configModified = 0;
function refreshPublicConfig() {
  const modified = fs.statSync(path.join(RUNTIME, 'config.json')).mtimeMs;
  if (modified !== configModified) {
    const updated = loadConfig();
    config.publicOrigin = updated.publicOrigin;
    config.timeZone=updated.timeZone;config.keepAwake=updated.keepAwake;
    allowedHosts.clear();
    for (const host of [...baseHosts, ...(updated.allowedHosts || [])]) allowedHosts.add(host.toLowerCase());
    configModified = modified;
  }
}
let service, rpc, backendState, supervisor, backendError = 'Connecting to the local Codex backend…';
const attention=new AttentionIndex({service:()=>service});
attention.on('changed',value=>publish({method:'bridge/attention',params:value}));
attention.on('unavailable',()=>publish({method:'bridge/attentionUnavailable',params:{}}));
const nativeFallback=new NativeQueueFallback({editorQueue,journal,service:()=>service,onError:(id,error)=>{console.error('A native queue fallback needs reconciliation; it was not automatically retried.');publish({method:'bridge/queueDeferred',params:{threadId:id,message:String(error.message).slice(0,1000)}});}});
let scheduler, schedulerError = null;
let recovery, shuttingDown=false;
const scheduledEditor=new ScheduledEditor({
  file:path.join(RUNTIME,'scheduled-editor-starts.json'),cipher:storageCipher,
  hasOwner:id=>ownerHub.routes.has(id),
  workspace:async id=>{
    if(rpc?.ready){const {thread}=await rpc.request('thread/read',{threadId:id,includeTurns:false});if(thread?.cwd)return thread.cwd;}
    return config.workspaces[0];
  }
});
if(!restoreBlocked)try {
  scheduler = new MessageScheduler({
    file: path.join(RUNTIME, 'schedules.json'),
    storage:new ScheduleStore(path.join(RUNTIME,'schedules.json'),path.join(RUNTIME,'schedule-signing-key.pem'),{cipher:storageCipher}),
    ready: () => Boolean(service && rpc?.ready && !schedulerError),
    prepare:async job=>{await scheduledEditor.prepare(job);},
    receipt: id => journal.entries.get(id),
    deliver: (job, requestId) => journal.run(requestId, `send:${job.threadId}`, {
      requestId, text: job.text, mode: job.mode
    }, () => service.send(job.threadId, { requestId, text: job.text, mode: job.mode }), { surface: 'scheduled_message' })
  });
  scheduler.on('changed', params => publish({ method: 'bridge/schedulesChanged', params }));
  scheduler.on('fault', error => { schedulerError = error.message; scheduler.stop(); console.error('Schedule storage error: ' + error.message); });
} catch (e) { schedulerError = e.message; console.error('Schedule delivery disabled: ' + e.message); }
const maintenance=new StateMaintenance({runtime:RUNTIME,cipher:storageCipher,journal,scheduler,service:()=>service,version,restoreBlocked,pendingBackground:()=>[...nativeFallback.pending.values(),...[...browserMutations].filter(operation=>operation!==activeMaintenanceMutation)],onIdle:()=>supervisor?.flush()});
let deviceAttribution;
if(!restoreBlocked&&scheduler){
  scheduler.storage.export();
  deviceAttribution=new DeviceAttribution({runtime:RUNTIME,cipher:storageCipher,signingKey:readProtectedFile(path.join(RUNTIME,'schedule-signing-key.pem'),storageCipher),origin:[...(config.publicOrigin?[config.publicOrigin]:[]),`http://127.0.0.1:${config.webPort}`,`http://localhost:${config.webPort}`,...(config.webHost==='::1'?[`http://[::1]:${config.webPort}`]:[])]});
}
const automaticMaintenance=new AutomaticMaintenance(maintenance,{enabled:config.automaticBackups!==false});
if(!restoreBlocked)supervisor=new BridgeSupervisor({runtime:RUNTIME,cipher:storageCipher,service:()=>service,emit:event=>publish(event),isMaintenance:()=>maintenance.busy});
const cookieName = 'codex_bridge';
const sessionSeconds=365*86400;
const sessionCodec=createSessionCodec(accessToken,{sessionSeconds});
function equal(a, b) { if(typeof a!=='string'||typeof b!=='string')return false; const aa = Buffer.from(a), bb = Buffer.from(b); return aa.length === bb.length && crypto.timingSafeEqual(aa, bb); }
function requestCookie(req){return req.headers.cookie?.split(';').map(s=>s.trim()).find(s=>s.startsWith(cookieName+'='))?.slice(cookieName.length+1);}
function setSession(req,res,{renew=false}={}){res.setHeader('Set-Cookie',`${cookieName}=${sessionCodec.newCookie({previous:requestCookie(req),renew})}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${sessionSeconds}${origin(req).startsWith('https:')?'; Secure':''}`);}
const validCookie=value=>sessionCodec.validCookie(value);
function loopback(req) { return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress); }
function origin(req) {
  if (loopback(req) && config.publicOrigin && (
    req.headers.origin === config.publicOrigin ||
    req.headers.host === new URL(config.publicOrigin).host ||
    req.headers['x-forwarded-proto'] === 'https'
  )) return config.publicOrigin;
  return `${loopback(req) && req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${req.headers.host}`;
}
function authorized(req) {
  if (equal(req.headers.authorization, `Bearer ${accessToken}`)) return 'bearer';
  const value = requestCookie(req);
  return validCookie(value) ? 'cookie' : null;
}
function json(res, status, value) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(value)); }
async function body(req) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) throw new HttpError(415, 'Use application/json.');
  let size = 0, chunks = [];
  for await (const chunk of req) { size += chunk.length; if (size > 220000) throw new HttpError(413, 'Request is too large.'); chunks.push(chunk); }
  try { const b = JSON.parse(Buffer.concat(chunks).toString()); return validateInput(b); }
  catch { throw new HttpError(400, 'Invalid JSON body.'); }
}
function publish(event) {
  try{supervisor?.observe(event);}catch{console.error('Supervisor status could not be saved; existing chats were kept.');}
  if(/^(?:bridge\/(?:approval|requestResolved|ownerChanged)|serverRequest\/resolved|thread\/(?:status|name)\/)/.test(event.method))attention.invalidate();
  const stamped = { ...event, streamId, revision: nextRevision() };
  const threadId = event.params?.threadId || event.params?.thread?.id;
  if(event.method==='bridge/ownerMutation' && threadId){
    if(event.params.method.startsWith('thread/queue/'))threadStreams.queueChanged(threadId);
    else threadStreams.invalidate(threadId,0);
    return;
  }
  if(event.method==='bridge/ownerChanged' && threadId){
    const watch=threadStreams.watches.get(threadId);if(watch)watch.initial=true;
    threadStreams.invalidate(threadId,0);
  }
  if (threadId && ['thread/queue/changed','bridge/queueChanged'].includes(event.method)) {
    threadStreams.queueChanged(threadId);
    return;
  }
  if (threadId && /^(?:turn\/(started|completed)|thread\/(queue|goal|status|name)\/|bridge\/(approval|queueChanged|requestResolved|goalChanged|settingsChanged)|serverRequest\/resolved)/.test(event.method)) threadStreams.invalidate(threadId);
  if (/^(?:turn\/(started|completed)|thread\/(started|archived|unarchived|name\/updated|status\/changed))$/.test(event.method)) {
    for (const client of clients) client.send({method:'bridge/threadsChanged',streamId,revision:stamped.revision,params:{}});
  }
  const visibleItems = ['userMessage','agentMessage','plan','commandExecution','mcpToolCall','fileChange','dynamicToolCall','imageView'];
  if (!event.method.startsWith('bridge/') &&
      !['turn/started','turn/completed','item/agentMessage/delta','item/plan/delta','item/commandExecution/outputDelta'].includes(event.method) &&
      !(['item/started','item/completed'].includes(event.method) && visibleItems.includes(event.params?.item?.type))) return;
  // Bound only public frames that will actually be forwarded.
  if (!clients.size) return;
  const publicEvent=stamped.params?.item ? {...stamped,params:{...stamped.params,item:service.publicItem(threadId,stamped.params.item,stamped.params.turnId)}}:stamped;
  const frame = event.method.startsWith('bridge/') ? publicEvent : limitOutput(publicEvent);
  for (const client of clients) {
    if (threadId && threadId !== client.threadId && event.method !== 'bridge/schedulesChanged') continue;
    client.send(frame);
  }
}
function requireBackend() { if (!service || !rpc?.ready) throw new HttpError(503, backendError || 'Codex backend is reconnecting.'); }
function requireScheduler() {
  if (!scheduler || schedulerError) throw new HttpError(503, 'Scheduled messages are unavailable: ' + schedulerError);
  try{scheduler.storage.assertUnchanged();}catch(error){schedulerError=error.message;scheduler.stop();throw new HttpError(503,'Scheduled messages are unavailable: '+schedulerError);}
}
function scheduleReceipt(job) { return { scheduleId: job.id, threadId: job.threadId, status: job.status, mode: job.mode, dueAt: job.dueAt }; }
function clientSurface(req) {
  const ua = req.headers['user-agent'] || '';
  return {
    surface: /iPhone|iPad|iPod/i.test(ua) ? 'ios_browser' : /Android/i.test(ua) ? 'android_browser' : 'other_client',
    privateTailscaleProxy: Boolean(loopback(req) && req.headers['tailscale-user-login']),
    ...(req.deviceActor?{attribution:req.deviceActor}:{attribution:{kind:'system_or_legacy_unattributed'}})
  };
}

function checkOrigin(req) {
  let host;
  try { host = new URL(`http://${req.headers.host}`).hostname.toLowerCase(); } catch { throw new HttpError(400, 'Invalid host.'); }
  if (!allowedHosts.has(host)) throw new HttpError(403, 'Host is not configured for this bridge.');
  if (req.headers.origin && req.headers.origin !== origin(req)) throw new HttpError(403, 'Cross-origin requests are not allowed.');
}

function deviceSession(req){const auth=authorized(req);if(!auth)throw new HttpError(401,'Sign in.');return auth==='cookie'?sessionCodec.deviceSession(requestCookie(req)):crypto.createHmac('sha256',accessToken).update('device-session-bearer-v1\0'+req.headers.authorization).digest('hex');}
function headerProof(req){const value=req.headers['x-bridge-device-proof'];if(value===undefined)return undefined;if(typeof value!=='string'||value.length>4096)throw new HttpError(400,'Invalid device proof.');try{return JSON.parse(value);}catch{throw new HttpError(400,'Invalid device proof.');}}
function revokeConnections(id){for(const client of clients)if(client.deviceId===id)client.close?.();}
function dispatch(req,method,url,getBody,transport={}){
  if(method!=='GET'&&(maintenance.busy||lifecycleMaintenance))return Promise.reject(new HttpError(503,'Bridge state maintenance is running. Try again after it completes.'));
  // Register before any async body read or proof write can run. Maintenance
  // drains the entire request, including its audit outcome after journal.run.
  const operation=Promise.resolve().then(()=>dispatchVerified(req,method,url,getBody,{...transport,mutationPromise:operation}));
  if(method!=='GET'){
    browserMutations.add(operation);
    operation.then(()=>browserMutations.delete(operation),()=>browserMutations.delete(operation));
  }
  return operation;
}
async function dispatchVerified(req,method,url,getBody,transport={}){
  if(method!=='GET'&&maintenance.busy)throw new HttpError(503,'Bridge state maintenance is running. Try again after it completes.');
  if(restoreBlocked)return dispatchAction(req,method,url,getBody);
  const session=deviceSession(req),actualOrigin=origin(req),target=url.pathname+url.search;
  if(deviceAttribution&&config.publicOrigin)deviceAttribution.origins.add(config.publicOrigin);
  if(url.pathname.startsWith('/api/devices')){
    if(!deviceAttribution)throw new HttpError(503,'Device attribution is unavailable.');
    if(method==='GET'&&url.pathname==='/api/devices/challenge')return deviceAttribution.issueEnrollment(session,actualOrigin);
    if(method==='GET'&&url.pathname==='/api/devices/nonces')return deviceAttribution.issueNonces(session,url.searchParams.get('deviceId'),actualOrigin,url.searchParams.has('count')?Number(url.searchParams.get('count')):32);
    if(method==='GET'&&url.pathname==='/api/devices')return {data:deviceAttribution.list(),capacity:deviceAttribution.capacity};
    if(method==='GET'&&url.pathname==='/api/devices/audit')return deviceAttribution.exportAudit();
    if(method==='POST'&&url.pathname==='/api/devices/enroll'){const before=deviceAttribution.list().length,result=deviceAttribution.enroll(session,await getBody(),actualOrigin);if(deviceAttribution.list().length!==before)publish({method:'bridge/devicesChanged',params:{deviceId:result.id,status:result.status}});return result;}
    if(method==='POST'&&url.pathname==='/api/devices/operator/challenge')return deviceAttribution.operatorChallenge(session,{...await getBody(),origin:actualOrigin});
    if(method==='POST'&&url.pathname==='/api/devices/operator/commit'){
      const actor=deviceAttribution.verifyOperatorAction(session,await getBody()),p=actor.proof.payload;
      const result=p.action==='approve'?deviceAttribution.approve(actor,p.deviceId,p.label??undefined):deviceAttribution.revoke(actor,p.deviceId);
      publish({method:'bridge/devicesChanged',params:{deviceId:result.id,status:result.status}});if(p.action==='revoke')revokeConnections(p.deviceId);deviceAttribution.recordOutcome(actor,{state:'complete'});return result;
    }
  }
  if(method==='GET')return dispatchAction(req,method,url,getBody);
  if(!deviceAttribution)throw new HttpError(503,'Signed device controls are unavailable.');
  const value=transport.body??await getBody(),proof=transport.proof??headerProof(req);
  if(!proof)throw new HttpError(403,'Pair and approve this browser in Devices before using controls.','device_pairing_required');
  const actor=deviceAttribution.verify(session,{proof,method,path:target,body:value,binary:transport.binary,origin:actualOrigin}),scoped=Object.create(req);
  Object.defineProperty(scoped,'deviceActor',{value:actor});transport.onActor?.(actor);
  Object.defineProperty(scoped,browserMutationContext,{value:transport.mutationPromise});
  const priorReceipt=value.requestId?journal.entries.get(value.requestId):null;
  let result;
  try{
    const match=/^\/api\/devices\/([a-f0-9-]{36})\/(approve|revoke)$/.exec(url.pathname);
    if(method==='POST'&&match){result=match[2]==='approve'?deviceAttribution.approve(actor,match[1],value.label):deviceAttribution.revoke(actor,match[1]);publish({method:'bridge/devicesChanged',params:{deviceId:result.id,status:result.status}});if(match[2]==='revoke')revokeConnections(match[1]);}
    else result=await dispatchAction(scoped,method,url,()=>url.pathname==='/api/uploads'?{...value,binary:transport.binary}:value);
  }catch(error){try{deviceAttribution.recordOutcome(actor,{state:error.code!=='delivery_unknown'&&error.status&&error.status<500?'rejected':'uncertain',code:/^[a-zA-Z0-9_-]{1,80}$/.test(error.code||'')?error.code:'request_failed'});}catch{console.error('Device outcome evidence could not be committed.');}throw error;}
  try{deviceAttribution.recordOutcome(actor,{state:'complete',...(priorReceipt?.state==='complete'?{code:'idempotent_replay'}:{}),resultHash:crypto.createHash('sha256').update(JSON.stringify(result??null)).digest('hex')});}
  catch{throw new HttpError(503,'The action may have completed, but its audit outcome could not be saved. Check its original receipt before retrying.','delivery_unknown');}
  return result;
}

async function dispatchAction(req, method, url, getBody) {
  if(method==='GET'&&url.pathname==='/api/health')return doctorSnapshot();

  if(restoreBlocked){
    if(url.pathname==='/api/status'&&method==='GET')return {backendReady:false,backendError:'Restored state requires delivery reconciliation.',workspaces:[],version,buildId,restoreReviewRequired:true,timeZone:config.timeZone||DEFAULT_TIME_ZONE,serverNow:new Date().toISOString()};
    throw new HttpError(503,'Restored state requires delivery reconciliation. Data and agent controls are disabled.');
  }
  if(method!=='GET'&&maintenance.busy)throw new HttpError(503,'Bridge state maintenance is running. Try again after it completes.');
  if(method==='POST'&&url.pathname==='/api/uploads'){const value=await getBody();return uploadImage(value.binary);}
  if(method==='POST'&&/^\/api\/maintenance\/(backup|compact)$/.test(url.pathname)){
    const body=await getBody();
    if(maintenance.busy)throw new HttpError(503,'Bridge state maintenance is running. Try again after it completes.');
    activeMaintenanceMutation=req[browserMutationContext];
    try{return await maintenance.run(body.requestId,url.pathname.split('/').at(-1),{client:clientSurface(req)});}
    finally{activeMaintenanceMutation=undefined;}
  }
  if (url.pathname === '/api/status' && method === 'GET') return {
    hostname: os.hostname(), backendReady: Boolean(rpc?.ready), backendPid: backendState?.pid,
    backendError: rpc?.ready ? null : backendError, workspaces: config.workspaces,
    publicOrigin: config.publicOrigin || null, version, buildId,
    timeZone: config.timeZone||DEFAULT_TIME_ZONE, serverNow: new Date().toISOString(), schedulerError,
    restoreReviewRequired:restoreBlocked,deviceAttribution:{required:true,assurance:'approved_browser_key',namesVerified:false,readAccess:'shared_account',capacity:deviceAttribution?.capacity??null},maintenance:maintenance.busy,storageProtection:storageCipher?{encrypted:true,format:'protobuf-aes256gcm-v1'}:null,receiptMaintenanceError:journal.maintenanceError||null,automaticBackupError:automaticMaintenance.error,lastAutomaticBackupAt:automaticMaintenance.lastBackupAt||null
  };
  if(url.pathname==='/api/schedules/audit'&&method==='GET'){requireScheduler();return scheduler.storage.export();}
  if (url.pathname === '/api/schedules' && method === 'GET') {
    requireScheduler(); return { data: scheduler.list(url.searchParams.get('threadId')) };
  }
  const scheduleMatch = /^\/api\/schedules\/([a-zA-Z0-9_-]+)\/(cancel|update)$/.exec(url.pathname);
  if (method === 'POST' && (url.pathname === '/api/schedules' || scheduleMatch)) {
    requireScheduler(); const b = await getBody(); let operation, action;
    if (!scheduleMatch) {
      requireBackend();
      checkId(b.threadId);
      const { thread } = await rpc.request('thread/read', { threadId: b.threadId, includeTurns: false });
      operation = 'schedule:create';
      action = () => scheduleReceipt(scheduler.create({ ...b, threadTitle: thread.name || thread.preview || 'Local chat' },{kind:'create',requestId:b.requestId,source:clientSurface(req)}));
    } else {
      operation = `schedule:${scheduleMatch[2]}:${scheduleMatch[1]}`;
      const context={kind:scheduleMatch[2],requestId:b.requestId,source:clientSurface(req)};
      action = () => scheduleReceipt(scheduleMatch[2] === 'cancel' ? scheduler.cancel(scheduleMatch[1],context) : scheduler.update(scheduleMatch[1], b,context));
    }
    return await journal.run(b.requestId, operation, b, action, clientSurface(req));
  }
  requireBackend();
  if(url.pathname==='/api/supervisors'&&method==='GET')return supervisor.list(url.searchParams.get('parentThreadId')||undefined);
  if(url.pathname==='/api/supervisors'&&method==='POST'){
    const b=await getBody();return journal.run(b.requestId,'supervisor:create',b,()=>supervisor.create(b),clientSurface(req));
  }
  const supervisorAction=/^\/api\/supervisors\/([a-zA-Z0-9_-]+)\/(prompt|stop|close)$/.exec(url.pathname);
  if(supervisorAction&&method==='POST'){
    const b=await getBody(),parent=supervisorAction[1],action=supervisorAction[2];
    return journal.run(b.requestId,`supervisor:${action}:${parent}`,b,()=>supervisor[action](parent,b),clientSurface(req));
  }
  if(url.pathname==='/api/attention'&&method==='GET')return attention.snapshot();
  if(url.pathname==='/api/uploads' && method==='POST') {
    const value=await getBody();return uploadImage(value.binary);
  }
  if (url.pathname === '/api/usage' && method === 'GET') {
    return usageWindows(await rpc.request('account/rateLimits/read', {}));
  }
  if (url.pathname === '/api/threads' && method === 'GET') return await service.list(url.searchParams.get('cursor'), url.searchParams.get('search'));
  if (url.pathname === '/api/models' && method === 'GET') {
    const result = await rpc.request('model/list', {});
    return result;
  }
  const tool = /^\/api\/threads\/([a-zA-Z0-9_-]+)\/tools\/(saved-row-\d+)$/.exec(url.pathname);
  if (tool && method === 'GET') {
    const details = await service.toolDetails(tool[1],tool[2]);
    for (const key of ['input','output']) if (typeof details[key] === 'string') {
      details[key] = details[key].replaceAll(accessToken,'[access code]').replaceAll(backendToken,'[access code]');
    }
    return details;
  }
  const match = /^\/api\/threads\/([a-zA-Z0-9_-]+)(?:\/(send|stop|attach|resume-goal|queue|history|goal|settings|archive))?$/.exec(url.pathname);
  if (match?.[2] === 'history' && method === 'GET') {
    const cursor = url.searchParams.get('cursor');
    if (!cursor) throw new HttpError(400, 'A history cursor is required.');
    const page = await service.history(match[1], cursor);
    return { ...page, items:limitOutput(page.items.map(entry=>entry.item?{...entry,item:service.publicItem(match[1],entry.item,entry.turnId)}:service.publicItem(match[1],entry))), revision:nextRevision(), streamId };
  }
  if (match?.[2] === 'queue' && method === 'GET') return await service.queue(match[1],url.searchParams.get('cursor'));
  if (match && !match[2] && method === 'GET') {
    const detail = await service.read(match[1], url.searchParams.get('cursor'));
    const revision = nextRevision();
    const client = clientSurface(req);
    if (client.surface !== 'other_client') appendProtectedLog(path.join(RUNTIME, 'phone-read-events.jsonl'), JSON.stringify({ at: new Date().toISOString(), threadId: match[1], itemCount: detail.items.length, controlled: detail.controlled, client }) + '\n',storageCipher);
    return { ...detail, revision, streamId };
  }
  if (method === 'POST') {
    const b = await getBody();
    let operation, action;
    if (url.pathname === '/api/threads') { operation = 'create'; action = () => service.create(b); }
    else if (match?.[2] === 'send') { operation = `send:${match[1]}`; action = () => service.send(match[1], b); }
    else if (match?.[2] === 'queue') { operation = `queue:${match[1]}`; action = () => service.changeQueued(match[1],b); }
    else if (match?.[2] === 'goal') {operation='goal:'+match[1];action=()=>service.goal(match[1],b);}
    else if (match?.[2] === 'settings') {operation='settings:'+match[1];action=()=>service.setPlanMode(match[1],b.planMode);}
    else if (match?.[2] === 'archive') {operation='archive:'+match[1];action=()=>service.archive(match[1]);}
    else if (match?.[2] === 'stop') { operation = `stop:${match[1]}`; action = () => service.stop(match[1], b.turnId); }
    else if (match?.[2] === 'resume-goal') { operation = `resume-goal:${match[1]}`; action = () => service.resumeGoal(match[1]); }
    else if (match?.[2] === 'attach') { operation = `attach:${match[1]}`; action = async () => { await service.attach(match[1]); return { threadId: match[1], status: 'attached' }; }; }
    else {
      const approval = /^\/api\/approvals\/([a-zA-Z0-9_-]+)$/.exec(url.pathname);
      if (approval) { operation = `approval:${approval[1]}`; action = () => service.answer(approval[1], b); }
    }
    if (action) return await journal.run(b.requestId, operation, b, action, clientSurface(req));
  }
  throw new HttpError(404, 'Not found.');
}

export function doctorSnapshot(){const watcher=stopSavedStateWatch.status?.();return healthDisplay({versions:{installed:version,running:version,node:process.version},web:{state:lifecycleMaintenance?'stopped':'ready',code:lifecycleMaintenance?'web_stopped':'web_ready'},backend:{state:rpc?.ready?'ready':'unavailable',code:rpc?.ready?'backend_ready':'backend_unavailable'},native:{state:ownerHub.routes.size?'partial':'unavailable',code:ownerHub.routes.size?'native_partial':'native_missing'},tailscale:{state:config.publicOrigin?'partial':'missing',code:config.publicOrigin?'tailscale_unavailable':'tailscale_missing'},installation:{state:'ready',code:'installation_ready'},configuration:{state:'ready',code:'configuration_ready'},storage:{state:restoreBlocked?'review_required':storageCipher?'ready':'failed',code:restoreBlocked?'storage_review':storageCipher?'storage_ready':'storage_failed'},watchers:{state:watcher?.state==='ready'?'ready':'stale',code:watcher?.state==='ready'?'watcher_ready':'watcher_stale'},phone:{state:'unavailable',code:'not_checked'}});}
const server = http.createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()');

  try {
    refreshPublicConfig();
    checkOrigin(req);
    if(origin(req).startsWith('https://'))res.setHeader('Strict-Transport-Security','max-age=31536000');
    const socketOrigin = new URL(origin(req)).origin.replace(/^http/,'ws');
    res.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'self'; worker-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self' ${socketOrigin}; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`);
    const url = new URL(req.url, origin(req));
    if(url.pathname.startsWith('/api/local-install/')){
      if(!hostControlToken||!loopback(req)||req.headers.origin||req.headers['x-forwarded-proto']||req.headers['x-forwarded-host']||!equal(req.headers.authorization,'Bearer '+hostControlToken))throw new HttpError(403,'Local installation control requires its owned host.');
      if(url.pathname==='/api/local-install/health'&&req.method==='GET')return json(res,200,{ok:true,pid:process.pid,role:'web',installationId:managedId,payloadId:path.basename(ROOT),version,backendReady:Boolean(rpc?.ready),nativeConnected:ownerHub.routes.size>0,quiescing:lifecycleMaintenance,restoreReviewRequired:restoreBlocked});
      if(url.pathname==='/api/local-install/quiesce'&&req.method==='POST'){
        lifecycleMaintenance=true;
        await quiesceWriters({service:()=>service,scheduler,automaticMaintenance,journal,background:()=>[...nativeFallback.pending.values(),...browserMutations]});
        res.once('finish',()=>setImmediate(shutdownBridge));
        return json(res,200,{ok:true,pid:process.pid,role:'web',payloadId:path.basename(ROOT),installationId:managedId,quiesced:true});
      }
      throw new HttpError(404,'Unknown local lifecycle operation.');
    }
    if(restoreBlocked&&url.pathname.startsWith('/api/')&&url.pathname!=='/api/status')throw new HttpError(503,'Restored state requires delivery reconciliation. Data and agent controls are disabled.');
    if (url.pathname === '/healthz' && req.method === 'GET') {
      const installation = installationIdentity;
      const health = {ok:true,app:'codex_local_bridge',buildId,installation,version,quiescing:lifecycleMaintenance};
      // The local supervisor keeps this response open. A closed socket wakes
      // recovery immediately; a stalled event loop stops its liveness beats.
      if (req.headers.accept === 'application/x-ndjson' && loopback(req) &&
          ['127.0.0.1','[::1]'].includes(url.hostname) && !req.headers['x-forwarded-proto']) {
        res.writeHead(200,{'Content-Type':'application/x-ndjson','X-Bridge-Installation':installation});
        res.write(JSON.stringify(health)+'\n');
        const heartbeat = setInterval(()=>res.write('\n'),6000);
        heartbeat.unref(); res.once('close',()=>clearInterval(heartbeat));
        return;
      }
      return json(res,200,health);
    }
    if (url.pathname === '/api/login' && req.method === 'POST') {
      const key = req.socket.remoteAddress;
      let a = attempts.get(key);
      if (!a || a.until < Date.now()) {
        if (attempts.size > 200) attempts.clear();
        attempts.set(key, a = { count: 0, until: Date.now() + 60000 });
      }
      if (++a.count > 10) throw new HttpError(429, 'Too many attempts. Wait one minute.');
      const b = await body(req);
      if (!equal(b.token, accessToken)) throw new HttpError(401, 'Invalid access code.');
      setSession(req,res);
      return json(res, 200, { ok: true });
    }
    if (req.method === 'GET' && assets[url.pathname]) {
      const [file, type] = assets[url.pathname];
      const version=url.searchParams.get('v') || buildId;
      const content=staticAsset(url.pathname,file==='sw.js'?buildId:version);
      if(!content)throw new HttpError(404,'This app build is unavailable. Refresh to load the latest version.');
      res.setHeader('X-Bridge-Build',file==='sw.js'?buildId:version);
      res.setHeader('Cache-Control',url.searchParams.has('v') && file!=='sw.js'?'public, max-age=31536000, immutable':'no-cache, max-age=0, must-revalidate');
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` });
      return res.end(content);
    }
    const auth = authorized(req);
    if (!auth) throw new HttpError(401, 'Connect using your bridge access code.');
    if(auth==='cookie'&&url.pathname!=='/api/logout'&&Number(requestCookie(req).split('.')[0])<Date.now()+(sessionSeconds-86400)*1000)setSession(req,res,{renew:true});
    if (req.method !== 'GET' && auth === 'cookie' && req.headers.origin !== origin(req)) throw new HttpError(403, 'An origin header is required.');
    if (url.pathname === '/api/logout' && req.method === 'POST') {
      res.setHeader('Set-Cookie', `${cookieName}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`);
      return json(res, 200, { ok: true });
    }
    if (url.pathname === '/api/connect' && req.method === 'GET') {
      const link = config.publicOrigin ? `${config.publicOrigin}/#token=${accessToken}` : null;
      return json(res, 200, {
        configured: Boolean(link), url: link,
        qr: link ? await QRCode.toDataURL(link, { width: 320, margin: 2, errorCorrectionLevel: 'M' }) : null
      });
    }
    if (url.pathname === '/api/events' && req.method === 'GET') {
      const threadId = url.searchParams.get('threadId'); if (threadId) checkId(threadId);
      res.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      res.write('retry: 1000\n\n');
      const client = { threadId, close:()=>res.end(),send: event => {
        if (res.destroyed || res.writableEnded) return;
        if (res.writableLength > 1024 * 1024) { res.end(); return; }
        res.write(`data: ${JSON.stringify({ ...event, streamId })}\n\n`);
      } };
      clients.add(client);
      client.send({ method: 'bridge/streamConnected', revision: nextRevision(), params: { threadId } });
      const unsubscribe = threadId ? threadStreams.subscribe(threadId, client.send) : null;
      const heartbeat = setInterval(() => res.write(': heartbeat\n\n'), 15000);
      res.on('close', () => { unsubscribe?.(); clearInterval(heartbeat); clients.delete(client); });
      return;
    }
    if(url.pathname==='/api/uploads' && req.method==='POST') {
      const chunks=[];let size=0;
      for await(const chunk of req){size+=chunk.length;if(size>imageLimit)throw new HttpError(413,'Choose an image up to 16 MB.');chunks.push(chunk);}
      return json(res,200,await dispatch(req,'POST',url,()=>({mime:req.headers['content-type']||''}),{binary:Buffer.concat(chunks)}));
    }
    const media=/^\/api\/threads\/([\w-]+)\/media\/([\w-]+)\/(\d+)$/.exec(url.pathname);
    if(media && req.method==='GET'){
      requireBackend();
      const {bytes,mime}=await service.image(media[1],media[2],Number(media[3]));
      res.writeHead(200,{'Content-Type':mime,'Content-Length':bytes.length});return res.end(bytes);
    }
    return json(res, 200, await dispatch(req, req.method, url, () => body(req)));
  } catch (e) {
    if (!res.headersSent) json(res, e.status || 502, { error: e.message, code: e.code || 'backend_error', ...(e.threadId ? { threadId: e.threadId } : {}) });
    else res.end();
  }
});

const ownerHub=new OwnerHub(server,backendToken,{statusFile:restoreBlocked?undefined:path.join(RUNTIME,'native-owners.json'),cipher:storageCipher});
ownerHub.on('routeChanged',()=>{scheduler?.arm();attention.invalidate();});
const editorHosts=new EditorHostHub(server,backendToken,{allowedQueueFiles:editorQueueFiles,serverQueues:config.nativeServerQueue===true,protectedUploads:true,readUpload:id=>readUploadedImage(id,{cipher:storageCipher,allowRemote:false})});
editorHosts.on('serverQueueObserved',id=>threadStreams.queueChanged(id));
if(config.nativeServerQueue===true)editorHosts.restoreServerQueues(journal.entries.values());
ownerHub.on('routeChanged',id=>{if(config.nativeServerQueue===true&&editorHosts.requestedServerQueues.has(id))editorHosts.observeServerQueue(id).catch(()=>{});});
editorHosts.on('changed',file=>{
  if(config.nativeServerQueue===true)editorHosts.replayServerQueues();
  const known=[...editorQueue.files.keys(),...editorQueue.watchers.keys()].find(value=>process.platform==='win32'?value.toLowerCase()===file.toLowerCase():value===file)||file;
  editorQueue.add(known).then(()=>{
    for(const id of editorQueue.files.get(known)?.keys()||[]){threadStreams.queueChanged(id);nativeFallback.changed(id).catch(()=>{});}
  }).catch(()=>{});
});
installLiveSocket(server,{
  localUpgradePaths:['/api/owner','/api/editor-host'],
  validate(req) {
    if(restoreBlocked)throw new HttpError(503,'Restored state requires delivery reconciliation.');
    refreshPublicConfig(); checkOrigin(req);
    if (!req.headers.origin || req.headers.origin !== origin(req)) throw new HttpError(403,'Origin required.');
    const local = ['127.0.0.1','[::1]','localhost'].includes(new URL(req.headers.origin).hostname);
    if (!loopback(req) || (!local && (req.headers.origin !== config.publicOrigin || !req.headers.origin.startsWith('https://')))) throw new HttpError(403,'Use the private HTTPS address.');
  },
  authorized, clients, threadStreams, streamId, dispatch
});
server.requestTimeout = 45000;
server.on('error', e => {
  if (e.code === 'EADDRINUSE') console.error('The bridge port is already in use; no second backend was started.');
  else console.error(e.message);
  process.exitCode = 1;
});
server.listen(config.webPort, config.webHost, async () => {
  storageStartup.release();
  fs.writeFileSync(path.join(RUNTIME, 'bridge.json'), JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }), { mode: 0o600 });
  console.log(`Codex Bridge listening on ${config.webHost}:${config.webPort}.`);
  if(restoreBlocked){backendError='Restored state requires delivery reconciliation. Automatic recovery is disabled.';console.error(backendError);return;}
  scheduler?.start();
  automaticMaintenance.start();
  recovery=recoverBackend({
    connect:()=>connectBackend(loadConfig(),backendToken),
    connected:state=>{
      service?.dispose();rpc?.dispose();
      backendState=state;rpc=new RoutedRpc(state.rpc,ownerHub);service=new BridgeService(rpc,config,{editorQueue,editorDrafts,editorHosts,journal,savedQuestions:new SavedQuestions({receipts:journal,redact:text=>text.replaceAll(accessToken,'[access code]').replaceAll(backendToken,'[access code]')}),requestScope:state.pid&&state.startedAt?JSON.stringify([state.pid,state.startedAt]):crypto.randomUUID()});
      service.maintenance=maintenance.busy||lifecycleMaintenance;service.queues.suspended=maintenance.busy||lifecycleMaintenance;
      service.on('event',event=>{publish(event);if(event.method==='bridge/queueResumed')nativeFallback.changed(event.params.threadId).catch(()=>{});});backendError=null;threadStreams.reset();scheduler?.arm();
      attention.invalidate();
      service.recoverQueues(journal.entries.values()).then(()=>nativeFallback.recover()).catch(e=>console.error('Could not restore a queue observer: '+e.message));
      console.log('Connected to the shared local Codex backend.');publish({method:'bridge/connected',params:{}});
    },
    disconnected:()=>{backendError='Reconnecting to your local Codex session…';},
    error:e=>{backendError='Reconnecting to your local Codex session…';console.error(e.message);}
  });
});

// A bridge restart does not terminate the detached Codex backend or active jobs.
function shutdownBridge(){
  shuttingDown=true;service?.dispose();recovery?.stop();
  attention.close();
  scheduler?.stop();
  threadStreams.stop();
  stopSavedStateWatch();
  editorQueue.close();
  editorDrafts.close();
  ownerHub.close();
  editorHosts.close();
  for (const client of clients) client.send({ method: 'bridge/disconnected', params: {} });
  automaticMaintenance.stop();
  for(const client of clients)client.close?.();
  rpc?.close(); server.close(() => process.exit(0));
  server.closeAllConnections();
  setTimeout(() => process.exit(0), 2000).unref();
}
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,shutdownBridge);

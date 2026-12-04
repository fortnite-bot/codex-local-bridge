import { EventEmitter } from 'node:events';
import path from 'node:path';
import crypto from 'node:crypto';
import { HttpError } from './journal.mjs';
import { SavedQuestions, validateQuestionAnswers } from './saved-questions.mjs';
import {messageInput} from './uploads.mjs';
import {ItemHistory} from './item-history.mjs';
import {reviewPermissions,approvalChoices} from '../public/permission-profile.js';
import {mergeHistory} from './merge-history.mjs';

const textInput = text => [{ type: 'text', text, text_elements: [] }];
const requestKey = id => JSON.stringify(id);
export function checkText(text) {
  if (typeof text !== 'string' || !text.trim() || text.length > 50000) throw new HttpError(400, 'Enter a message of 1–50,000 characters.');
  return text;
}
export function checkId(id) {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,120}$/.test(id)) throw new HttpError(400, 'Invalid chat or turn ID.');
  return id;
}

export function limitOutput(value) {
  if (Array.isArray(value)) return value.map(limitOutput);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, limitOutput(v)]));
  if (typeof value === 'string' && value.length > 18000) return value.slice(0, 9000) + '\n[…display shortened…]\n' + value.slice(-9000);
  return value;
}

export class BridgeService extends EventEmitter {
  constructor(rpc, config, { savedQuestions = new SavedQuestions(), requestScope=crypto.randomUUID(), queueIdleMs=60000,editorQueue,editorDrafts,editorHosts,journal } = {}) {
    super();this.disposed=false;this.rpcListeners=[];const listen=(event,listener)=>{rpc.on(event,listener);this.rpcListeners.push([event,listener]);}; this.rpc = rpc; this.config = config; this.subscribed = new Map();
    this.savedQuestions = savedQuestions;
    this.editorQueue=editorQueue;
    this.editorHosts=editorHosts;
    this.journal=journal;
    this.editorDrafts=editorDrafts;
    this.nativeFallbackIds=new Set();
    this.nativeFallbackThreads=new Set();
    this.legacyHistory = new Set();
    this.historyThreads=new Map();
    this.itemHistory=new ItemHistory(rpc,{completeTurn:(id,turn)=>this.recoverProjectedTurn(id,turn)});
    this.waitingQueues = new Set();this.acceptedQueueThreads=new Set();
    this.queueOperations = new Map();
    this.queueTimers=new Map();this.queueIdleMs=queueIdleMs;this.pausedQueues=new Set();this.stoppedQueueTurns=new Map();this.queueIntentVersions=new Map();this.queueRecovery=null;this.recoveringQueues=false;this.settings=new Map();
    this.mediaItems=new Map();
    this.requestScope=requestScope;
    this.savedResolved=params=>this.emit('event',{method:'bridge/requestResolved',params});savedQuestions.on('resolved',this.savedResolved);
    this.active = new Map(); this.liveItems = new Map(); this.approvals = new Map(); this.requestIds = new Map(); this.answering = new Map();
    listen('routeChanged',id=>{
      this.subscribed.delete(id);this.active.delete(id);this.liveItems.delete(id);this.settings.delete(id);
      this.emit('event',{method:'bridge/ownerChanged',params:{threadId:id,connected:Boolean(rpc.hub?.routes.has(id))}});
    });
    listen('notification', m => {
      // Legacy mirrors duplicate native item events, sometimes with a full tool result.
      if (m.method.startsWith('codex/event/')) return;
      const p = m.params || {};
      if(m.method==='thread/settings/updated' && p.threadId)this.settings.set(p.threadId,p.threadSettings);
      if(m.method==='turn/started' && p.threadId){this.cancelQueueDeadline(p.threadId);if(this.pausedQueues.has(p.threadId)&&p.turn?.id&&p.turn.id!==this.stoppedQueueTurns.get(p.threadId)){this.resumeQueue(p.threadId);if(this.acceptedQueueThreads.has(p.threadId))this.waitingQueues.add(p.threadId);}}
      if(m.method==='thread/queue/changed' && p.threadId && !this.pausedQueues.has(p.threadId)){
        this.waitingQueues.add(p.threadId);this.advanceQueue(p.threadId);
      }
      if (m.method === 'thread/status/changed' && ['idle','notLoaded'].includes(p.status?.type)) {
        this.active.delete(p.threadId);
        if(p.status.type==='idle'&&this.waitingQueues.has(p.threadId))this.advanceQueue(p.threadId);
      }
      if (m.method === 'turn/started' && p.threadId) this.active.set(p.threadId, p.turn);
      if (m.method === 'turn/completed' && p.threadId && this.active.get(p.threadId)?.id === p.turn?.id) this.active.delete(p.threadId);
      if (m.method === 'turn/completed' && p.threadId) {
        if (p.turn?.status === 'completed') {if(this.waitingQueues.has(p.threadId))this.advanceQueue(p.threadId);}
        else this.pauseQueue(p.threadId,p.turn?.id);
      }
      if (p.threadId && m.method === 'item/started' && p.item?.id) {
        let live = this.liveItems.get(p.threadId);
        if (!live) this.liveItems.set(p.threadId, live = new Map());
        live.set(p.item.id, { item: limitOutput(p.item), turnId: p.turnId });
        if (p.turnId && !this.active.has(p.threadId)) this.active.set(p.threadId, { id:p.turnId, status:'inProgress' });
      }
      if (p.threadId && m.method === 'item/completed' && p.item?.id) {
        let live = this.liveItems.get(p.threadId);
        if (!live) this.liveItems.set(p.threadId, live = new Map());
        live.set(p.item.id, { item: limitOutput(p.item), turnId: p.turnId });
      }
      if (p.threadId && ['item/agentMessage/delta', 'item/plan/delta'].includes(m.method)) {
        let live = this.liveItems.get(p.threadId);
        if (!live) this.liveItems.set(p.threadId, live = new Map());
        const entry = live.get(p.itemId) || { item:{ id:p.itemId, type:m.method === 'item/plan/delta' ? 'plan' : 'agentMessage', text:'' }, turnId:p.turnId };
        entry.item.text = limitOutput((entry.item.text || '') + (p.delta || '')); live.set(p.itemId,entry);
      }
      if (p.threadId && m.method === 'item/commandExecution/outputDelta') {
        const entry = this.liveItems.get(p.threadId)?.get(p.itemId);
        if (entry) entry.item.aggregatedOutput = limitOutput((entry.item.aggregatedOutput || '') + (p.delta || ''));
      }
      const live = this.liveItems.get(p.threadId);
      while (live?.size > 60) live.delete(live.keys().next().value);
      while (this.liveItems.size > 100) this.liveItems.delete(this.liveItems.keys().next().value);
      if (m.method === 'serverRequest/resolved') {
        const key = requestKey(p.requestId), id = this.requestIds.get(key);
        if (id) {
          const request = this.approvals.get(id);
          this.approvals.delete(id); this.requestIds.delete(key);
          this.answering.get(id)?.resolve({ status: 'answered' });
          this.emit('event', { method:'bridge/requestResolved', params:{ threadId:request?.params?.threadId, id } });
        }
      }
      this.emit('event', m);
    });
    const receiveRequest=m=>{
      // Replays retain the card and draft. A changed callback or engine scope
      // receives a different browser ID, even if a native request ID is reused.
      const key = requestKey(m.id), previous = this.requestIds.get(key);
      if (previous && this.approvals.get(previous)?.method === m.method && JSON.stringify(this.approvals.get(previous)?.params) === JSON.stringify(m.params)) return;
      if (previous) { this.approvals.delete(previous); this.answering.get(previous)?.reject(new HttpError(409, 'This question has changed. Refresh the chat.')); }
      const id = 'request_'+crypto.createHash('sha256').update(JSON.stringify([this.requestScope,m.id,m.method,m.params])).digest('hex').slice(0,40); this.requestIds.set(key, id);
      this.approvals.set(id, { id, rpcId: m.id, method: m.method, params: m.params, status: 'pending', receivedAt: new Date().toISOString() });
      this.emit('event', { method: 'bridge/approval', params: { threadId:m.params?.threadId } });
    };
    listen('request',receiveRequest);
    listen('requestsSnapshot',({threadIds,requestIds,complete=true})=>{
      const threads=new Set(threadIds),pending=new Set(requestIds.map(requestKey));
      for(const [id,request]of this.approvals){
        let scope;try{scope=typeof request.rpcId==='string'?JSON.parse(request.rpcId):null;}catch{}
        if(scope?.[0]!=='owner'||!threads.has(request.params?.threadId)||pending.has(requestKey(request.rpcId)))continue;
        if(!complete){if(request.status==='pending'){request.status='unverified';this.emit('event',{method:'bridge/approval',params:{threadId:request.params.threadId}});}continue;}
        this.approvals.delete(id);this.requestIds.delete(requestKey(request.rpcId));this.answering.get(id)?.resolve({status:'answered'});
        this.emit('event',{method:'bridge/requestResolved',params:{threadId:request.params.threadId,id}});
      }
    });
    // An owner can reconnect before backend recovery constructs this service.
    // Restore its still-pending callbacks after installing the live listener.
    for(const request of rpc.pendingRequests?.()||[])receiveRequest(request);
    listen('disconnected', () => {
      for(const id of this.queueTimers.keys())this.cancelQueueDeadline(id);
      for (const pending of this.answering.values()) pending.reject(new HttpError(503, 'Connection lost while sending the answer. Reconnect and check the question before trying again.', 'delivery_unknown'));
      this.requestIds.clear();
      this.requestScope=crypto.randomUUID();
      this.subscribed.clear(); this.active.clear(); this.liveItems.clear(); this.approvals.clear();
      this.emit('event', { method: 'bridge/disconnected', params: {} });
    });
  }

  async list(cursor, search) {
    const result = await this.rpc.request('thread/list', {
      limit: 50, cursor: cursor || null, sortKey: 'updated_at',
      sourceKinds: [], currentAccountOnly: true, useStateDbOnly: true,
      ...(search ? { searchTerm: search.slice(0, 200) } : {})
    });
    return { ...result, data: result.data.map(t => ({
      id: t.id, name: t.name, preview: t.preview?.slice(0, 180), cwd: t.cwd,
      status: t.status, updatedAt: t.updatedAt, source: t.source
    })) };
  }

  async attach(id) {
    checkId(id);
    if (this.subscribed.get(id) === (this.rpc.epochFor?.(id) ?? this.rpc.epoch)) return;
    try {
      const resumed=await this.rpc.request('thread/resume', { threadId: id, excludeTurns: true });
      if(resumed.collaborationMode)this.settings.set(id,{collaborationMode:resumed.collaborationMode,model:resumed.model});
      this.subscribed.set(id, this.rpc.epochFor?.(id) ?? this.rpc.epoch);
    } catch (e) {
      if (/active writer|another app|writer lock/i.test(e.message)) throw new HttpError(409, 'VS Code owns this chat. Its live connection is reconnecting; queued messages remain available here.', 'other_owner');
      throw e;
    }
  }

  async activeTurn(id) {
    const {thread}=await this.rpc.request('thread/read',{threadId:id,includeTurns:false});
    if(['idle','notLoaded'].includes(thread?.status?.type)){this.active.delete(id);return null;}
    if (this.active.has(id)) return this.active.get(id);
    const turns = await this.rpc.request('thread/turns/list', { threadId: id, limit: 3, sortDirection: 'desc', itemsView: 'notLoaded' });
    return turns.data.find(t => t.status === 'inProgress') || null;
  }

  async history(id, cursor) {
    checkId(id);
    if (cursor?.startsWith('saved:')) {
      let timeline = this.savedQuestions.files?.get(id)?.timeline;
      if (!timeline) {
        const {thread} = await this.rpc.request('thread/read',{threadId:id,includeTurns:false});
        await this.savedQuestions.read(thread,{timeline:true});
        timeline = this.savedQuestions.files.get(id)?.timeline;
      }
      if (!timeline) throw new HttpError(409,'Saved history is currently unavailable.');
      return timeline.page(cursor);
    }
    if (!cursor?.startsWith('legacy:') && (cursor || !this.legacyHistory.has(id))) {
      try {
        const page = await this.itemHistory.list({threadId:id,limit:50,sortDirection:'desc',...(cursor ? {cursor} : {})});
        return {items:page.data,nextCursor:page.nextCursor,historyView:'full'};
      } catch (e) {
        if (!/not supported|unknown method/i.test(e.message)) throw e;
        this.legacyHistory.add(id);
        if (this.legacyHistory.size > 200) this.legacyHistory.delete(this.legacyHistory.values().next().value);
      }
    }
    const page = await this.rpc.request('thread/turns/list', {
      threadId:id,limit:12,sortDirection:'desc',itemsView:'summary',
      ...(cursor?.startsWith('legacy:') ? {cursor:cursor.slice(7)} : {})
    });
    return {
      items:page.data.flatMap(t => [...(t.items || [])].reverse().map(item => ({item,turnId:t.id}))),
      nextCursor:page.nextCursor ? 'legacy:'+page.nextCursor : null,historyView:'summary'
    };
  }

  async recoverProjectedTurn(id,turn){
    if(turn.status!=='completed'||!turn.items?.length||!turn.items.every(item=>['userMessage','agentMessage'].includes(item.type)&&/^item-\d+$/.test(item.id)))return turn;
    try{
      let thread=this.historyThreads.get(id),file=this.savedQuestions.files?.get(id);
      if(!thread&&file?.path)thread={id,path:file.path};
      if(!thread){({thread}=await this.rpc.request('thread/read',{threadId:id,includeTurns:false}));this.rememberHistoryThread(thread);}
      if(!thread?.path?.endsWith('.jsonl'))return turn;
      await this.savedQuestions.read(thread,{timeline:true});
      return this.savedQuestions.files.get(id)?.timeline?.projectedTools.recover(turn)||turn;
    }catch{ return turn; } // Native history remains usable if local saved data is unavailable.
  }
  rememberHistoryThread(thread){
    if(!thread?.id)return;
    this.historyThreads.set(thread.id,{id:thread.id,path:thread.path});
    while(this.historyThreads.size>100)this.historyThreads.delete(this.historyThreads.keys().next().value);
  }

  async read(id, cursor, { connect = true } = {}) {
    checkId(id);
    let { thread } = await this.rpc.request('thread/read', { threadId: id, includeTurns: false });
    this.rememberHistoryThread(thread);
    let controlled = this.subscribed.get(id) === (this.rpc.epochFor?.(id) ?? this.rpc.epoch);
    try {
      // Reading a phone page must never acquire a saved chat's writer. We
      // subscribe only inside an existing editor owner or a loaded fallback.
      const alreadyOwned=this.rpc.hub?.routes.has(id) || ['idle','active'].includes(thread.status?.type);
      if (connect && alreadyOwned) { await this.attach(id); controlled = true; }
      if (connect && thread.status?.type === 'notLoaded') ({ thread } = await this.rpc.request('thread/read', { threadId: id, includeTurns: false }));
    }
    catch (e) { if (e.code !== 'other_owner') throw e; }
    const [turns, goalReply, queue, savedApprovals, nativeHistory] = await Promise.all([
      this.rpc.request('thread/turns/list', { threadId: id, limit: 8, sortDirection: 'desc', itemsView: 'notLoaded' }),
      this.rpc.request('thread/goal/get', { threadId: id }),
      this.queue(id).catch(() => ({ data:[], nextCursor:null, error:'The queue could not be refreshed. Reconnecting…' })),
      this.savedQuestions.read(thread,{timeline:!controlled}).catch(() => []),
      controlled ? this.history(id,cursor) : null
    ]);
    const timeline = !controlled && this.savedQuestions.files?.get(id)?.timeline;
    const history = nativeHistory ?? (timeline?.messageCount && (!cursor || cursor.startsWith('saved:')) ? timeline.page(cursor) : await this.history(id,cursor));
    const identify=entry=>entry.item?{...entry,item:this.identifyItem(id,entry.item,entry.turnId)}:this.identifyItem(id,entry);
    let entries = history.items.map(identify);
    const activeTurn = controlled ? this.active.get(id) || (thread.status?.type==='active'?turns.data.find(t => t.status === 'inProgress'):null) || null : null;
    if (!cursor && controlled) {
      const live = this.liveItems.get(id);
      if (live?.size) {
        const recovered=new Set(entries.map(entry=>(entry.item||entry).bridgeRecoveredTurn).filter(Boolean));
        entries=mergeHistory(entries,[...live.values()].reverse().filter(entry=>!recovered.has(entry.turnId)||['userMessage','agentMessage','plan'].includes(entry.item.type)).map(identify));
      }
      const latestUser=this.savedQuestions.files?.get(id)?.latestUser;
      if(latestUser && !entries.some(r=>(r.item || r).type==='userMessage'))entries.push({item:latestUser});
    }
    return limitOutput({
      thread, controlled, activeTurn, nativeIdentityRefresh:history.items.some(entry=>/^item-\d+$/.test((entry.item||entry).id)), nativeDraft:this.editorDrafts?.read(id)||null, goal: goalReply.goal || null, settings:this.settings.get(id) || null, turns: turns.data, historyView:history.historyView,
      items: entries.map(entry=>entry.item?{...entry,item:this.publicItem(id,entry.item,entry.turnId)}:this.publicItem(id,entry)), nextCursor: history.nextCursor, queue,
      approvals: this.approvalViews(id).concat(savedApprovals)
    });
  }

  async toolDetails(id,rowId) {
    checkId(id);
    let file = this.savedQuestions.files.get(id);
    if (!file?.timeline) {
      const {thread} = await this.rpc.request('thread/read',{threadId:id,includeTurns:false});
      await this.savedQuestions.read(thread,{timeline:true});
      file = this.savedQuestions.files.get(id);
    }
    if (!file?.timeline) throw new HttpError(404,'Saved tool details are unavailable.');
    return file.timeline.details(file.path,rowId);
  }

  async image(id,rowId,index) {
    checkId(id);
    if(!Number.isSafeInteger(index) || index<0 || index>20)throw new HttpError(400,'Invalid image.');
    if(rowId.startsWith('saved-row-')) {
      await this.toolDetails(id,rowId);
      const file=this.savedQuestions.files.get(id);
      return file.timeline.image(file.path,rowId,index);
    }
    if(!this.mediaItems.has(id+'/'+rowId))await this.read(id,undefined,{connect:false});
    const item=this.mediaItems.get(id+'/'+rowId);
    const imageContent=item?.type==='userMessage'?item.content.filter(c=>['localImage','image'].includes(c.type))[index]:null;
    const data=/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\r\n]+)$/.exec(imageContent?.url || '');
    if(data)return {mime:data[1],bytes:Buffer.from(data[2],'base64')};
    const imagePath=item?.type==='imageView'?item.path:imageContent?.path;
    if(!imagePath)throw new HttpError(404,'Image unavailable.');
    const fs=await import('node:fs/promises');
    const bytes=await fs.readFile(imagePath);
    if(bytes.length>32*1024*1024)throw new HttpError(413,'This image is too large to display.');
    const mime=bytes[0]===137?'image/png':bytes[0]===255?'image/jpeg':bytes.subarray(8,12).toString()==='WEBP'?'image/webp':null;
    if(!mime)throw new HttpError(415,'Unsupported image.');
    return {bytes,mime};
  }
  identifyItem(threadId,item,turnId){
    if(item.type==='userMessage'&&typeof item.clientId==='string'&&item.clientId&&!item.id.startsWith('saved-row-'))return {...item,id:'bridge-user-'+crypto.createHash('sha256').update(JSON.stringify([threadId,item.clientId])).digest('hex').slice(0,40),bridgeIdentity:true};
    const id=this.savedQuestions.files?.get(threadId)?.messageIds?.resolve(item,turnId)||item.id;
    return id===item.id?item:{...item,id,bridgeLegacyId:item.id};
  }
  publicItem(threadId,item,turnId) {
    item=this.identifyItem(threadId,item,turnId);
    if(turnId&&!['userMessage','agentMessage'].includes(item.type))item={...item,bridgeTurnId:turnId};
    if(item.type==='imageView' || item.type==='userMessage' && item.content?.some(c=>['localImage','image'].includes(c.type))) {
      this.mediaItems.set(threadId+'/'+item.id,item);
      while(this.mediaItems.size>100)this.mediaItems.delete(this.mediaItems.keys().next().value);
      if(item.type==='imageView')return {...item,path:undefined};
      let index=0;
      return {...item,content:item.content.map(c=>['localImage','image'].includes(c.type)?{type:'image',url:'/api/threads/'+threadId+'/media/'+item.id+'/'+index++}:c)};
    }
    return item;
  }
  async readSaved(previous) {
    const {thread} = previous;
    if (this.subscribed.get(thread.id) === (this.rpc.epochFor?.(thread.id) ?? this.rpc.epoch)) return this.read(thread.id,null,{connect:false});
    const savedApprovals = await this.savedQuestions.read(thread,{timeline:true});
    const timeline = this.savedQuestions.files.get(thread.id)?.timeline;
    if (!timeline?.messageCount) return this.read(thread.id,null,{connect:false});
    const [queue,{goal}] = await Promise.all([this.queue(thread.id),this.rpc.request('thread/goal/get',{threadId:thread.id})]);
    const history=Number.isSafeInteger(previous.savedVersion) && previous.savedVersion<=timeline.version ? timeline.updates(previous.savedVersion) : timeline.page();
    return {...previous,...history,queue,nativeDraft:this.editorDrafts?.read(thread.id)||null,goal:goal || null,approvals:this.approvalViews(thread.id).concat(savedApprovals)};
  }

  approvalViews(threadId){
    return [...this.approvals.values()].filter(request=>request.params?.threadId===threadId).map(({rpcId,...request})=>({...request,status:request.status==='pending'&&this.rpc.canRespond&&!this.rpc.canRespond(rpcId)?'offline':request.status}));
  }

  async queue(id, cursor) {
    checkId(id);
    const result = await this.rpc.request('thread/queue/list', { threadId:id, limit:50, ...(cursor ? {cursor} : {}) });
    if(!cursor&&!result.data.length&&!result.nextCursor)this.nativeFallbackThreads.delete(id);
    const native=!cursor && this.editorQueue?await this.editorQueue.read(id):[];
    const scope=this.config.nativeQueueControls!==false&&native.length&&this.editorHosts?await this.editorQueue.scope(id):null;
    const nativeControls=this.config.nativeQueueControls!==false&&!!scope&&this.editorHosts.status(scope.file).writable&&!(await this.editorQueue.failed(id)).length&&!this.nativeFallbackThreads.has(id);
    const nativeView=this.config.nativeServerQueue===true?this.editorHosts?.serverQueueStatus?.(id):null,local=native.filter(q=>!this.nativeFallbackIds.has(q.clientUserMessageId)),external=result.data||[];
    // The verified native coordinator displays server entries before its local
    // composer entries. Keep that same group order once attachment is observed.
    const rows=nativeView?.observed?[...external,...local]:[...local,...external];
    const nativeDispatch=this.config.nativeQueuedDispatch===true&&nativeControls&&this.editorHosts.status(scope.file).nativeDispatchVersion===1;
    return { data:rows.map(q=>({ id:q.id,input:this.publicItem(id,{id:q.id,type:'userMessage',content:q.input}).content,clientUserMessageId:q.clientUserMessageId,...(q.source?{source:q.source}:{}),...(q.source==='editor'?{nativeControls,nativeDispatch,...(scope?{nativeRevision:scope.revision}:{})}:{}) })), nextCursor:result.nextCursor || null,...(nativeView?{nativeView}:{}),...(this.editorQueue?.errors.size?{error:'The native VS Code queue could not be refreshed. Its messages remain in VS Code.'}:{}) };
  }

  async create({ workspace, title, text, model }) {
    checkText(text);
    if(typeof workspace!=='string' || (title!=null && typeof title!=='string') || (model!=null && typeof model!=='string'))throw new HttpError(400,'Workspace, title and model must be text.');
    const cwd = this.config.workspaces.find(w => path.resolve(w).toLowerCase() === path.resolve(String(workspace || '')).toLowerCase());
    if (!cwd) throw new HttpError(400, 'Choose a configured workspace.');
    const started = await this.rpc.request('thread/start', {
      cwd, sandbox: 'workspace-write', approvalPolicy: 'on-request', historyMode: 'paginated',
      ...(model ? { model: String(model).slice(0, 100) } : {})
    });
    const id = started.thread.id;
    this.subscribed.set(id, this.rpc.epoch);
    try {
      if (title?.trim()) await this.rpc.request('thread/name/set', { threadId: id, name: title.trim().slice(0, 160) });
      const result = await this.rpc.request('turn/start', { threadId: id, input: textInput(text) });
      return { threadId: id, turnId: result.turn.id, status: result.turn.status };
    } catch (e) { e.threadId = id; throw e; }
  }

  async fallbackNative(id,row){
    return this.withQueue(id,()=>this.fallbackNativeLocked(id,row));
  }

  async reconcileNativeFallback(id,row,result){
    if(!['queued','already_delivered'].includes(result?.status)||!this.editorQueue||!this.editorHosts||this.config.nativeQueueControls===false)return;
    return this.withQueue(id,async()=>{
      if(this.disposed)return;
      const current=(await this.editorQueue.failed(id)).find(value=>value.id===row.id);
      if(!current)return;
      if(JSON.stringify(current)!==JSON.stringify(row))throw new HttpError(409,'The native message changed after handoff. Its edited copy was kept.','native_queue_conflict');
      const scope=await this.editorQueue.scope(id);
      if(!scope||!scope.ids.includes(row.id)||!this.editorHosts.status(scope.file).writable)return;
      const remove=()=>this.editorHosts.request(scope.file,'mutate',{threadId:id,expectedRevision:scope.revision,kind:'remove',id:row.id});
      if(this.journal){
        const requestId='native_cleanup_'+crypto.createHash('sha256').update(JSON.stringify([id,row.id,scope.revision])).digest('hex');
        await this.journal.run(requestId,'native-cleanup:'+id,{id:row.id,revision:scope.revision},remove,{surface:'native_queue_reconciliation'});
      }else await remove();
      await this.editorQueue.load(scope.file);
      this.emit('event',{method:'bridge/queueChanged',params:{threadId:id}});
    });
  }

  async fallbackNativeLocked(id,row){
    checkId(id);checkId(row.id);if(this.disposed)throw new HttpError(503,'The Bridge connection changed. Refresh before retrying.');
    const options=row.submissionOptions;
    const serverDefaults=options?.permissionSelection?.kind==='server-default'&&Object.keys(options.permissionSelection).length===1&&options.permissionProfileId==null;
    if(options?.shouldSendPermissionOverrides || options?.usePermissionSelection&&!serverDefaults)throw new HttpError(409,'Retry this message in VS Code to preserve its permission selection.');
    // Unknown rich context cannot silently disappear through a fallback.
    const context=row.context || {};
    for(const key of ['addedFiles','fileAttachments','pastedTextAttachments','uploadedFileAttachments','commentAttachments','mcpAppModelContextAttachments','selectedTextAttachments','chatGptConversationContexts','threadReferences','appshotContexts']){
      if(context[key]?.length)throw new HttpError(409,'This failed message has additional context. Retry it in VS Code to preserve that context.');
    }
    if(typeof row.text!=='string' || row.text.length>50000)throw new HttpError(400,'Unsupported native queued message.');
    const input=[...(row.text?[{type:'text',text:row.text,text_elements:[]}]:[])];
    for(const image of context.imageAttachments || []){
      if(typeof image.src!=='string' || !/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=\r\n]+$/.test(image.src))throw new HttpError(400,'A native photo is unavailable. Retry it in VS Code.');
      input.push({type:'image',url:image.src});
    }
    if(!input.length)throw new HttpError(400,'The native queued message is empty.');
    const existing=await this.rpc.request('thread/queue/list',{threadId:id,limit:100});
    const queued=existing.data.find(q=>q.clientUserMessageId===row.id);
    if(queued){this.waitingQueues.add(id);return {threadId:id,queuedId:queued.id,status:'queued'};}
    // Scan native user message identities before submitting a failed UI record.
    let cursor,pages=0;
    do{
      const page=await this.rpc.request('thread/turns/list',{threadId:id,limit:50,itemsView:'summary',sortDirection:'desc',...(cursor?{cursor}:{})});
      if(page.data.some(turn=>(turn.items || []).some(item=>item.type==='userMessage' && (item.clientId===row.id || item.clientUserMessageId===row.id))))return {threadId:id,status:'already_delivered'};
      cursor=page.nextCursor;if(++pages>100 && cursor)throw new HttpError(409,'Could not establish whether the native message was already delivered.');
    }while(cursor);
    // Re-check the native failure immediately before the single durable add.
    const current=(await this.editorQueue.failed(id)).find(q=>q.id===row.id);
    if(!current || JSON.stringify(current)!==JSON.stringify(row))throw new HttpError(409,'The native queue changed before fallback delivery.');
    try{await this.attach(id);}catch(error){if(error.code!=='other_owner')throw error;}
    if(row.submissionOptions?.collaborationMode?.mode==='plan' && this.settings.get(id)?.collaborationMode?.mode!=='plan')throw new HttpError(409,'Retry this message in VS Code to preserve its Plan mode.');
    if(this.disposed)throw new HttpError(503,'The Bridge connection changed. Refresh before retrying.');
    const result=await this.rpc.request('thread/queue/add',{threadId:id,input,clientUserMessageId:row.id,...(row.responsesapiClientMetadata?{responsesapiClientMetadata:row.responsesapiClientMetadata}:{})});
    this.waitingQueues.add(id);this.acceptedQueueThreads.add(id);this.nativeFallbackIds.add(row.id);
    this.emit('event',{method:'bridge/queueChanged',params:{threadId:id}});
    return {threadId:id,queuedId:result.queuedSubmission.id,status:'queued'};
  }

  async send(id, { text='', mode = 'auto', expectedTurnId, requestId, attachments=[] }) {
    checkId(id);
    const queueIntentVersion=this.queueIntentVersions.get(id)||0;
    if(typeof text!=='string')checkText(text);
    if(text.trim() || !Array.isArray(attachments) || !attachments.length)checkText(text);
    const input=await messageInput(text,attachments);
    if (!['auto', 'steer', 'start', 'queue'].includes(mode)) throw new HttpError(400, 'Invalid delivery mode.');
    if (mode === 'queue') {
      if(this.config.nativeQueueAdmission===true&&typeof this.editorHosts?.admitQueue==='function'){
        try{
          const result=await this.editorHosts.admitQueue({threadId:id,id:requestId,text,attachments});
          this.acceptedQueueThreads.add(id);
          if(!this.pausedQueues.has(id)||(this.queueIntentVersions.get(id)||0)===queueIntentVersion)this.resumeQueue(id);
          this.emit('event',{method:'bridge/queueChanged',params:{threadId:id}});
          return {threadId:id,queuedId:result.messageId,status:'queued',source:'native'};
        }catch(error){
          // These are known refusals before native admission. An uncertain
          // acknowledgement must remain in the journal and must never fall
          // through to a second submission via the app-server queue.
          if(!['native_queue_unsupported','native_queue_unavailable','native_queue_busy'].includes(error.code))throw error;
        }
      }
      // Explicit phone input may start a fallback; merely viewing never does.
      try{await this.attach(id);}catch(error){if(error.code!=='other_owner')throw error;}
      const result = await this.rpc.request('thread/queue/add', { threadId: id, input, clientUserMessageId: requestId });
      this.acceptedQueueThreads.add(id);
      this.emit('event', { method:'bridge/queueChanged',params:{threadId:id} });
      // Queue is accepted before attempting activation. A stopped or unloaded
      // chat can start its queued message; another app's writer is left alone.
      this.waitingQueues.add(id);
      // A Stop observed while this Queue was in flight keeps the work paused.
      if(!this.pausedQueues.has(id)||(this.queueIntentVersions.get(id)||0)===queueIntentVersion)this.resumeQueue(id);
      this.advanceQueue(id);
      // Queue acceptance is durable independently of native view attachment.
      // This only connects its existing native coordinator; it never resends.
      if(this.config.nativeServerQueue===true)this.editorHosts?.observeServerQueue?.(id).catch(()=>{});
      return { threadId: id, queuedId: result.queuedSubmission.id, status: 'queued' };
    }
    await this.attach(id);
    // The engine atomically checks expectedTurnId, including a turn switch in flight.
    const current = mode === 'steer' && expectedTurnId
      ? { id:checkId(expectedTurnId) } : await this.activeTurn(id);
    if (mode === 'steer' || (mode === 'auto' && current)) {
      if (!current) throw new HttpError(409, 'No response is running. Steer was not sent.', 'no_active_turn');
      if (expectedTurnId && current.id !== expectedTurnId) throw new HttpError(409, 'The active response changed. Refresh before sending this instruction.', 'turn_changed');
      const result = await this.rpc.request('turn/steer', { threadId: id, expectedTurnId: current.id, input, clientUserMessageId: requestId });
      return { threadId: id, turnId: result.turnId, status: 'steered' };
    }
    if (current) throw new HttpError(409, 'This chat is already running. Choose Steer or Queue.');
    const result = await this.rpc.request('turn/start', { threadId: id, input, clientUserMessageId: requestId });
    return { threadId: id, turnId: result.turn.id, status: result.turn.status };
  }

  withQueue(id, action) {
    const previous=this.queueOperations.get(id) || Promise.resolve();
    const next=previous.catch(()=>{}).then(action);
    this.queueOperations.set(id,next);
    return next.finally(()=>{if(this.queueOperations.get(id)===next)this.queueOperations.delete(id);});
  }

  dispose() {
    if(this.disposed)return;this.disposed=true;
    for(const [event,listener]of this.rpcListeners)this.rpc.off(event,listener);this.rpcListeners=[];
    this.savedQuestions.off('resolved',this.savedResolved);this.removeAllListeners();
    for(const id of this.queueTimers.keys())this.cancelQueueDeadline(id);this.waitingQueues.clear();this.acceptedQueueThreads.clear();
    for(const pending of this.answering.values())pending.reject(new HttpError(503,'Connection changed while sending the answer. Refresh before retrying.','delivery_unknown'));
  }
  queueCanAdvance(id) {return !this.disposed&&!this.recoveringQueues&&this.waitingQueues.has(id)&&!this.pausedQueues.has(id);}

  pauseQueue(id,turnId) {
    this.queueIntentVersions.set(id,(this.queueIntentVersions.get(id)||0)+1);
    this.waitingQueues.delete(id);this.pausedQueues.add(id);if(turnId)this.stoppedQueueTurns.set(id,turnId);this.cancelQueueDeadline(id);
  }
  resumeQueue(id) {
    this.queueIntentVersions.set(id,(this.queueIntentVersions.get(id)||0)+1);
    const paused=this.pausedQueues.delete(id);this.stoppedQueueTurns.delete(id);
    if(paused)this.emit('event',{method:'bridge/queueResumed',params:{threadId:id}});
  }

  cancelQueueDeadline(id) {
    clearTimeout(this.queueTimers.get(id)?.timer);
    this.queueTimers.delete(id);
  }

  advanceQueue(id) {
    this.withQueue(id,async()=>{
      if (!this.queueCanAdvance(id)) return;
      if (await this.activeTurn(id)) {this.cancelQueueDeadline(id);return;}
      const {data}=await this.rpc.request('thread/queue/list',{threadId:id,limit:1});
      if(!this.queueCanAdvance(id))return;
      if (!data.length) {this.waitingQueues.delete(id);this.acceptedQueueThreads.delete(id);this.nativeFallbackThreads.delete(id);this.cancelQueueDeadline(id);return;}
      if(this.nativeFallbackIds.has(data[0].clientUserMessageId) || this.nativeFallbackThreads.has(id)){
        this.cancelQueueDeadline(id);
        await this.rpc.request('thread/queue/start',{threadId:id,queuedSubmissionId:data[0].id});
        return;
      }
      if (this.queueTimers.get(id)?.queuedId===data[0].id) return;
      this.cancelQueueDeadline(id);
      // The native consumer gets a full idle minute before the Bridge helps.
      // Atomically start the existing submission so two clients cannot duplicate it.
      const queuedId=data[0].id;
      const timer=setTimeout(()=>{
        this.queueTimers.delete(id);
        this.withQueue(id,async()=>{
          if(!this.queueCanAdvance(id) || await this.activeTurn(id))return;
          const page=await this.rpc.request('thread/queue/list',{threadId:id,limit:1});
          if(!this.queueCanAdvance(id)||page.data[0]?.id!==queuedId)return;
          await this.rpc.request('thread/queue/start',{threadId:id,queuedSubmissionId:queuedId});
        }).catch(e=>this.emit('event',{method:'bridge/queueDeferred',params:{threadId:id,message:e.message}}));
      },this.queueIdleMs);
      timer.unref?.();
      this.queueTimers.set(id,{timer,queuedId});
    }).catch(()=>{});
  }

  recoverQueues(entries) {
    if(this.queueRecovery)return this.queueRecovery;
    this.recoveringQueues=true;
    const recovery=this.restoreQueues([...entries]).catch(error=>{for(const id of this.waitingQueues)this.pauseQueue(id);throw error;});
    this.queueRecovery=recovery.finally(()=>{
      this.recoveringQueues=false;this.queueRecovery=null;
      for(const id of this.waitingQueues)if(!this.pausedQueues.has(id))this.advanceQueue(id);
    });
    return this.queueRecovery;
  }

  async restoreQueues(entries) {
    // A web restart can drop the completion listener while Codex is still
    // running. Only resume observing queues this Bridge previously accepted.
    const intents=new Map();
    const ordered=entries.filter(entry=>entry.state==='complete').sort((a,b)=>String(a.requestedAt||a.at||'').localeCompare(String(b.requestedAt||b.at||'')));
    for(const entry of ordered){
      const match=/^(stop|send|queue|goal|resume-goal):([a-zA-Z0-9_-]{1,120})$/.exec(entry.operation||'');if(!match)continue;
      const [,operation,id]=match,status=entry.result?.status;
      if(operation==='stop'&&['stop_requested','goal_paused'].includes(status))intents.set(id,{paused:true,turnId:entry.result.turnId});
      else if(intents.has(id)&&((operation==='send'&&status==='queued')||(operation==='queue'&&status==='start')||status==='goal_resumed'))intents.set(id,{...intents.get(id),paused:false});
    }
    for(const [id,intent]of intents)if(intent.paused)this.pauseQueue(id,intent.turnId);else this.resumeQueue(id);
    const accepted=new Map();
    for (const {state,result} of entries) {
      if (state!=='complete' || result?.status!=='queued') continue;
      // Remember the explicit Bridge Queue even if its native owner reconnects
      // after the loaded-thread snapshot. This alone never starts a message;
      // a later authoritative new native turn can re-arm its idle observer.
      this.acceptedQueueThreads.add(result.threadId);
      const ids=accepted.get(result.threadId) || new Set();
      ids.add(result.queuedId);accepted.set(result.threadId,ids);
    }
    const nativeFailures=new Set(await this.editorQueue?.failedThreads?.()||[]);if(this.disposed)return;
    if (!accepted.size&&!nativeFailures.size) return;
    const inspected=new Set();
    const inspect=async(id,observeQueue)=>{
      const intentVersion=this.queueIntentVersions.get(id)||0;
      try{
        if(observeQueue){try{await this.attach(id);}catch(error){if(error.code==='other_owner')return;throw error;}}
        const {data}=await this.rpc.request('thread/turns/list',{threadId:id,limit:1,sortDirection:'desc',itemsView:'notLoaded'});
        if(this.disposed||(this.queueIntentVersions.get(id)||0)!==intentVersion)return;
        const latest=data[0],intent=intents.get(id),explicitResume=intent?.paused===false&&intent.turnId===latest?.id&&latest?.status==='interrupted';
        if(latest&&!['completed','inProgress'].includes(latest.status)&&!explicitResume){this.pauseQueue(id,latest.id);return;}
        if(intent?.paused&&intent.turnId&&latest?.id!==intent.turnId&&['completed','inProgress'].includes(latest?.status))this.resumeQueue(id);
        if(observeQueue&&!this.pausedQueues.has(id)){this.waitingQueues.add(id);this.advanceQueue(id);}
      }catch(error){this.pauseQueue(id);this.emit('event',{method:'bridge/queueDeferred',params:{threadId:id,message:'Could not verify the native queue state. Its messages remain paused.'}});}
    };
    let cursor;
    do {
      if(this.disposed)return;
      const page=await this.rpc.request('thread/loaded/list',{cursor,limit:100});
      for(const id of page.data){
        if(this.disposed)return;
        if(!accepted.has(id)&&!nativeFailures.has(id))continue;
        let observeQueue=false;
        if(accepted.has(id)){
          try{const queue=await this.rpc.request('thread/queue/list',{threadId:id,limit:50});observeQueue=queue.data.some(row=>accepted.get(id).has(row.id));}
          catch{this.pauseQueue(id);continue;}
        }
        if(!observeQueue&&!nativeFailures.has(id))continue;
        if(observeQueue)this.acceptedQueueThreads.add(id);
        if(observeQueue&&this.config.nativeServerQueue===true)this.editorHosts?.observeServerQueue?.(id).catch(()=>{});
        inspected.add(id);await inspect(id,observeQueue);
      }
      cursor=page.nextCursor;
    }while(cursor);
    // Native failure rows can outlive an editor window. Read their latest
    // saved turn passively; never attach a new writer merely to recover them.
    for(const id of new Set([...nativeFailures,...accepted.keys()]))if(!inspected.has(id)){
      if(this.disposed)return;
      let observeQueue=false;
      if(accepted.has(id)){
        try{const queue=await this.rpc.request('thread/queue/list',{threadId:id,limit:50});observeQueue=queue.data.some(row=>accepted.get(id).has(row.id));}
        catch{this.pauseQueue(id);continue;}
      }
      if(!observeQueue&&!nativeFailures.has(id))continue;
      // Native-owned queues may be absent from the shared loaded-thread list.
      // Verify their latest turn passively; no new writer is acquired here.
      await inspect(id,false);
      if(observeQueue&&!this.pausedQueues.has(id)){this.waitingQueues.add(id);this.advanceQueue(id);}
    }
  }

  async findQueued(id,queuedId) {
    let cursor;
    do {
      const page=await this.rpc.request('thread/queue/list',{threadId:id,limit:50,cursor});
      const item=page.data.find(q=>q.id===queuedId);
      if (item) return item;
      cursor=page.nextCursor;
    } while (cursor);
    throw new HttpError(409,'This message has already left the queue.');
  }

  async changeQueued(id,body) {
    checkId(id);
    if(typeof body.queuedId==='string'&&body.queuedId.startsWith('editor-'))return this.changeNativeQueued(id,body);
    if(body.action==='reorder')return this.withQueue(id,async()=>{
      if(!Number.isSafeInteger(body.position) || body.position<1)throw new HttpError(400,'Enter a positive queue position.');
      if(!Array.isArray(body.expectedOrder) || !body.expectedOrder.length || body.expectedOrder.length>2000 || new Set(body.expectedOrder).size!==body.expectedOrder.length)throw new HttpError(400,'A current queue order is required.');
      body.expectedOrder.forEach(checkId);checkId(body.queuedId);
      const rows=[];let cursor;
      do{const page=await this.rpc.request('thread/queue/list',{threadId:id,limit:100,...(cursor?{cursor}:{})});rows.push(...page.data);cursor=page.nextCursor;if(rows.length>2000)throw new HttpError(409,'This queue is too large to reorder here.');}while(cursor);
      const order=rows.map(q=>q.id);
      if(body.expectedOrder.some((value,index)=>order[index]!==value) || body.position>body.expectedOrder.length || !body.expectedOrder.includes(body.queuedId))throw new HttpError(409,'The queue changed. Check its current order and try again.');
      const from=order.indexOf(body.queuedId);order.splice(from,1);order.splice(body.position-1,0,body.queuedId);
      await this.rpc.request('thread/queue/reorder',{threadId:id,queuedSubmissionIds:order});
      this.cancelQueueDeadline(id);
      this.emit('event',{method:'bridge/queueChanged',params:{threadId:id}});
      if(this.waitingQueues.has(id))queueMicrotask(()=>this.advanceQueue(id));
      return {status:'reordered',queuedId:body.queuedId,position:body.position};
    });
    const queuedSubmissionId=checkId(body.queuedId), params={threadId:id,queuedSubmissionId};
    return this.withQueue(id,async()=>{
      if (body.action==='delete') {
        const {deleted}=await this.rpc.request('thread/queue/delete',params);
        if (!deleted) throw new HttpError(409,'This message has already left the queue.');
      } else if (body.action==='edit') {
        checkText(body.text);
        const {input}=await this.findQueued(id,queuedSubmissionId);
        if (input.length!==1 || input[0].type!=='text' || input[0].text_elements?.length || input[0].text!==body.expectedText) {
          throw new HttpError(409,'The queued message changed. Reopen it before editing.');
        }
        await this.rpc.request('thread/queue/update',{...params,input:textInput(body.text)});
      } else if (body.action==='start') {
        await this.attach(id);
        await this.rpc.request('thread/queue/start',params);
        this.waitingQueues.add(id);this.resumeQueue(id);
      } else if (body.action==='steer') {
        const expectedTurnId=checkId(body.expectedTurnId);
        await this.attach(id);
        const submission=await this.findQueued(id,queuedSubmissionId);
        // Use the same client message identity that Codex records on delivery.
        // A rejected steer leaves the user's pending instruction intact.
        await this.rpc.request('turn/steer',{threadId:id,expectedTurnId,input:submission.input,clientUserMessageId:submission.clientUserMessageId,
          ...(submission.responsesapiClientMetadata ? {responsesapiClientMetadata:submission.responsesapiClientMetadata} : {})});
        await this.rpc.request('thread/queue/delete',params);
      } else throw new HttpError(400,'Unknown queue action.');
      this.emit('event',{method:'bridge/queueChanged',params:{threadId:id}});
      return {status:body.action,queuedId:queuedSubmissionId};
    });
  }

  async changeNativeQueued(id,body){
    if(this.config.nativeQueueControls===false)throw new HttpError(409,'Native queue editing is disabled in this Bridge configuration.','native_queue_unsupported');
    if(!['edit','delete','reorder','start','steer'].includes(body.action))throw new HttpError(400,'Unknown native queue action.');
    const dispatch=['start','steer'].includes(body.action);
    if(dispatch&&this.config.nativeQueuedDispatch!==true)throw new HttpError(409,'Send this native queued message in VS Code.','native_queue_unsupported');
    if(typeof body.nativeRevision!=='string'||!/^[a-f0-9]{64}$/.test(body.nativeRevision))throw new HttpError(400,'A current native queue revision is required.');
    const rawId=checkId(body.queuedId.slice(7));
    return this.withQueue(id,async()=>{
      const scope=await this.editorQueue?.scope(id);
      if(!scope||!this.editorHosts?.status(scope.file).writable)throw new HttpError(409,'Native queue controls are unavailable.','native_queue_unavailable');
      if(scope.revision!==body.nativeRevision||!scope.ids.includes(rawId))throw new HttpError(409,'The queue changed in VS Code. Refresh before editing.','native_queue_conflict');
      if(this.nativeFallbackThreads.has(id)||scope.ids.some(value=>this.nativeFallbackIds.has(value))||(await this.editorQueue.failed(id)).length)throw new HttpError(409,'A native failure is being reconciled. Refresh before editing.','native_queue_busy');
      // Passive lookup verifies this local backend knows the thread. Never
      // resume it or request the primary editor's writer to change its queue.
      const {thread}=await this.rpc.request('thread/read',{threadId:id,includeTurns:false});
      if(thread?.id!==id)throw new HttpError(409,'The local chat could not be confirmed.');
      if(dispatch){
        const result=await this.editorHosts.request(scope.file,'dispatch',{threadId:id,id:rawId,expectedRevision:body.nativeRevision,action:body.action,...(body.action==='steer'?{expectedTurnId:checkId(body.expectedTurnId)}:{})});
        await this.editorQueue.load(scope.file);
        this.emit('event',{method:'bridge/queueChanged',params:{threadId:id}});
        return {status:body.action,queuedId:body.queuedId,turnId:result.turnId};
      }
      const params={threadId:id,expectedRevision:body.nativeRevision,kind:body.action==='delete'?'remove':body.action};
      if(body.action==='edit'){checkText(body.text);params.id=rawId;params.text=body.text;}
      else if(body.action==='delete')params.id=rawId;
      else{
        const order=scope.ids.map(value=>'editor-'+value);
        if(!Array.isArray(body.expectedOrder)||JSON.stringify(body.expectedOrder)!==JSON.stringify(order)||!Number.isSafeInteger(body.position)||body.position<1||body.position>order.length)throw new HttpError(409,'The native queue order changed. Refresh before moving it.','native_queue_conflict');
        params.order=[...scope.ids];params.order.splice(params.order.indexOf(rawId),1);params.order.splice(body.position-1,0,rawId);
      }
      const result=await this.editorHosts.request(scope.file,'mutate',params);
      await this.editorQueue.load(scope.file);
      this.emit('event',{method:'bridge/queueChanged',params:{threadId:id}});
      return {status:body.action,queuedId:body.queuedId,nativeRevision:result.revision};
    });
  }

  async stop(id, turnId) {
    checkId(id); if (turnId) checkId(turnId); await this.attach(id);
    const known = this.active.get(id);
    // A native turn notification already supplies the exact interrupt target.
    // The engine also checks turnId if a new turn wins the race to interrupt.
    const [{goal}, observedTurn] = await Promise.all([
      this.rpc.request('thread/goal/get',{threadId:id}),
      turnId && known?.id === turnId ? known : this.activeTurn(id)
    ]);
    if (turnId && turnId !== observedTurn?.id) throw new HttpError(409,'That response is no longer active. Refresh the chat.','turn_changed');
    const goalPaused = goal?.status === 'active';
    // Stop is an explicit user action. Pause the goal before interrupting, so
    // its next automatic continuation cannot immediately restart the work.
    if (goalPaused) await this.rpc.request('thread/goal/set', { threadId: id, status: 'paused', origin: 'user' });
    const current = goalPaused ? await this.activeTurn(id) : observedTurn;
    if (!current && goalPaused) {this.pauseQueue(id);return { threadId: id, status: 'goal_paused', goalPaused: true };}
    if (!current || (turnId && current.id !== turnId) || (!turnId && !goalPaused)) throw new HttpError(409, 'That response is no longer active. Refresh the chat.', 'turn_changed');
    this.pauseQueue(id,current.id);
    await this.rpc.request('turn/interrupt', { threadId: id, turnId: current.id });
    return { threadId: id, turnId: current.id, status: 'stop_requested', goalPaused };
  }

  async resumeGoal(id) {
    checkId(id); await this.attach(id);
    const { goal } = await this.rpc.request('thread/goal/get', { threadId: id });
    if (!goal || !['paused', 'blocked'].includes(goal.status)) throw new HttpError(409, 'This chat does not have a paused or blocked goal.');
    await this.rpc.request('thread/goal/set', { threadId: id, status: 'active', origin: 'user' });
    const current = await this.activeTurn(id);
    if (current) return { threadId: id, turnId: current.id, status: 'goal_resumed' };
    const result = await this.rpc.request('turn/start', {
      threadId: id,
      input: textInput('Resume work toward the existing active goal. Keep its full objective and verify completion before marking it complete.')
    });
    return { threadId: id, turnId: result.turn.id, status: 'goal_resumed' };
  }

  async goal(id,body) {
    checkId(id);
    await this.attach(id);
    if(body.action==='delete') {
      await this.rpc.request('thread/goal/clear',{threadId:id,origin:'user'});
    } else if(body.action==='resume')return this.resumeGoal(id);
    else if(body.action==='pause') {
      await this.rpc.request('thread/goal/set',{threadId:id,status:'paused',origin:'user'});
      const current=await this.activeTurn(id);
      if(current)await this.rpc.request('turn/interrupt',{threadId:id,turnId:current.id});
    } else if(body.action==='edit') {
      checkText(body.objective);
      if(body.tokenBudget!=null && (!Number.isSafeInteger(body.tokenBudget) || body.tokenBudget<1))throw new HttpError(400,'Enter a positive token budget.');
      await this.rpc.request('thread/goal/set',{threadId:id,objective:body.objective,origin:'user',...(body.tokenBudget!=null?{tokenBudget:body.tokenBudget}:{})});
    } else throw new HttpError(400,'Unknown goal action.');
    this.emit('event',{method:'bridge/goalChanged',params:{threadId:id}});
    return {threadId:id,status:body.action};
  }

  async setPlanMode(id,enabled) {
    checkId(id);if(typeof enabled!=='boolean')throw new HttpError(400,'Choose a plan mode.');
    await this.attach(id);
    const saved=this.settings.get(id);
    const mode={mode:enabled?'plan':'default',settings:{model:saved?.model || (await this.rpc.request('thread/read',{threadId:id,includeTurns:false})).thread.model || this.config.model || 'gpt-6.2-sol',reasoning_effort:null,developer_instructions:null}};
    await this.rpc.request('thread/settings/update',{threadId:id,collaborationMode:mode});
    this.settings.set(id,{...saved,collaborationMode:mode});
    this.emit('event',{method:'bridge/settingsChanged',params:{threadId:id}});
    return {planMode:enabled};
  }

  async archive(id) {
    checkId(id);
    await this.rpc.request('thread/archive',{threadId:id});
    this.cancelQueueDeadline(id);this.waitingQueues.delete(id);this.acceptedQueueThreads.delete(id);
    this.emit('event',{method:'bridge/threadsChanged',params:{}});
    return {threadId:id,status:'archived'};
  }

  async answer(id, body) {
    // A retry can reach a freshly recovered web process before its first
    // snapshot. Rehydrate the owning chat rather than dismissing its question.
    if(body.threadId&&!this.approvals.has(String(id)))await this.read(checkId(body.threadId));
    if (id.startsWith('saved_')) {
      const result = await this.savedQuestions.answer(id, body, (threadId,text) => this.send(threadId,{ text,mode:'queue',requestId:body.requestId }));
      this.emit('event', { method:'bridge/approval', params:{ threadId:result.threadId } });
      return result;
    }
    const request = this.approvals.get(String(id));
    if (!request) throw new HttpError(409, 'This question was already answered or is no longer pending.', 'request_resolved');
    if(body.threadId&&request.params?.threadId!==body.threadId)throw new HttpError(400,'This question belongs to a different chat.');
    if (request.status !== 'pending') throw new HttpError(409, 'An answer was already sent. Waiting for Codex to confirm it; refresh before trying again.', 'delivery_unknown');
    let response;
    if (['item/commandExecution/requestApproval', 'item/fileChange/requestApproval'].includes(request.method)) {
      if (!approvalChoices(request.params).some(choice=>choice.decision===body.decision)) throw new HttpError(400, 'Choose an available approval response.');
      response = { decision: body.decision };
    } else if(request.method==='item/permissions/requestApproval'){
      if(!['accept','decline'].includes(body.decision)||body.scope&&body.scope!=='turn'||body.permissions!==undefined)throw new HttpError(400,'Choose Allow for this turn or Decline.');
      const review=reviewPermissions(request.params.permissions);
      if(body.decision==='accept'&&!review.supported)throw new HttpError(409,'Review this permission format in the originating Codex app. Decline remains available here.');
      response={permissions:body.decision==='accept'?structuredClone(review.grant):{},scope:'turn'};
    } else if (request.method === 'item/tool/requestUserInput') {
      response = { answers: validateQuestionAnswers(request.params.questions || [],body) };
    } else throw new HttpError(409, 'This tool request must be handled in its originating IDE client.');
    request.status = 'sending';
    // A successful WebSocket write only confirms transport delivery. Keep the
    // card until the backend closes the request, including answers from VS Code.
    let timer;
    const confirmed = new Promise((resolve, reject) => {
      this.answering.set(id, { resolve, reject });
      timer = setTimeout(() => reject(new HttpError(504, 'Answer sent, but confirmation has not arrived. Check the chat before trying again.', 'delivery_unknown')), 15000);
    });
    // Attach the rejection handler before writing: disconnect can race the write.
    const outcome = confirmed.finally(() => { clearTimeout(timer); this.answering.delete(id); });
    const epoch = this.rpc.epoch;
    Promise.resolve().then(() => {
      if (this.approvals.get(id) !== request || this.rpc.epoch !== epoch) return;
      return this.rpc.respond(request.rpcId, response);
    }).catch(e => this.answering.get(id)?.reject(e));
    this.emit('event', { method:'bridge/approval', params:{ threadId:request.params?.threadId } });
    try { return await outcome; }
    catch (e) { request.status = 'unknown'; throw e; }
  }
}

import {EventEmitter} from 'node:events';
import {watch} from 'node:fs';
import path from 'node:path';

const actionable=request=>!['queued','sending'].includes(request.status);
export class AttentionIndex extends EventEmitter{
  constructor({service,watchFile=watch}){super();this.service=service;this.watchFile=watchFile;this.watchers=new Map();this.data=[];this.dirty=true;this.closed=false;}
  invalidate(){this.dirty=true;if(this.closed||this.timer)return;this.timer=setTimeout(()=>{this.timer=null;this.read().catch(()=>this.emit('unavailable'));},50);this.timer.unref?.();}
  snapshot(){if(this.dirty&&!this.busy)this.invalidate();return {data:structuredClone(this.data),incomplete:Boolean(this.incomplete||this.dirty||this.busy),loading:Boolean(this.dirty||this.busy)};}
  async read(){
    if(this.closed)return {data:[]};if(this.busy){await this.busy;if(this.dirty)return this.read();return {data:this.data,incomplete:this.incomplete};}
    if(!this.dirty)return {data:this.data,incomplete:this.incomplete};this.dirty=false;
    this.busy=this.refresh().catch(error=>{this.dirty=true;throw error;}).finally(()=>{this.busy=null;});await this.busy;return {data:this.data,incomplete:this.incomplete};
  }
  async refresh(){
    const service=this.service();if(!service||service.disposed){this.dirty=true;throw Error('Codex is reconnecting.');}
    const ids=new Set([...service.approvals.values()].map(request=>request.params?.threadId).filter(Boolean));
    let incomplete=false;const hub=service.rpc.hub;
    if(hub?.owners)await Promise.all([...hub.owners.values()].map(async owner=>{
      try{const page=await hub.request(owner,'thread/loaded/list',{limit:100},10000);for(const id of page.data||[])ids.add(id);if(page.nextCursor)incomplete=true;}
      catch{incomplete=true;}
    }));
    else for(const id of hub?.routes.keys()||[])ids.add(id);
    for(const [id,file]of service.savedQuestions.files)if(file.calls?.size)ids.add(id);
    const loaded=await service.rpc.request('thread/loaded/list',{limit:100});for(const id of loaded.data||[])ids.add(id);
    const groups=[];incomplete ||= Boolean(loaded.nextCursor);
    const candidates=[...ids].slice(0,100);if(ids.size>100)incomplete=true;
    for(let start=0;start<candidates.length;start+=4)await Promise.all(candidates.slice(start,start+4).map(async id=>{
      try{
        const {thread}=await service.rpc.request('thread/read',{threadId:id,includeTurns:false});
        if(thread?.archived)return;
        let saved=[];
        try{saved=await service.savedQuestions.read(thread);this.watch(thread,saved);}catch{incomplete=true;}
        const requests=[...service.approvalViews(id),...saved].filter(actionable);
        const unique=new Map(requests.map(request=>[request.id,request]));
        if(unique.size)groups.push({threadId:id,title:thread.name||thread.preview?.slice(0,100)||'Local chat',requests:[...unique.values()].map(request=>({id:request.id,status:request.status||'pending',question:request.method==='item/tool/requestUserInput',label:request.params?.questions?.[0]?.question?.slice(0,200)||request.params?.reason?.slice(0,200)||'Codex needs your approval'}))});
      }catch(error){if(!/thread not found|archived/i.test(error.message))incomplete=true;}
    }));
    if(service!==this.service()||service.disposed)throw Error('Codex is reconnecting.');
    for(const [id,entry]of this.watchers)if(!ids.has(id)){entry.watcher.close();this.watchers.delete(id);}
    groups.sort((a,b)=>a.threadId.localeCompare(b.threadId));
    const result={data:groups,incomplete};
    if(JSON.stringify(result)!==this.signature){this.signature=JSON.stringify(result);this.data=groups;this.incomplete=incomplete;this.emit('changed',result);}
  }
  watch(thread,saved){
    if(!thread.path?.endsWith('.jsonl')||this.closed)return;
    if(this.watchers.get(thread.id)?.file===thread.path){this.watchers.get(thread.id).signature=JSON.stringify(saved);return;}
    this.watchers.get(thread.id)?.watcher.close();
    try{
      const entry={file:thread.path,signature:JSON.stringify(saved)};
      const changed=()=>{
        entry.dirty=true;if(entry.busy)return;
        entry.busy=(async()=>{while(entry.dirty&&!this.closed){entry.dirty=false;const service=this.service();if(!service||service.disposed)return;const pending=await service.savedQuestions.read(thread),signature=JSON.stringify(pending);if(signature!==entry.signature){entry.signature=signature;this.invalidate();}}})().catch(()=>this.emit('unavailable')).finally(()=>{entry.busy=null;});
      };
      const watcher=this.watchFile(path.dirname(thread.path),{persistent:false},(_event,name)=>{if(name===null||String(name)===path.basename(thread.path))changed();});
      entry.watcher=watcher;watcher.on('error',()=>{watcher.close();this.watchers.delete(thread.id);this.invalidate();});this.watchers.set(thread.id,entry);
    }catch{this.incomplete=true;}
  }
  close(){this.closed=true;clearTimeout(this.timer);for(const {watcher}of this.watchers.values())watcher.close();this.watchers.clear();}
}

import fs from 'node:fs/promises';
import {watch,readdirSync} from 'node:fs';
import path from 'node:path';
import {EventEmitter} from 'node:events';

// Codex's composer queue is distinct from app-server's external input queue.
// Mirror public submissions without writing native storage. Confirmed failures
// can be handed to the app-server queue by NativeQueueFallback.
export class EditorQueue extends EventEmitter {
  constructor(files=[]){
    super();this.files=new Map();this.raw=new Map();this.watchers=[];this.pending=new Map();this.errors=new Map();this.closed=false;
    this.ready=Promise.allSettled(files.map(async file=>{
      try{
        const watcher=watch(path.dirname(file),{persistent:false},(_event,name)=>{
          if(String(name)===path.basename(file))this.load(file).catch(()=>{});
        });watcher.on('error',()=>{});this.watchers.push(watcher);
      }catch{}
      await this.load(file);
    }));
  }
  async load(file){
    const previous=this.pending.get(file) || Promise.resolve();
    const task=previous.catch(()=>{}).then(async()=>{
      let data;
      try{data=JSON.parse(await fs.readFile(file,'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;data={};}
      if(!data || typeof data!=='object' || Array.isArray(data))throw Error('Unsupported native composer queue format');
      const before=this.files.get(file) || new Map(),next=new Map();
      for(const [threadId,rows]of Object.entries(data)){
        if(!/^[\w-]{1,120}$/.test(threadId) || !Array.isArray(rows))continue;
        if(rows.some(q=>!q || typeof q.id!=='string' || typeof q.text!=='string'))throw Error('Unsupported native composer queue item format');
        const items=rows.filter(q=>typeof q.id==='string' && typeof q.text==='string').map(q=>({
          id:'editor-'+q.id,clientUserMessageId:q.id,source:'editor',createdAt:q.createdAt,
          input:[...(q.text?[{type:'text',text:q.text}]:[]),...(q.context?.imageAttachments || []).filter(i=>typeof i.src==='string' && /^data:image\//.test(i.src)).map(i=>({type:'image',url:i.src}))]
        }));
        if(items.length)next.set(threadId,items);
      }
      this.files.set(file,next);
      this.raw.set(file,data);
      this.errors.delete(file);
      if(!this.closed)for(const id of new Set([...before.keys(),...next.keys()]))this.emit('changed',id);
    });this.pending.set(file,task);
    try{await task;}catch(error){this.errors.set(file,error.message);throw error;}finally{if(this.pending.get(file)===task)this.pending.delete(file);}
  }
  async read(id){await this.ready;return [...this.files.values()].flatMap(f=>f.get(id) || []);}
  async failed(id){await this.ready;return [...this.raw.values()].flatMap(data=>data[id] || []).filter(q=>typeof q.pausedReason==='string' && q.pausedReason.trim());}
  async failedThreads(){await this.ready;return [...new Set([...this.raw.values()].flatMap(data=>Object.entries(data).filter(([,rows])=>Array.isArray(rows)&&rows.some(q=>q.pausedReason)).map(([id])=>id)))];}
  close(){this.closed=true;for(const watcher of this.watchers)watcher.close();this.watchers=[];}
}

export function defaultEditorQueues(userRoot=process.env.APPDATA?path.join(process.env.APPDATA,'Code/User'):null){
  if(!userRoot)return [];
  const roots=[userRoot],profiles=path.join(userRoot,'profiles');
  try{for(const entry of readdirSync(profiles,{withFileTypes:true}))if(entry.isDirectory())roots.push(path.join(profiles,entry.name));}catch{}
  return roots.map(root=>path.join(root,'globalStorage/openai.chatgpt/queued-follow-ups.json'));
}

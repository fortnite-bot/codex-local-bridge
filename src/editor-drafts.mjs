import fs from 'node:fs';
import path from 'node:path';
import {EventEmitter} from 'node:events';
import {DatabaseSync} from 'node:sqlite';

export function extractDrafts(state){
  const atoms=state?.['persisted-atom-state'];if(!atoms || typeof atoms!=='object')return new Map();
  const result=new Map();
  const keys=Object.keys(atoms).filter(k=>/^composer-prompt-drafts-v\d+$/.test(k)).sort((a,b)=>Number(a.match(/\d+$/)[0])-Number(b.match(/\d+$/)[0]));
  for(const key of keys.slice(-1)){
    const records=atoms[key];if(!records || typeof records!=='object'||Array.isArray(records))continue;
    for(const [name,value] of Object.entries(records)){
      const match=/^local:([\w-]{1,120})$/.exec(name);if(!match)continue;
      const prompt=typeof value==='string'?value:value?.prompt;
      let rich=false,count=0;
      function text(node,depth=0){
        if(++count>10000||depth>32)throw Error('Unsupported draft structure');
        if(!node || typeof node!=='object')return '';
        if(node.type==='text')return typeof node.text==='string'?node.text:'';
        if(node.type==='hardBreak')return '\n';
        if(!['doc','paragraph','heading','codeBlock','blockquote','bulletList','orderedList','listItem'].includes(node.type))rich=true;
        if(node.content!=null&&!Array.isArray(node.content))throw Error('Unsupported draft content');
        const content=(node.content||[]).map(child=>text(child,depth+1));
        return content.join(['doc','bulletList','orderedList'].includes(node.type)?'\n':'');
      }
      let content;
      try{content=typeof prompt==='string'?prompt:prompt?.document?text(prompt.document):null;}catch{continue;}
      if(typeof content!=='string'||content.length>50000)continue;
      if(content.trim())result.set(match[1],{text:content,hasRichContext:rich,source:'vscode',readOnly:true});else result.delete(match[1]);
    }
  }
  return result;
}

// Read-only compatibility adapter. It never writes VS Code's database or
// injects code into a webview. Unsupported native storage formats yield no draft.
export class EditorDrafts extends EventEmitter{
  constructor({userRoot=process.env.APPDATA?path.join(process.env.APPDATA,'Code/User'):null,files=[]}={}){
    super();this.userRoot=userRoot;this.files=new Map();this.watchers=new Map();this.timers=new Map();this.closed=false;
    this.discover(files);
  }
  watchDirectory(directory,callback){
    if(this.watchers.has(directory)||!fs.existsSync(directory))return;
    try{const watcher=fs.watch(directory,{persistent:false},(_event,name)=>callback(String(name)));watcher.on('error',()=>{watcher.close();this.watchers.delete(directory);});this.watchers.set(directory,watcher);}catch{}
  }
  discover(extra=[]){
    const files=[...extra];
    if(this.userRoot){
      files.push(path.join(this.userRoot,'globalStorage/state.vscdb'));
      const profiles=path.join(this.userRoot,'profiles');
      try{for(const entry of fs.readdirSync(profiles,{withFileTypes:true}))if(entry.isDirectory())files.push(path.join(profiles,entry.name,'globalStorage/state.vscdb'));}catch{}
      this.watchDirectory(profiles,()=>this.discover());
      this.watchDirectory(this.userRoot,name=>{if(name==='profiles'||name==='globalStorage')this.discover();});
    }
    for(const file of files){
      this.watchDirectory(path.dirname(file),name=>{
        if(!/^state\.vscdb(?:-wal|-shm)?$/.test(name))return;
        clearTimeout(this.timers.get(file));const timer=setTimeout(()=>{this.timers.delete(file);this.load(file);},40);timer.unref();this.timers.set(file,timer);
      });
      if(!this.files.has(file))this.load(file);
    }
  }
  load(file){
    if(this.closed||!fs.existsSync(file))return;
    let db;
    try{
      db=new DatabaseSync(file,{readOnly:true});
      const row=db.prepare('SELECT value FROM ItemTable WHERE key = ?').get('openai.chatgpt');
      const next=extractDrafts(row?JSON.parse(String(row.value)):{}),previous=this.files.get(file)?.drafts||new Map();
      this.files.set(file,{drafts:next,modified:fs.statSync(file).mtimeMs});
      for(const id of new Set([...previous.keys(),...next.keys()]))if(JSON.stringify(previous.get(id))!==JSON.stringify(next.get(id)))this.emit('changed',id);
    }catch{ /* Keep the last readable snapshot during an atomic native save. */ }
    finally{db?.close();}
  }
  read(id){return [...this.files.values()].sort((a,b)=>b.modified-a.modified).map(f=>f.drafts.get(id)).find(Boolean)||null;}
  close(){this.closed=true;for(const watcher of this.watchers.values())watcher.close();for(const timer of this.timers.values())clearTimeout(timer);this.watchers.clear();this.timers.clear();}
}

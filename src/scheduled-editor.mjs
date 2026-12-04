import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {checkId} from './service.mjs';
import {ROOT} from './config.mjs';
import {readProtectedFile,writeProtectedFile} from './protected-storage.mjs';

export function findScheduledEditor(env=process.env) {
  const roots=[env.LOCALAPPDATA&&path.join(env.LOCALAPPDATA,'Programs','Microsoft VS Code'),env.ProgramFiles&&path.join(env.ProgramFiles,'Microsoft VS Code')];
  for(const entry of (env.PATH||'').split(path.delimiter))if(entry&&fs.existsSync(path.join(entry,'code.cmd')))roots.push(path.dirname(entry));
  for(const root of roots.filter(Boolean)){
    const executable=path.join(root,'Code.exe'),command=path.join(root,'bin','code.cmd');
    if(!fs.existsSync(executable)||!fs.existsSync(command))continue;
    // VS Code can put its CLI in a versioned directory. Follow its own launcher,
    // without executing batch contents or baking a particular version into us.
    const match=fs.readFileSync(command,'utf8').match(/"%~dp0([^"\r\n]*resources[\\/]app[\\/]out[\\/]cli\.js)"/i);
    const cli=match&&path.resolve(root,'bin',match[1]);
    if(!cli||!fs.existsSync(cli))continue;
    const relative=path.relative(fs.realpathSync(root),fs.realpathSync(cli));
    if(relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative))continue;
    return {executable,cli};
  }
  throw Error('VS Code could not be found. Open the installed Microsoft VS Code and check the Bridge editor connection.');
}

export function scheduledEditorEnv(env=process.env) {
  const clean={...env};
  for(const key of Object.keys(clean))if(key.startsWith('VSCODE_')||['ELECTRON_RUN_AS_NODE','NODE_OPTIONS','NODE_INSPECT_RESUME_ON_START'].includes(key))delete clean[key];
  // This is the same Node-mode CLI entry used by code.cmd. The official CLI
  // launches the GUI; the helper console stays hidden.
  clean.ELECTRON_RUN_AS_NODE='1';
  return clean;
}

export class ScheduledEditor {
  constructor({file,cipher,hasOwner,workspace,launch,running,now=Date.now,find=findScheduledEditor}){
    Object.assign(this,{file,cipher,hasOwner,workspace,launch,running,now,find});this.inflight=new Map();this.launchTail=Promise.resolve();this.state={version:1,windows:{},threads:{}};
    try{const saved=JSON.parse(readProtectedFile(file,cipher));if(saved.version===1&&saved.windows&&saved.threads)this.state=saved;}catch(error){if(cipher&&error.code!=='ENOENT')throw error;}
  }
  save(){writeProtectedFile(this.file,JSON.stringify(this.state),this.cipher);}
  async prepare(job){
    checkId(job.threadId);
    if(this.hasOwner(job.threadId))return;
    if(this.inflight.has(job.threadId))return this.inflight.get(job.threadId);
    const preparing=this.launchTail.then(()=>this.open(job)).finally(()=>this.inflight.delete(job.threadId));this.launchTail=preparing.catch(()=>{});this.inflight.set(job.threadId,preparing);return preparing;
  }
  async open(job){
    const folder=await this.workspace(job.threadId);
    if(typeof folder!=='string'||!path.isAbsolute(folder)||!fs.statSync(folder).isDirectory())throw Error('The scheduled chat workspace is unavailable. Open it in VS Code.');
    if(this.hasOwner(job.threadId))return;
    const key=crypto.createHash('sha256').update(process.platform==='win32'?folder.toLowerCase():folder).digest('hex');
    const editor=this.find(),url='vscode://openai.chatgpt/local/'+job.threadId;
    const running=this.running||((executable)=>promisify(execFile)(path.join(process.env.SystemRoot||'C:\\Windows','System32/WindowsPowerShell/v1.0/powershell.exe'),['-NoProfile','-NonInteractive','-File',path.join(ROOT,'scripts/Test-Scheduled-Editor.ps1'),'-EditorExecutable',executable],{windowsHide:true,timeout:10000}).then(result=>JSON.parse(result.stdout).running===true));
    const isRunning=await running(editor.executable);
    const previous=this.state.threads[job.threadId];
    if(isRunning&&previous&&this.now()-previous.at<60000)return;
    const start=this.launch||((command,args)=>promisify(execFile)(command,args,{windowsHide:true,env:scheduledEditorEnv(),timeout:15000,maxBuffer:1024*1024}));
    // VS Code handles --open-url separately from folder arguments. Send the
    // folder request first, then the URI, after the official CLI acknowledges it.
    if(!isRunning)await start(editor.executable,[editor.cli,'--new-window','--folder-uri',pathToFileURL(folder).href]);
    await start(editor.executable,[editor.cli,'--open-url',url]);
    this.state.windows[key]={at:this.now()};
    this.state.threads[job.threadId]={at:this.now(),workspace:key};
    this.save();
  }
}

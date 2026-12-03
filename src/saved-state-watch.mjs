import {watch} from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Foreign app-servers do not broadcast queue/goal notifications to our RPC
// connection. Observe commits, then read through Codex's API. Never open or
// modify its databases, and discover versioned database names dynamically.
export function watchSavedState(streams, {home=process.env.CODEX_HOME || path.join(os.homedir(),'.codex'), watchDirectory=watch}={}) {
  let watcher, retry, closed=false;
  const connect=()=>{
    if(closed)return;
    try {
      watcher=watchDirectory(home,{persistent:false},(_event,name)=>{
        const file=String(name || '');
        const queue=/^queue_\d+\.sqlite(?:-wal)?$/.test(file);
        const goal=/^goals_\d+\.sqlite(?:-wal)?$/.test(file);
        if(!queue && !goal)return;
        for(const [id,w] of streams.watches){
          if(w.latest?.params.detail.controlled)continue;
          if(queue)streams.queueChanged(id);
          if(goal)streams.invalidate(id,0);
        }
      });
      watcher.on('error',()=>{watcher.close();watcher=null;schedule();});
    }catch{schedule();}
  };
  const schedule=()=>{clearTimeout(retry);if(!closed){retry=setTimeout(connect,5000);retry.unref();}};
  connect();
  return ()=>{closed=true;clearTimeout(retry);watcher?.close();};
}

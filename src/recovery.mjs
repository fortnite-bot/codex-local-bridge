import {setTimeout as sleep} from 'node:timers/promises';

// Reconnects to a live engine; connectBackend alone decides when a dead engine
// may be replaced. No turn, instruction or uncertain action is replayed here.
export function recoverBackend({connect,connected,disconnected,error,retryMs=2000}) {
  const abort=new AbortController();let current;
  const done=(async()=>{
    while(!abort.signal.aborted){
      try{
        current=await connect();
        if(abort.signal.aborted){current.rpc.close();break;}
        const closed=new Promise(resolve=>{current.rpc.once('disconnected',resolve);if(!current.rpc.ready)resolve();});
        await connected(current);await closed;
        if(!abort.signal.aborted)disconnected?.();
      }catch(e){if(!abort.signal.aborted)error?.(e);}
      current?.rpc.close();current=null;
      try{await sleep(retryMs,undefined,{signal:abort.signal});}catch{}
    }
  })();
  return {done,stop(){abort.abort();current?.rpc.close();}};
}

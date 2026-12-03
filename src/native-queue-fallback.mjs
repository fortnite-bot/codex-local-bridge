import crypto from 'node:crypto';

// Failure notifications come from native storage changes, never an interval.
// Journal uncertainty is intentional: a lost acknowledgement must not resend.
export class NativeQueueFallback {
  constructor({editorQueue,journal,service,onError=()=>{}}){Object.assign(this,{editorQueue,journal,service,onError});this.pending=new Map();this.accepted=new Set();}
  async recover(){for(const id of await this.editorQueue.failedThreads())await this.changed(id);}
  changed(id){
    if(this.pending.has(id))return this.pending.get(id);
    const task=this.deliver(id).catch(error=>this.onError(id,error)).finally(()=>this.pending.delete(id));
    this.pending.set(id,task);return task;
  }
  async deliver(id){
    const service=this.service();if(!service)return;
    for(const row of await this.editorQueue.failed(id)){
      const requestId='native_fallback_'+crypto.createHash('sha256').update(JSON.stringify([id,row.id])).digest('hex');
      const signature=crypto.createHash('sha256').update(JSON.stringify(row)).digest('hex');
      const previous=this.journal.entries.get(requestId);
      if(previous?.state==='complete'){this.accepted.add(row.id);service.nativeFallbackIds.add(row.id);if(previous.result?.status==='queued')service.nativeFallbackThreads.add(id);continue;}
      if(previous)continue;
      const result=await this.journal.run(requestId,'native-fallback:'+id,{signature},()=>service.fallbackNative(id,row),{surface:'native_queue_failure'});
      this.accepted.add(row.id);service.nativeFallbackIds.add(row.id);
      if(result.status==='queued'){service.nativeFallbackThreads.add(id);service.advanceQueue(id);}
    }
  }
}

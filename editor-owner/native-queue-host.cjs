const path=require('node:path'),crypto=require('node:crypto'),{Session}=require('node:inspector');
const {applyQueueOperation}=require('./queue-operations.cjs');
const error=(message,code='native_queue_unsupported',status=409)=>Object.assign(new Error(message),{code,status});
const validId=value=>typeof value==='string'&&/^[a-zA-Z0-9_-]{1,120}$/.test(value)&&!['__proto__','constructor','prototype'].includes(value);
const revision=json=>crypto.createHash('sha256').update(json).digest('hex');

// Inspector is connected only to this extension host, never to an external
// process or listening port. All evaluated functions are trusted static code;
// operation data travels as protocol arguments and cannot become source code.
class NativeQueueHost {
  constructor({queuePath,SessionClass=Session,timeoutMs=30000}){
    if(typeof queuePath!=='string'||!path.isAbsolute(queuePath)||path.basename(queuePath)!=='queued-follow-ups.json')throw error('Invalid native queue profile.');
    this.queuePath=path.resolve(queuePath).replaceAll('\\','/').toLowerCase();this.SessionClass=SessionClass;this.timeoutMs=timeoutMs;
  }
  async withNative(callback){
    const session=new this.SessionClass(),group='bridge-queue-'+crypto.randomUUID();let connected=false;
    const post=(method,params={},mutating=false)=>new Promise((resolve,reject)=>{
      let settled=false;
      const timer=setTimeout(()=>{if(!settled){settled=true;reject(error(mutating?'Queue change could not be confirmed. Refresh before retrying.':'The native queue connection timed out.',mutating?'delivery_unknown':'native_queue_unavailable',503));}},this.timeoutMs);timer.unref();
      try{session.post(method,params,(failure,result)=>{
        if(settled)return;settled=true;clearTimeout(timer);
        if(failure||result?.exceptionDetails)reject(error(mutating?'Queue change could not be confirmed. Refresh before retrying.':'This native queue interface is unavailable.',mutating?'delivery_unknown':'native_queue_unsupported',mutating?502:409));else resolve(result);
      });}catch(failure){if(!settled){settled=true;clearTimeout(timer);reject(error('This native queue interface is unavailable.'));}}
    });
    const call=async(objectId,fn,args=[],{byValue=true,mutating=false}={})=>{
      const response=await post('Runtime.callFunctionOn',{objectId,functionDeclaration:typeof fn==='string'?fn:fn.toString(),arguments:args,objectGroup:group,awaitPromise:true,returnByValue:byValue},mutating);
      return response.result;
    };
    try{
      try{session.connect();connected=true;}catch{throw error('The native queue interface is unavailable in this extension host.');}
      const {result:prototype}=await post('Runtime.evaluate',{expression:'Function.prototype',objectGroup:group});
      const {objects:functions}=await post('Runtime.queryObjects',{prototypeObjectId:prototype.objectId,objectGroup:group});
      const unique=async objects=>{
        const count=await call(objects.objectId,function(){return this.length;});
        if(count.value!==1)throw error('The native queue interface is missing or ambiguous.');
        return call(objects.objectId,function(){return this[0];},[],{byValue:false});
      };
      const instances=async methods=>{
        const prototypes=await call(functions.objectId,function(methods){return this.map(fn=>Object.getOwnPropertyDescriptor(fn,'prototype')?.value).filter(proto=>proto&&methods.every(name=>typeof Object.getOwnPropertyDescriptor(proto,name)?.value==='function'));},[{value:methods}],{byValue:false});
        const prototype=await unique(prototypes);
        return (await post('Runtime.queryObjects',{prototypeObjectId:prototype.objectId,objectGroup:group})).objects;
      };
      const storages=await instances(['getStored','update','enqueueUpdate']);
      await unique(storages); // Multiple live native stores cannot be safely associated with one manager.
      const matching=await call(storages.objectId,function(expected){return this.filter(value=>{const p=Object.getOwnPropertyDescriptor(value,'queuedFollowUpsPath')?.value;return typeof p==='string'&&p.replaceAll('\\','/').toLowerCase()===expected;});},[{value:this.queuePath}],{byValue:false});
      const storage=await unique(matching),providers=await instances(['getUserSavedConfiguration','sendInternalAppServerRequest','createMessageGenerationClient']);
      const provider=await unique(await call(providers.objectId,function(storage){return this.filter(value=>Object.getOwnPropertyDescriptor(value,'globalState')?.value===storage&&typeof value.queuedSendLocksService?.acquire==='function'&&typeof value.queuedSendLocksService?.release==='function');},[{objectId:storage.objectId}],{byValue:false}));
      const managers=await instances(['assertActive','sendFollowUpMessage','addQueuedMessageExecutionListener']);
      const manager=await unique(await call(managers.objectId,function(){return this.filter(value=>value.hostId==='local'&&value.disposed===false&&typeof value.storage?.loadQueuedFollowUps==='function'&&typeof value.storage?.updateQueuedFollowUps==='function'&&typeof value.turnCoordinator?.deferAutomaticTurns==='function');},[],{byValue:false}));
      return await callback({call,storage,provider,manager});
    }finally{
      if(connected){try{await post('Runtime.releaseObjectGroup',{objectGroup:group});}catch{}finally{try{session.disconnect();}catch{}}}
    }
  }
  async readRows(native,threadId){
    const result=await native.call(native.storage.objectId,async function(threadId){
      const state=(await this.getStored('queued-follow-ups'))??{};
      if(typeof state!=='object'||Array.isArray(state))throw Error('Unsupported native queue');
      const rows=Object.hasOwn(state,threadId)?state[threadId]:[];
      if(!Array.isArray(rows)||rows.length>1000)throw Error('Unsupported native queue');
      return JSON.stringify(rows);
    },[{value:threadId}]);
    if(typeof result.value!=='string'||result.value.length>64*1024*1024)throw error('The native queue is too large or unavailable.');
    return result.value;
  }
  async snapshot(threadId){
    if(!validId(threadId))throw error('Invalid chat ID.','invalid_native_queue_operation',400);
    return this.withNative(async native=>{const json=await this.readRows(native,threadId),rows=JSON.parse(json);if(rows.some(row=>!row||!validId(row.id)||typeof row.text!=='string')||new Set(rows.map(row=>row.id)).size!==rows.length)throw error('The native queue format changed.');return {revision:revision(json),ids:rows.map(row=>row.id),count:rows.length};});
  }
  async mutate(request){
    if(!request||typeof request!=='object'||Array.isArray(request)||!validId(request.threadId)||typeof request.expectedRevision!=='string'||!/^[a-f0-9]{64}$/.test(request.expectedRevision)||Object.keys(request).some(key=>!['threadId','expectedRevision','kind','id','text','order'].includes(key)))throw error('Invalid native queue operation.','invalid_native_queue_operation',400);
    return this.withNative(async native=>{
      const json=await this.readRows(native,request.threadId);
      if(revision(json)!==request.expectedRevision)throw error('The queue changed in VS Code. Refresh it before editing.','native_queue_conflict');
      const {expectedRevision,...operation}=request;operation.expectedJson=json;
      const preview=applyQueueOperation({[request.threadId]:JSON.parse(json)},operation),nextJson=JSON.stringify(preview[request.threadId]??[]);
      const source='async function(storage,provider,operation,lockId){const apply='+applyQueueOperation.toString()+';'+String.raw`
        const known=new Set(['invalid_native_queue_operation','native_queue_unsupported','native_queue_conflict','native_queue_busy']);
        let held=false,deferral;
        const messageId=operation.id??operation.order?.[0]??'bridge_queue_empty';
        const lock={conversationId:operation.threadId,messageId,lockId};
        try{
          if(this.disposed||provider.globalState!==storage)throw Object.assign(Error('The native manager is reconnecting.'),{code:'native_queue_unsupported',status:409});
          held=(await provider.queuedSendLocksService.acquire(lock))?.acquired===true;
          if(!held)throw Object.assign(Error('A native message is being sent. Wait before editing.'),{code:'native_queue_busy',status:409});
          deferral=this.turnCoordinator.deferAutomaticTurns(operation.threadId);
          if(typeof deferral?.[Symbol.dispose]!=='function')throw Object.assign(Error('The native queue interface changed.'),{code:'native_queue_unsupported',status:409});
          await this.storage.updateQueuedFollowUps(state=>apply(state,operation));
          return {ok:true};
        }catch(failure){
          return {ok:false,code:known.has(failure.code)?failure.code:'delivery_unknown',status:known.has(failure.code)?failure.status:502,message:known.has(failure.code)?failure.message:'Queue change could not be confirmed. Refresh before retrying.'};
        }finally{
          try{if(held)await provider.queuedSendLocksService.release({...lock,sent:false});}
          finally{if(typeof deferral?.[Symbol.dispose]==='function')deferral[Symbol.dispose]();}
        }
      }`;
      const result=await native.call(native.manager.objectId,source,[{objectId:native.storage.objectId},{objectId:native.provider.objectId},{value:operation},{value:crypto.randomUUID()}],{mutating:true});
      if(result.value?.ok!==true)throw error(result.value?.message??'Queue change could not be confirmed. Refresh before retrying.',result.value?.code??'delivery_unknown',result.value?.status??502);
      return {status:'updated',revision:revision(nextJson)};
    });
  }
}
module.exports={NativeQueueHost};

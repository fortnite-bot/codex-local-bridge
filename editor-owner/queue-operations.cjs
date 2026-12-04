// Runs inside the native manager's serialized updateQueuedFollowUps callback.
// It returns new state; the native manager persists and publishes the change.
function applyQueueOperation(state,request){
  const fail=(message,code,status=409)=>{throw Object.assign(new Error(message),{code,status});};
  const invalid=message=>fail(message,'invalid_native_queue_operation',400);
  const validId=value=>typeof value==='string'&&/^[a-zA-Z0-9_-]{1,120}$/.test(value)&&!['__proto__','constructor','prototype'].includes(value);
  if(!request||typeof request!=='object'||Array.isArray(request))invalid('Invalid native queue operation.');
  const {threadId,expectedJson,kind,id,text,order}=request;
  const fields=kind==='edit'?['threadId','expectedJson','kind','id','text']:kind==='remove'?['threadId','expectedJson','kind','id']:kind==='reorder'?['threadId','expectedJson','kind','order']:null;
  if(!fields||Object.keys(request).some(key=>!fields.includes(key))||!validId(threadId)||typeof expectedJson!=='string'||expectedJson.length>64*1024*1024)invalid('Invalid native queue operation.');
  state??={};
  if(typeof state!=='object'||Array.isArray(state))fail('The native queue format changed.','native_queue_unsupported');
  const rows=Object.hasOwn(state,threadId)?state[threadId]:[];
  if(!Array.isArray(rows)||rows.length>1000||rows.some(row=>!row||typeof row!=='object'||Array.isArray(row)||!validId(row.id)||typeof row.text!=='string'))fail('The native queue format changed.','native_queue_unsupported');
  if(JSON.stringify(rows)!==expectedJson)fail('The queue changed in VS Code. Refresh it before editing.','native_queue_conflict');
  if(new Set(rows.map(row=>row.id)).size!==rows.length)fail('The native queue contains ambiguous message identities.','native_queue_unsupported');
  let next;
  if(kind==='reorder'){
    if(!Array.isArray(order)||order.length!==rows.length||order.some(value=>!validId(value))||new Set(order).size!==order.length)invalid('Provide every queued message ID once.');
    const byId=new Map(rows.map(row=>[row.id,row]));
    if(order.some(value=>!byId.has(value)))fail('The queue changed in VS Code. Refresh it before editing.','native_queue_conflict');
    if(rows.some(row=>row.preparation!=null||['sending','outcome-unknown'].includes(row.submission?.status)))fail('A native message is being sent. Wait before changing its position.','native_queue_busy');
    next=order.map(value=>byId.get(value));
  }else{
    if(!validId(id))invalid('Invalid queued message ID.');
    const row=rows.find(value=>value.id===id);
    if(!row)fail('This native queued message is no longer waiting.','native_queue_conflict');
    if(row.preparation!=null||['sending','outcome-unknown'].includes(row.submission?.status))fail('This native message is being sent. Wait before editing.','native_queue_busy');
    if(kind==='edit'){
      if(typeof text!=='string'||!text.trim()||text.length>50000)invalid('Enter a message of 1–50,000 characters.');
      // Native preparation builds model input from context.prompt, not the label.
      // Refuse transformed/rich captions whose source prompt is not identical.
      if(!row.context||typeof row.context!=='object'||Array.isArray(row.context)||typeof row.context.prompt!=='string'||row.context.prompt!==row.text)fail('This native message has a different source prompt. Edit it in VS Code.','native_queue_unsupported');
      next=rows.map(value=>value===row?{...value,text,context:{...value.context,prompt:text}}:value);
    }else next=rows.filter(value=>value!==row);
  }
  const result={...state};
  if(next.length)Object.defineProperty(result,threadId,{value:next,enumerable:true,configurable:true,writable:true});
  else delete result[threadId];
  return result;
}
function validateQueueRequest(request){
  const invalid=()=>{throw Object.assign(new Error('Invalid native queue operation.'),{code:'invalid_native_queue_operation',status:400});};
  const id=value=>typeof value==='string'&&/^[a-zA-Z0-9_-]{1,120}$/.test(value)&&!['__proto__','constructor','prototype'].includes(value);
  if(!request||typeof request!=='object'||Array.isArray(request))invalid();
  const fields=request.kind==='edit'?['threadId','expectedRevision','kind','id','text']:request.kind==='remove'?['threadId','expectedRevision','kind','id']:request.kind==='reorder'?['threadId','expectedRevision','kind','order']:null;
  if(!fields||Object.keys(request).some(key=>!fields.includes(key))||!id(request.threadId)||typeof request.expectedRevision!=='string'||!/^[a-f0-9]{64}$/.test(request.expectedRevision))invalid();
  if(request.kind==='reorder'){
    if(!Array.isArray(request.order)||request.order.length>1000||request.order.some(value=>!id(value))||new Set(request.order).size!==request.order.length)invalid();
  }else if(!id(request.id)||request.kind==='edit'&&(typeof request.text!=='string'||!request.text.trim()||request.text.length>50000))invalid();
  return request;
}
function validateDispatchRequest(request){
  const invalid=()=>{throw Object.assign(new Error('Invalid native queued dispatch.'),{code:'invalid_native_queue_operation',status:400});};
  const id=value=>typeof value==='string'&&/^[a-zA-Z0-9_-]{1,120}$/.test(value)&&!['__proto__','constructor','prototype'].includes(value);
  if(!request||typeof request!=='object'||Array.isArray(request)||Object.keys(request).some(key=>!['threadId','expectedRevision','id','action','expectedTurnId'].includes(key))||!id(request.threadId)||!id(request.id)||typeof request.expectedRevision!=='string'||!/^[a-f0-9]{64}$/.test(request.expectedRevision)||!['start','steer'].includes(request.action))invalid();
  if(request.action==='steer'?!id(request.expectedTurnId):request.expectedTurnId!=null)invalid();
  return request;
}
module.exports={applyQueueOperation,validateQueueRequest,validateDispatchRequest,queueEditingVersion:2};

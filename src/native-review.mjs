import {HttpError} from './journal.mjs';
const id = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,120}$/.test(value);
export function validateReviewRequest(value) {
  if (!value || Object.keys(value).some(k=>!['threadId','turnId','revision','acknowledged','action'].includes(k)) || !id(value.threadId) || !id(value.turnId) || !/^[a-f0-9]{64}$/.test(value.revision) || value.acknowledged !== true || !['continue','send-to-chat'].includes(value.action??'continue')) throw new HttpError(400,'Read and explicitly acknowledge the current findings.');
}
export function validReviewReply(value,method,threadId) {
  if(method==='confirmReview')return value?.status==='continued'&&value.threadId===threadId&&id(value.turnId);
  const r=value?.review;
  return value&&Object.hasOwn(value,'review')&&(r===null||r?.threadId===threadId&&id(r.turnId)&&/^[a-f0-9]{64}$/.test(r.revision)&&typeof r.explanation==='string'&&r.explanation.trim().length>0&&r.explanation.length<=200000&&typeof r.canContinue==='boolean');
}
export async function nativeReviewOwner(hub,threadId) {
  const files=[...new Set([...hub.hosts.values()].filter(h=>h.nativeReviewVersion===1&&h.writable).map(h=>h.file))];
  const replies=await Promise.allSettled(files.map(async file=>({file,...await hub.request(file,'reviewSnapshot',{threadId})})));
  // An unreadable owner cannot safely be discarded as an alternate writer.
  if(replies.some(r=>r.status==='rejected'))throw new HttpError(503,'Native review could not be verified. Keep this chat open in its original editor.');
  const owners=replies.filter(r=>r.status==='fulfilled'&&r.value.review).map(r=>r.value);
  if(owners.length>1)throw new HttpError(409,'More than one native review owner is connected.');
  return owners[0]||null;
}

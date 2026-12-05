const crypto = require('node:crypto');
const fail = message => { throw Object.assign(new Error(message), {code:'native_queue_conflict',status:409}); };
const id = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,120}$/.test(value);

// Matches the native tail reader: an incomplete history island cannot establish
// which review is current. No filesystem history or browser-supplied findings.
function latestTurn(conversation) {
  if (conversation?.turnHistory) {
    const history = conversation.turnHistory, tail = history.islands?.at(-1);
    if (tail?.newerBoundary?.status !== 'exhausted') return null;
    return history.entitiesByKey?.[tail.entries?.at(-1)?.value] || null;
  }
  return conversation?.turns?.at(-1) || null;
}
function inspectReview(native, threadId) {
  if (!id(threadId)) fail('Invalid chat identity.');
  const {manager} = native;
  if (typeof manager.getConversation !== 'function' || typeof manager.hasLocalHistorySubscription !== 'function' || typeof manager.assertHistoryAttached !== 'function') fail('Native review reading is unavailable.');
  if (!manager.hasLocalHistorySubscription(threadId)) return null;
  manager.assertHistoryAttached(threadId);
  const conversation = manager.getConversation(threadId), turn = latestTurn(conversation);
  if (turn?.status !== 'failed' || turn.error?.codexErrorInfo !== 'misalignmentPolicyViolation' || !id(turn.turnId)) return null;
  const details = turn.error.misalignment;
  const explanation = details?.detailedExplanation;
  if (typeof explanation !== 'string' || !explanation.trim() || explanation.length > 200000) return null;
  const message = details?.steer?.message, target = details?.reviewTarget;
  const version = manager.requestClient?.getAppServerVersion?.();
  // Conservative capability floor, including target-based review support.
  // Unknown/development versions do not authorize a writable capability.
  const match = typeof version === 'string' && /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(version);
  const capable = !!match && (+match[1] > 0 || +match[2] >= 163);
  const validTarget = target == null ? turn.requiresMisalignmentReviewTarget !== true : typeof target === 'string' && /^[A-Za-z0-9._~:-]{1,96}$/.test(target);
  const canContinue = capable && conversation.resumeState === 'resumed' && typeof manager.startTurn === 'function' && typeof message === 'string' && !!message.trim() && validTarget && !conversation.unconfirmedTurnSubmissions?.some(row => row.terminal !== true);
  const revision = crypto.createHash('sha256').update(JSON.stringify([threadId,turn.turnId,explanation,message,target,turn.requiresMisalignmentReviewTarget,version])).digest('hex');
  return {public:{threadId,turnId:turn.turnId,revision,explanation,canContinue},message,target};
}
function readNativeReview(native, threadId) { return inspectReview(native,threadId)?.public || null; }
async function continueNativeReview(native, request) {
  if (!request || Object.keys(request).some(k => !['threadId','turnId','revision','acknowledged'].includes(k)) || request.acknowledged !== true || !id(request.turnId) || !/^[a-f0-9]{64}$/.test(request.revision)) fail('Read and explicitly acknowledge the current findings before continuing.');
  const review = inspectReview(native,request.threadId);
  if (!review?.public.canContinue || review.public.turnId !== request.turnId || review.public.revision !== request.revision) fail('The native review changed. Read the current findings again.');
  // Use the same native manager entry point and server-issued review context
  // as the native explicit confirmation. No direct backend bypass or retry.
  await native.manager.startTurn(request.threadId, {
    context:{responseItems:[{type:'message',role:'developer',content:[{type:'input_text',text:review.message}]}]},
    request:{threadId:request.threadId,input:[],responsesapiClientMetadata:{misalignment_override:JSON.stringify(review.target == null ? {timestamp:Date.now()} : {review_target:review.target})}}
  });
  return {status:'continued',threadId:request.threadId,turnId:request.turnId};
}
module.exports = {readNativeReview,continueNativeReview,latestTurn};

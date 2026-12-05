const id = (value) =>
  typeof value === 'string' &&
  /^[a-zA-Z0-9_-]{1,120}$/.test(value) &&
  !['__proto__', 'constructor', 'prototype'].includes(value);
const revision = (value) =>
  typeof value === 'string' && /^[a-f0-9-]{36}:[1-9][0-9]{0,14}$/.test(value);
function validateDraftRequest(value) {
  if (
    !value ||
    Object.keys(value).some((key) => !['threadId', 'expectedRevision', 'text'].includes(key)) ||
    !id(value.threadId) ||
    !revision(value.expectedRevision) ||
    typeof value.text !== 'string' ||
    value.text.length > 50000
  )
    throw Object.assign(Error('Invalid native draft change.'), {
      code: 'invalid_native_queue_operation',
      status: 400
    });
}
function validDraftReply(value, method, threadId) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  if (method === 'draftSnapshot')
    return (
      value.draft === null ||
      (value.preservesNativeContext === true &&
        value.draft?.threadId === threadId &&
        typeof value.draft.canWriteText === 'boolean' &&
        typeof value.draft.hasRichContext === 'boolean' &&
        revision(value.draft.revision) &&
        typeof value.draft.text === 'string' &&
        value.draft.text.length <= 50000)
    );
  return (
    typeof value.applied === 'boolean' &&
    typeof value.conflict === 'boolean' &&
    value.applied !== value.conflict &&
    (!value.applied || revision(value.revision))
  );
}
module.exports = { validateDraftRequest, validDraftReply };

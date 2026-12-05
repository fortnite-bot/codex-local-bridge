// Native Codex uses the server-issued continuation instruction to distinguish
// a paused, reviewable turn from a terminal warning offering a new chat.
// This only classifies presentation; native confirmation revalidates ownership,
// capabilities, findings and the exact review identity before any continuation.
export function isContinuableNativeReview(turn) {
  if (turn?.status !== 'failed' || turn.error?.codexErrorInfo !== 'misalignmentPolicyViolation') return false;
  const details = turn.error.misalignment;
  return typeof details?.detailedExplanation === 'string' && details.detailedExplanation.trim().length > 0
    && typeof details?.steer?.message === 'string' && details.steer.message.trim().length > 0;
}

// Only the latest authoritative turn can establish a current safety review.
// Never infer one from text, an ordinary approval, or a historical failed turn.
export function nativeReview(turns) {
  const turn = turns?.[0];
  if (turn?.status !== 'failed' || turn.error?.codexErrorInfo !== 'misalignmentPolicyViolation') return null;
  return { turnId: turn.id, kind: 'native-safety-review' };
}

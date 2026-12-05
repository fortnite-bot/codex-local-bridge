// Only the latest authoritative turn can establish a current safety review.
// Never infer one from text, an ordinary approval, or a historical failed turn.
export function nativeReview(turns) {
  const turn = turns?.[0];
  if (turn?.status !== 'failed' || turn.error?.codexErrorInfo !== 'misalignmentPolicyViolation') return null;
  const explanation = turn.error?.misalignment?.detailedExplanation;
  return {
    turnId: turn.id,
    kind: 'native-safety-review',
    explanation: typeof explanation === 'string' && explanation.trim() ? explanation : null
  };
}

export function installNativeReview(getDetail) {
  const dialog = document.getElementById('native-review-dialog');
  const findings = document.getElementById('native-review-findings');
  const message = document.getElementById('native-review-help');
  const open = document.getElementById('review-findings');
  function update() {
    const review = nativeReview(getDetail()?.turns);
    // Findings are untrusted text, never HTML or executable Markdown.
    findings.textContent = review?.explanation || '';
    findings.hidden = !review?.explanation;
    message.textContent = !review
      ? 'This review is no longer current. Close this dialog and check the latest chat state.'
      : review.explanation
      ? 'These are the findings supplied by Codex. Continuing still requires explicit review in the native app.'
      : 'Codex has not supplied the detailed findings to Bridge for this chat. Open this chat in the native app and choose Review findings. Bridge cannot confirm a review it cannot display.';
  }
  open.onclick = () => { update(); dialog.showModal(); };
  document.getElementById('close-native-review').onclick = () => dialog.close();
  return () => { if (dialog.open) update(); };
}

import {isContinuableNativeReview} from './review-state.js';

// Only the latest authoritative turn can establish a current safety review.
// Never infer one from text, an ordinary approval, or a historical failed turn.
export function nativeReview(turns, available = true) {
  const turn = turns?.[0];
  if (!available || !isContinuableNativeReview(turn)) return null;
  const explanation = turn.error?.misalignment?.detailedExplanation;
  return {
    turnId: turn.id,
    kind: 'native-safety-review',
    explanation: typeof explanation === 'string' && explanation.trim() ? explanation : null
  };
}

export function installNativeReview(getDetail, api, refresh, changed = () => {}) {
  const byId = id => document.getElementById(id);
  const dialog = byId('native-review-dialog'), findings = byId('native-review-findings');
  const message = byId('native-review-help'), acknowledgment = byId('native-review-ack');
  const confirm = byId('continue-native-review'), sendToChat = byId('send-review-to-chat'), open = byId('review-findings');
  const shown = new Set();
  let key = '', generation = 0, review = null, loading = false, sending = false;
  const currentKey = () => { const d = getDetail(); const r = nativeReview(d?.turns, d?.reviewRequired === true); return r ? d.thread.id + ':' + r.turnId : ''; };
  function controls() { byId('refresh-native-review').hidden = loading || Boolean(review); acknowledgment.disabled = loading || sending || !review?.canContinue; confirm.disabled = loading || sending || !review?.canContinue || !acknowledgment.checked || key !== currentKey(); sendToChat.disabled = confirm.disabled || review?.canSendToChat !== true; }
  async function load() {
    const mine = ++generation, detail = getDetail(), expected = key;
    review = null; acknowledgment.checked = false; findings.textContent = ''; loading = true;
    message.textContent = 'Loading the native review…'; controls();
    try {
      const result = await api('/api/threads/' + detail.thread.id + '/review');
      if (mine !== generation || expected !== currentKey()) return;
      review = result.review;
      if (review?.turnId !== nativeReview(getDetail()?.turns)?.turnId) review = null;
      if (review?.canContinue !== true || review?.canSendToChat !== true) {
        review = null;
        getDetail().reviewRequired = false;
        if (dialog.open) dialog.close();
        changed();
        return;
      }
      findings.textContent = review?.explanation || '';
      message.textContent = 'Read the complete findings, then decide whether it is safe to continue this chat.';
      if (!dialog.open) dialog.showModal();
    } catch (error) {
      if (mine === generation) {
        getDetail().reviewRequired = false;
        if (dialog.open) dialog.close();
        changed();
      }
    }
    finally { if (mine === generation) { loading = false; controls(); } }
  }
  function show() { if (!currentKey()) return; void load(); }
  open.onclick = show;
  byId('close-native-review').onclick = () => dialog.close();
  byId('refresh-native-review').onclick = show;
  acknowledgment.onchange = controls;
  dialog.addEventListener('close', () => { generation++; loading = false; acknowledgment.checked = false; controls(); });
  async function submit(action) {
    if (confirm.disabled || action==='send-to-chat'&&sendToChat.disabled) return;
    const selected = review, threadId = getDetail().thread.id;
    sending = true; controls();
    message.textContent = 'Confirming your decision in Codex…';
    try {
      const result = await api('/api/threads/' + threadId + '/review', {requestId:crypto.randomUUID(),turnId:selected.turnId,revision:selected.revision,acknowledged:true,action});
      if (result.status !== 'continued') throw Error('Native continuation was not confirmed. Check the chat before retrying.');
      dialog.close(); await refresh();
    } catch (error) {
      review = null; acknowledgment.checked = false;
      message.textContent = error.message + ' The decision will not be automatically repeated. Refresh the review before taking any further action.';
    } finally { sending = false; controls(); }
  }
  confirm.onclick = () => submit('continue');
  sendToChat.onclick = () => submit('send-to-chat');
  return () => {
    const next = currentKey();
    if (next === key) return;
    key = next; generation++; review = null; loading = false; acknowledgment.checked = false; controls();
    if (dialog.open) {
      if (!next) dialog.close();
      else { findings.textContent = ''; message.textContent = 'This review is no longer current. Close this dialog and check the latest chat state.'; }
    }
    if (next && !shown.has(next)) { shown.add(next); show(); }
  };
}

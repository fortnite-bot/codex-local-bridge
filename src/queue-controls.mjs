import crypto from 'node:crypto';

export const inputRevision = input => crypto.createHash('sha256').update(JSON.stringify(input ?? [])).digest('hex');

export function editableQueueText(input = []) {
  const texts = input.filter(part => part.type === 'text');
  if (texts.length !== 1 || texts[0].text_elements?.length || input.some(part => !['text', 'image', 'localImage'].includes(part.type))) return null;
  return texts[0].text;
}

// Transport details stay behind one public action contract. Ordering remains
// authoritative in Codex; never imply that moving a row copied its payload.
export function queueControls(rows, {nativeControls, nativeDispatch, nativeRevision}) {
  return rows.map(row => {
    const native = row.source === 'editor', writable = !native || nativeControls;
    const text = editableQueueText(row.input);
    return {...row, controls: {
      revision: native ? nativeRevision : inputRevision(row.input),
      editText: text,
      edit: writable && text !== null,
      delete: writable,
      dispatch: native ? Boolean(nativeDispatch) : true,
      requiresConnection: !native,
      orderKey: native ? 'composer' : 'submissions',
      reorder: writable,
      unavailable: !writable ? 'Queue controls are reconnecting. Your message is kept.' : native && !nativeDispatch ? 'Send controls are reconnecting. You can still edit this message.' : null
    }};
  });
}

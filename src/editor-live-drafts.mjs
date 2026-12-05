import crypto from 'node:crypto';
import path from 'node:path';

// The hub supplies this path after proving one native owner. Never derive an
// owner identity from browser fields or from the native draft's own payload.
function nativeOwnerKey(file) {
  if (typeof file !== 'string' || !path.isAbsolute(file)) return null;
  const normalized =
    process.platform === 'win32' ? path.resolve(file).toLowerCase() : path.resolve(file);
  return crypto
    .createHash('sha256')
    .update('codex-phone-control.native-owner.v1\0' + normalized)
    .digest('hex');
}

// Native contents remain in RAM here; BridgeDrafts owns encrypted persistence.
export class EditorLiveDrafts {
  constructor({ mirror, hosts }) {
    this.mirror = mirror;
    this.hosts = hosts;
  }
  read(id) {
    return this.mirror.read(id);
  }
  async snapshot(id) {
    const mirrored = this.read(id);
    const fallback = (contextUnknown = mirrored?.stale === true) => ({
      nativeDraft:
        contextUnknown && mirrored
          ? { ...mirrored, readOnly: true, hasRichContext: true, contextUnknown: true }
          : mirrored,
      nativeWritable: false,
      nativeOwnerKey: null,
      nativePreservesContext: false,
      nativeWriteReason: mirrored?.stale
        ? 'saved_draft_stale'
        : contextUnknown
          ? 'live_context_unverified'
          : 'live_composer_unavailable'
    });
    try {
      const port = this.hosts?.();
      // A legacy installation without a live port still has its supported,
      // read-only saved-draft view. A failed live inspection is different:
      // buffered context may be newer than that saved record.
      if (typeof port?.draftSnapshot !== 'function') return fallback();
      const live = await port.draftSnapshot(id);
      if (live?.draft === null) return fallback();
      const draft = live?.draft;
      if (
        !draft ||
        draft.threadId !== id ||
        typeof draft.text !== 'string' ||
        draft.text.length > 50000 ||
        typeof draft.revision !== 'string' ||
        !draft.revision ||
        typeof draft.hasRichContext !== 'boolean' ||
        typeof draft.canWriteText !== 'boolean'
      )
        return fallback(true);
      return {
        nativeDraft: {
          ...mirrored,
          ...draft,
          hasRichContext:
            (mirrored?.stale !== true && mirrored?.hasRichContext === true) || draft.hasRichContext,
          ...(mirrored?.stale ? { stale: false, contextUnknown: false } : {}),
          source: 'vscode',
          readOnly: !draft.canWriteText
        },
        nativeWritable: draft.canWriteText,
        nativeOwnerKey: nativeOwnerKey(live.file),
        nativePreservesContext: live.preservesNativeContext === true,
        nativeWriteReason: null
      };
    } catch {
      // Keep the readable saved caption, but do not claim that it represents
      // the complete current native input or import it without its context.
      return fallback(true);
    }
  }
  compareAndSet(id, body) {
    return this.hosts().draftCompareAndSet(id, body);
  }
}

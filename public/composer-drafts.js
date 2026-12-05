// Private content stays in memory until the authenticated server encrypts it.
export class ComposerDrafts {
  constructor({ api, capture, restore, notice, onState=()=>{} }) {
    Object.assign(this, { api, capture, restore, notice, onState });
    this.current = null;
    this.kept = new Map();
    this.saves = new Map();
  }
  prepare(threadId) {
    const session = {
      threadId,
      edits: 0,
      changeVersion: 0,
      loaded: false,
      expectedRevision: null,
      nativeRevision: null
    };
    this.current = session;
    const kept = this.kept.get(threadId);
    this.restore(kept || { text: '', attachments: [] });
    return session;
  }
  async open(threadId) {
    const session = this.current?.threadId === threadId ? this.current : this.prepare(threadId);
    try {
      // A reopened chat must read after its own outstanding save, otherwise
      // its next departure would reuse the revision from before that write.
      const pending = this.saves.get(threadId);
      if (pending) await pending;
      if (this.current !== session) return;
      const kept = this.kept.get(threadId);
      const value = await this.api('/api/threads/' + threadId + '/draft');
      if (this.current !== session) return;
      session.loaded = true;
      session.expectedRevision = value.draft?.revision ?? null;
      session.nativeRevision = value.draft && Object.hasOwn(value.draft,'nativeRevision') ? value.draft.nativeRevision : value.nativeDraft?.revision ?? null;
      session.nativeWritable = value.nativeWritable === true;
      session.nativeSync=value.draft?.nativeSync??null;
      session.liveNativeDraft=value.nativeDraft??null;
      if (!session.edits && !kept?.pending)
        this.restore(
          value.draft ||
            (!value.nativeDraft?.hasRichContext && !value.nativeDraft?.stale && !value.nativeDraft?.contextUnknown
              ? { text: value.nativeDraft?.text || '', attachments: [] }
              : { text: '', attachments: [] })
        );
    } catch {
      if (this.current === session)
        this.notice(
          'Draft storage could not be loaded. Your edits stay in this browser session.',
          true
        );
    } finally {if(this.current===session)this.onState();}
  }
  touch() {
    if (this.current) {this.current.edits++;this.current.changeVersion=(this.current.changeVersion??0)+1;}
  }
  async leave(requestId) {
    const session = this.current;
    if (!session) return;
    if (session.saving) {
      await session.saving;
      if (this.current !== session || !session.edits) return;
      return this.leave(requestId);
    }
    const content = this.capture(),adopting=session.adoptNative===true;
    session.adoptNative=false;
    const keptRecord = { ...content, pending: Boolean(session.edits) || !session.loaded };
    this.kept.set(session.threadId, keptRecord);
    if (!session.loaded || !session.edits) return;
    session.edits = 0;
    const save = async () => {
      try {
        const value = await this.api('/api/threads/' + session.threadId + '/draft', {
          requestId,
          ...(adopting?{intent:'adopt-native'}:{}),
          text: content.text,
          attachments: content.attachments,
          expectedRevision: session.expectedRevision,
          nativeRevision: session.nativeRevision
        });
        session.expectedRevision = value.draft?.revision ?? session.expectedRevision;
        session.nativeSync=value.draft?.nativeSync??null;
        session.liveNativeDraft=value.nativeDraft??null;
        if(value.draft?.nativeSync==='synced')session.nativeRevision=value.draft.nativeRevision??session.nativeRevision;
        // A background save may finish after typing has resumed. Keep the
        // newer edit pending; never restore the older saved snapshot over it.
        const newer = this.current?.threadId === session.threadId && this.current.edits > 0;
        if (newer) this.kept.set(session.threadId, { ...this.capture(), pending: true });
        else if (this.kept.get(session.threadId) === keptRecord)
          this.kept.set(session.threadId, { ...content, pending: false });
        // Successful Bridge saves are routine. Adapter limitations belong in
        // the draft help, not a notification every time the tab is hidden.
        const sync=value.draft?.nativeSync;
        if (this.current === session && !newer && sync === 'conflict')
          this.notice('Draft saved. VS Code has a newer edit; it was kept.');
        if (this.current === session && !newer && sync === 'uncertain')
          this.notice('Draft saved. VS Code sync could not be confirmed; check its draft before retrying.',true);
      } catch (error) {
        session.edits++;
        this.notice(error.message, true);
      }
    };
    const operation = save().finally(() => {
      session.saving = null;
      if (this.saves.get(session.threadId) === operation) this.saves.delete(session.threadId);
      if(this.current===session)this.onState();
    });
    session.saving = operation;
    this.saves.set(session.threadId, operation);
    return operation;
  }
}

import {threadStatusLabel} from './live-state.js';
const el = (tag, text) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
};
export function installSupervisors({
  api,
  notice,
  requestId,
  getThread,
  childChats
}) {
  const panel = el('details'),
    summary = el('summary', 'Bridge supervisor'),
    content = el('div');
  panel.id = 'supervisor-panel';
  panel.className = 'scheduled-panel';
  panel.hidden = true;
  panel.append(summary, content);
  document.querySelector('.chat-panels').append(panel);
  let parent = null,
    group = null,
    generation = 0,
    mutating = false;
  const drafts = new Map(),
    unconfirmed = new Set();
  async function load(reset = true) {
    const thread = getThread(),
      version = ++generation;
    parent = thread;
    if (reset) {
      group = null;
      content.replaceChildren();
      panel.hidden = true;
    }
    if (!thread) return;
    try {
      const result = await api('/api/supervisors?parentThreadId=' + encodeURIComponent(thread));
      if (version !== generation || thread !== getThread()) return;
      group = result.data?.find((team) => !team.closed) || null;
      render();
    } catch (e) {
      if (version === generation) content.textContent = e.message;
    }
  }
  function render() {
    if (parent !== getThread()) return;
    content.replaceChildren();
    panel.hidden = !group;
    if (!group) return;
    panel.open = true;
    content.append(el('p', 'Main chat with ' + group.workers.length + ' real subchats.'));
    for (const worker of group.workers) {
      const section = el('section'),
        status = el(
          'p',
          worker.title +
            ' · ' +
            threadStatusLabel({approvalPending:worker.waitingForInput,status:{type:worker.activeTurnId||worker.state==='running'?'active':'idle'}})
        );
      status.title=worker.statusKnown===false?'Last observed activity; connection is recovering.':worker.state;
      section.append(status);
      if(worker.state==='queued')section.append(el('small','Follow-up queued'));
      if(worker.state==='uncertain')section.append(el('small','Delivery is unconfirmed. Check the chat before retrying.'));
      if (worker.threadId) {
        childChats.mount(section, {
          kind: 'bridge',
          threadId: worker.threadId,
          title: worker.title
        });
        const follow = el('textarea'),
          prompt = el('button', 'Queue follow-up'),
          stop = el('button', 'Stop subchat');
        follow.value = drafts.get(worker.threadId) || '';
        follow.maxLength = 50000;
        follow.setAttribute('aria-label', 'Follow-up for ' + worker.title);
        follow.oninput = () => drafts.set(worker.threadId, follow.value);
        prompt.type = stop.type = 'button';
        prompt.disabled =
          mutating ||
          unconfirmed.has(worker.threadId) ||
          ['uncertain', 'creating', 'starting', 'sending', 'reserved'].includes(worker.state);
        stop.disabled =
          mutating ||
          worker.statusKnown === false ||
          unconfirmed.has(worker.threadId) ||
          !worker.activeTurnId;
        prompt.onclick = () =>
          act('prompt', { threadId: worker.threadId, text: follow.value }, () =>
            drafts.delete(worker.threadId)
          );
        stop.onclick = () =>
          act('stop', { threadId: worker.threadId, turnId: worker.activeTurnId });
        section.append(follow, prompt, stop);
      }
      content.append(section);
    }
    const close = el('button', 'Close finished team');
    close.type = 'button';
    close.disabled =
      mutating ||
      unconfirmed.size > 0 ||
      group.workers.some(
        (w) => w.waitingForInput || !['idle', 'failed', 'stopped', 'reserved'].includes(w.state)
      );
    close.onclick = () => act('close', {});
    content.append(close);
  }
  async function act(action, body, done) {
    if (mutating || parent !== getThread()) return;
    const thread = parent;
    mutating = true;
    render();
    try {
      const result = await api('/api/supervisors/' + thread + '/' + action, {
        requestId: requestId(),
        ...body
      });
      done?.();
      if (thread === getThread()) {
        if (result.workers) group = result.closed ? null : result;
        else await load();
      }
    } catch (e) {
      if (e.network || e.code === 'delivery_unknown') unconfirmed.add(body.threadId || thread);
      notice(e.message, true);
    } finally {
      mutating = false;
      render();
    }
  }
  return {
    open: load,
    refresh: () => load(false),
    receive: (value) => {
      if (value.parentThreadId !== getThread()) return;
      group = value.closed ? null : value;
      render();
    }
  };
}

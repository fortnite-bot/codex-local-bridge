import {threadStatusLabel} from './live-state.js';
const el = (tag, text) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
};
export function installSupervisors({
  api,
  getThread,
  childChats
}) {
  const panel = el('details'),
    summary = el('summary', 'Team progress'),
    content = el('div');
  panel.id = 'supervisor-panel';
  panel.className = 'scheduled-panel';
  panel.hidden = true;
  panel.append(summary, content);
  document.querySelector('.chat-panels').append(panel);
  let parent = null,
    group = null,
    generation = 0;
  async function load(reset = true) {
    const thread = getThread(),
      version = ++generation;
    parent = thread;
    if (reset) {
      panel.open = false;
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
    content.append(el('p', 'Your supervising chat coordinates these workers. Their progress and output appear here automatically.'));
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
          title: worker.title,
          readOnly: true
        });

      }
      content.append(section);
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

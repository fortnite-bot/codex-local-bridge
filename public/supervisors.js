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
  getWorkspace,
  getWorkspaces,
  childChats
}) {
  const panel = el('details'),
    summary = el('summary', 'Bridge supervisor'),
    content = el('div'),
    configure = el('button', 'Configure Bridge supervisor');
  panel.id = 'supervisor-panel';
  panel.className = 'scheduled-panel';
  configure.type = 'button';
  panel.append(summary, content, configure);
  document.querySelector('.chat-panels').append(panel);
  const dialog = el('dialog'),
    form = el('form'),
    heading = el('h2', 'Start Bridge supervisor'),
    explanation = el(
      'p',
      'Keep this chat as the main supervisor and delegate to one to three real chats. Native Codex agents remain available separately.'
    ),
    activation = el('input'),
    workspace = el('select'),
    count = el('select'),
    tasks = el('div'),
    memory = el('p'),
    error = el('p'),
    start = el('button', 'Start Bridge supervisor'),
    cancel = el('button', 'Cancel');
  dialog.id = 'supervisor-dialog';
  heading.id = 'supervisor-title';
  dialog.setAttribute('aria-labelledby', heading.id);
  activation.id = 'supervisor-activation';
  activation.placeholder = 'bridge-supervisor';
  activation.pattern = 'bridge-supervisor';
  activation.required = true;
  const label = el('label', 'Type bridge-supervisor to activate');
  label.htmlFor = activation.id;
  count.id = 'supervisor-count';
  for (const n of [1, 2, 3]) {
    const option = el('option', n + ' real subchat' + (n > 1 ? 's' : ''));
    option.value = n;
    count.append(option);
  }
  count.value = '2';
  workspace.id = 'supervisor-workspace';
  const workspaceLabel = el('label', 'Workspace');
  workspaceLabel.htmlFor = workspace.id;
  const countLabel = el('label', 'Subchats');
  countLabel.htmlFor = count.id;
  const fields = [];
  for (let n = 1; n <= 3; n++) {
    const section = el('fieldset'),
      legend = el('legend', 'Subchat ' + n),
      title = el('input'),
      text = el('textarea');
    title.required = text.required = true;
    title.maxLength = 120;
    text.maxLength = 50000;
    title.id = 'supervisor-title-' + n;
    text.id = 'supervisor-task-' + n;
    const titleLabel = el('label', 'Title'),
      textLabel = el('label', 'Task');
    titleLabel.htmlFor = title.id;
    textLabel.htmlFor = text.id;
    section.append(legend, titleLabel, title, textLabel, text);
    tasks.append(section);
    fields.push({ section, title, text });
  }
  const resize = () =>
    fields.forEach((field, index) => {
      field.section.hidden = index >= Number(count.value);
      field.section.disabled = field.section.hidden;
    });
  count.onchange = resize;
  resize();
  cancel.type = 'button';
  cancel.onclick = () => dialog.close();
  error.setAttribute('role', 'alert');
  form.append(
    heading,
    explanation,
    label,
    activation,
    workspaceLabel,
    workspace,
    countLabel,
    count,
    tasks,
    memory,
    error,
    cancel,
    start
  );
  dialog.append(form);
  document.body.append(dialog);
  let parent = null,
    group = null,
    generation = 0,
    attempt = null,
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
    }
    if (!thread) return;
    try {
      const result = await api('/api/supervisors?parentThreadId=' + encodeURIComponent(thread));
      if (version !== generation || thread !== getThread()) return;
      memory.textContent = result.memory
        ? 'The server checks available memory again before starting subchats.'
        : '';
      group = result.data?.find((team) => !team.closed) || null;
      render();
    } catch (e) {
      if (version === generation) content.textContent = e.message;
    }
  }
  function render() {
    if (parent !== getThread()) return;
    content.replaceChildren();
    configure.hidden = Boolean(group);
    if (!group) {
      content.textContent =
        'Inactive. Ordinary requests for agents do not activate Bridge supervisor.';
      return;
    }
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
  configure.onclick = () => {
    workspace.replaceChildren();
    for (const name of getWorkspaces()) {
      const option = el('option', name);
      option.value = name;
      workspace.append(option);
    }
    if ([...workspace.options].some((option) => option.value === getWorkspace()))
      workspace.value = getWorkspace();
    activation.value = '';
    error.textContent = '';
    start.disabled = false;
    attempt = null;
    dialog.showModal();
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (attempt || parent !== getThread()) return;
    const thread = parent;
    attempt = {
      requestId: requestId(),
      activation: activation.value,
      parentThreadId: thread,
      workspace: workspace.value,
      workers: fields
        .slice(0, Number(count.value))
        .map((field) => ({ title: field.title.value, text: field.text.value }))
    };
    start.disabled = true;
    try {
      const result = await api('/api/supervisors', attempt);
      if (thread === getThread()) {
        group = result;
        render();
      }
      dialog.close();
    } catch (e) {
      error.textContent = e.message;
      if (!e.network && e.code !== 'delivery_unknown') {
        attempt = null;
        start.disabled = false;
      } else error.textContent += ' Refresh the team before taking another action.';
    }
  };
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

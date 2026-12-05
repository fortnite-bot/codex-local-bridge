import { LiveState, promptSegment } from './live-state.js';
const node = (tag, cls, text) => {
  const e = document.createElement(tag);
  e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
// Native agents and Bridge workers share presentation only, never activation.
export class ChildChats {
  constructor({ api, notice, anchorExists = () => true }) {
    Object.assign(this, { api, notice, anchorExists });
    this.reset();
  }
  reset() {
    this.generation = (this.generation || 0) + 1;
    this.entries = new Map();
  }
  mount(container, { kind, itemId = '', threadId, title, readOnly = false }) {
    const key = kind + '/' + (kind === 'native' ? '' : itemId + '/') + threadId;
    let entry = this.entries.get(key);
    if (entry && kind === 'native' && entry.itemId !== itemId) {
      if (this.anchorExists(entry.itemId)) {
        const reference = node(
          'button',
          'subtle native-agent-reference',
          'View ' + entry.heading.textContent
        );
        reference.type = 'button';
        reference.onclick = () => entry.card.scrollIntoView({ block: 'start' });
        container.append(reference);
        return entry;
      }
      entry.itemId = itemId;
    }
    if (!entry) {
      const card = node('section', 'tool-card child-chat'),
        heading = node('div', 'tool-title', title || 'Codex agent'),
        details = node('details', 'tool-details'),
        summary = node('summary', 'tool-toggle', 'Output'),
        body = node('div', 'child-output', 'Loading visible output…'),
        more = node('button', 'subtle', 'Load earlier messages');
      more.type = 'button';
      more.hidden = readOnly;
      details.open = false;
      details.append(summary, body, more);
      card.append(heading, details);
      const status = node('p', 'muted child-stream-state', 'Loading visible output…');
      status.setAttribute('role', 'status');
      card.insertBefore(status, details);
      entry = {
        kind,
        itemId,
        threadId,
        card,
        heading,
        body,
        more,
        status,
        live: new LiveState(),
        readOnly,
        loading: false
      };
      this.entries.set(key, entry);
      more.onclick = () => this.refresh(entry, true).catch((e) => this.notice(e.message, true));
      this.refresh(entry).catch((e) => {
        body.textContent = e.message;
      });
    }
    container.append(entry.card);
    return entry;
  }
  async refresh(entry, earlier = false) {
    if (entry.loading) {
      entry.again = !earlier;
      return;
    }
    entry.loading = true;
    if (earlier) entry.paged = true;
    entry.more.disabled = true;
    const generation = this.generation;
    try {
      const seen = new Set(),
        rows = [];
      let boundary = false;
      do {
        if (!earlier || !entry.backlog?.length) {
          const cursor = earlier ? entry.cursor : null;
          if (earlier && seen.has(cursor)) throw Error('Child history did not advance.');
          seen.add(cursor);
          const page = await this.api(
            '/api/threads/' +
              entry.threadId +
              '/transcript' +
              (cursor ? '?cursor=' + encodeURIComponent(cursor) : '')
          );
          if (generation !== this.generation) return;
          entry.live.envelope(page);
          entry.heading.textContent = page.thread?.name || entry.heading.textContent;
          if (!earlier) {
            entry.live.snapshot(page.items.slice().reverse(), page.revision);
            if (!entry.paged) entry.cursor = page.nextCursor;
            break;
          }
          entry.backlog = page.items;
          entry.cursor = page.nextCursor;
          entry.pageRevision = page.revision;
        }
        const part = promptSegment(entry.backlog);
        entry.backlog = part.remaining;
        rows.push(...part.items);
        boundary = part.boundary;
        entry.live.prepend(part.items.slice().reverse(), entry.pageRevision);
      } while (earlier && !boundary && (entry.cursor || entry.backlog?.length));
      this.draw(entry);
      if (earlier) {
        const first = rows
          .slice()
          .reverse()
          .find((row) =>
            [...entry.body.children].some(
              (child) => child.dataset.childItem === (row.item || row).id
            )
          );
        const target =
          first &&
          [...entry.body.children].find(
            (child) => child.dataset.childItem === (first.item || first).id
          );
        target?.scrollIntoView({ block: 'start' });
      }
    } finally {
      if (generation === this.generation) this.draw(entry);
      entry.loading = false;
      entry.more.disabled = false;
      if (entry.again && generation === this.generation) {
        entry.again = false;
        this.refresh(entry).catch(() => {});
      }
    }
  }
  draw(entry) {
    const kept = new Set();
    let position = entry.body.firstChild;
    for (const item of entry.live.items.values()) {
      const text = item.text || item.aggregatedOutput || item.outputPreview || '',
        images = item.type === 'imageView' ? 1 : item.imageCount || 0;
      if (!text && !images) continue;
      let row = [...entry.body.children].find((child) => child.dataset.childItem === item.id);
      if (!row) {
        row = node('div', 'child-message');
        row.dataset.childItem = item.id;
        row.append(node('pre', 'tool-output'));
      }
      row.firstChild.textContent = text;
      if (!row.querySelector('img'))
        for (let i = 0; i < images; i++) {
          const image = node('img', 'child-image');
          image.loading = 'lazy';
          image.alt = 'Image viewed by Codex agent';
          image.src = '/api/threads/' + entry.threadId + '/media/' + item.id + '/' + i;
          row.append(image);
        }
      kept.add(row);
      if (row !== position) entry.body.insertBefore(row, position);
      position = row.nextSibling;
    }
    for (const row of [...entry.body.childNodes]) if (!kept.has(row)) row.remove();
    if (!kept.size) entry.body.textContent = 'Waiting for visible output…';
    entry.more.hidden = entry.readOnly || (!entry.cursor && !entry.backlog?.length);
  }
  event(message) {
    const p = message.params || {};
    if (message.method === 'bridge/childTranscript') {
      for (const entry of this.entries.values())
        if (entry.kind === p.kind && entry.threadId === p.childThreadId) {
          entry.live.envelope(message);
          entry.live.snapshot((p.items || []).slice().reverse(), message.revision);
          entry.status.textContent =
            p.state === 'watching'
              ? 'Watching saved output'
              : p.state === 'native'
                ? 'Native output'
                : 'Saved output stale · reconnecting';
          this.draw(entry);
        }
      return;
    }
    const kind = message.method === 'bridge/agentOutput' ? 'native' : 'bridge';
    if (!p.output) return;
    for (const entry of this.entries.values())
      if (entry.kind === kind && entry.threadId === p.childThreadId) {
        const output = { ...p.output, streamId: message.streamId, revision: message.revision };
        if (entry.loading) entry.again = true;
        if (entry.live.event(output)) this.draw(entry);
        if (output.method === 'turn/completed') this.refresh(entry).catch(() => {});
      }
  }
  refreshAll() {
    for (const entry of this.entries.values()) this.refresh(entry).catch(() => {});
  }
}

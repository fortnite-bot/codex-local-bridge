const visibleTypes = new Set(['userMessage','agentMessage','plan','commandExecution','mcpToolCall','fileChange','dynamicToolCall','imageView','savedToolCall']);
const bounded = text => text.length > 18000 ? text.slice(0,9000) + '\n[…display shortened…]\n' + text.slice(-9000) : text;

export function historyAddedVisibleItems(entries,before,rendered){
  return entries.some(entry=>{const id=(entry.item||entry).id;return !before.has(id)&&rendered.has(id);});
}

// Reconcile snapshots without overwriting newer streamed text. A server restart
// starts a new revision space; reconnecting then fills any missed events from
// current history instead of replaying actions.
export class LiveState {
  constructor(items = new Map()) { this.items = items; this.reset(); }
  reset() { this.revisions = new Map(); this.streamId = null; this.revision = 0; this.turnRevision = 0; }
  envelope(value) {
    if (value.streamId && value.streamId !== this.streamId) {
      this.reset(); this.streamId = value.streamId;
    }
    this.revision = Math.max(this.revision, value.revision || 0);
  }
  snapshot(entries, revision = 0) {
    for (const entry of entries) {
      const item = entry.item || entry;
      if(item.bridgeLegacyId&&item.bridgeLegacyId!==item.id&&(this.revisions.get(item.bridgeLegacyId)||0)<=revision)this.items.delete(item.bridgeLegacyId);
      if(item.hidden){this.items.delete(item.id);continue;}
      if (!item.id || !visibleTypes.has(item.type) || (this.revisions.get(item.id) || 0) > revision) continue;
      this.items.set(item.id, item); this.revisions.set(item.id, revision);
    }
  }
  orderSaved(){
    const identities=new Map([...this.items.values()].filter(item=>item.type==='userMessage'&&item.clientId&&item.bridgeIdentity).map(item=>[item.clientId,item.id]));
    for(const item of this.items.values())if(item.type==='userMessage'&&item.clientId&&item.id.startsWith('saved-row-')&&identities.has(item.clientId))identities.set(item.clientId,item.id);
    for(const [id,item]of this.items)if(item.type==='userMessage'&&identities.has(item.clientId)&&identities.get(item.clientId)!==id)this.items.delete(id);
    const nativeUsers=new Set([...this.items.values()].filter(i=>i.type==='userMessage' && i.clientId && !i.id.startsWith('bridge-user-')).map(i=>i.clientId));
    for(const [id,item]of this.items)if(id.startsWith('bridge-user-') && nativeUsers.has(item.clientId))this.items.delete(id);
    if(!this.items.size || [...this.items.keys()].some(id=>!/^saved-row-\d+$/.test(id)))return;
    const entries=[...this.items.entries()].sort((a,b)=>Number(a[0].slice(10))-Number(b[0].slice(10)));
    this.items.clear();for(const [id,item] of entries)this.items.set(id,item);
  }
  event(message) {
    this.envelope(message);
    const p = message.params || {}, revision = message.revision || this.revision;
    if ((this.revisions.get(p.itemId || p.item?.id) || 0) > revision) return false;
    let item;
    if (['item/started','item/completed'].includes(message.method) && visibleTypes.has(p.item?.type)) item = p.item;
    if (message.method === 'item/agentMessage/delta' || message.method === 'item/plan/delta') {
      const type = message.method === 'item/plan/delta' ? 'plan' : 'agentMessage';
      const current = this.items.get(p.itemId) || { id:p.itemId, type, text:'' };
      item = { ...current, text:bounded((current.text || '') + (p.delta || '')) };
    }
    if (message.method === 'item/commandExecution/outputDelta') {
      const current = this.items.get(p.itemId) || { id:p.itemId, type:'commandExecution', status:'inProgress' };
      item = { ...current, aggregatedOutput:bounded((current.aggregatedOutput || '') + (p.delta || '')) };
    }
    if (!item?.id) return false;
    this.items.set(item.id,item); this.revisions.set(item.id,revision); return true;
  }
}

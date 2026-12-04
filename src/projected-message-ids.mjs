import crypto from 'node:crypto';
const internal=/^\s*<(?:codex_internal_context|external_goal_objective|external_codex_apps_|environment_context)(?:\s|>|_)/;
const publicPhase=phase=>phase==null||['commentary','final_answer'].includes(phase);
const signature=(phase,text)=>crypto.createHash('sha256').update(JSON.stringify([phase??null,text])).digest('hex');

// Older native history assigns item-N to public messages, while notifications
// carry their saved native IDs. Confirm the ordinal, turn, phase and exact text
// against public rollout records before replacing an ID. Never guess by text.
export class ProjectedMessageIds{
  constructor({limit=10000}={}){this.limit=limit;this.ordinal=0;this.turnId=null;this.records=new Map();this.waiting=new Map();this.seen=new Set();}
  bucket(key){if(!this.waiting.has(key))this.waiting.set(key,{ids:[],ordinals:[]});while(this.waiting.size>this.limit)this.waiting.delete(this.waiting.keys().next().value);return this.waiting.get(key);}
  consume(record){
    const p=record.payload||{};
    if(record.type==='event_msg'&&p.type==='task_started'){this.turnId=p.turn_id;this.waiting.clear();return;}
    if(record.type==='event_msg'&&p.type==='user_message'&&typeof p.message==='string'&&!internal.test(p.message)){
      if(p.message.trim()||['images','local_images','audio','local_audio'].some(key=>p[key]?.length))this.ordinal++;
      return;
    }
    if(record.type==='event_msg'&&p.type==='agent_message'&&typeof p.message==='string'&&p.message&&publicPhase(p.phase)){
      const ordinal=++this.ordinal,key=signature(p.phase,p.message),bucket=this.bucket(key);
      const item={turnId:this.turnId,signature:key,id:bucket.ids.shift()};this.records.set(ordinal,item);
      if(!item.id)bucket.ordinals.push(ordinal);
      if(!bucket.ids.length&&!bucket.ordinals.length)this.waiting.delete(key);
      while(this.records.size>this.limit)this.records.delete(this.records.keys().next().value);
      return;
    }
    if(record.type!=='response_item'||p.type!=='message'||p.role!=='assistant'||p.channel==='analysis'||!publicPhase(p.phase)||!/^[-\w]{1,200}$/.test(p.id||'')||this.seen.has(p.id))return;
    const content=p.content;if(!Array.isArray(content)||content.some(part=>!['output_text','text'].includes(part.type)||typeof part.text!=='string'))return;
    this.seen.add(p.id);while(this.seen.size>this.limit)this.seen.delete(this.seen.values().next().value);
    const key=signature(p.phase,content.map(part=>part.text).join('')),bucket=this.bucket(key),ordinal=bucket.ordinals.shift();
    if(ordinal!==undefined){const item=this.records.get(ordinal);if(item)item.id=p.id;}else bucket.ids.push(p.id);
    if(!bucket.ids.length&&!bucket.ordinals.length)this.waiting.delete(key);
  }
  resolve(item,turnId){
    const match=item.type==='agentMessage'&&/^item-(\d+)$/.exec(item.id);if(!match)return item.id;
    const record=this.records.get(Number(match[1]));
    return record?.id&&record.turnId===turnId&&record.signature===signature(item.phase,item.text)?record.id:item.id;
  }
}

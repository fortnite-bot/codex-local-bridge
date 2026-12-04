import crypto from 'node:crypto';

const messageTypes=new Set(['userMessage','agentMessage']);
const fingerprint=text=>crypto.createHash('sha256').update(text).digest('hex');

// Match the native projection's public ordinal, turn, phase and full content.
// Never identify a tool by its command text or equate two repeated messages.
export class ProjectedToolHistory {
  constructor({limit=10000}={}){this.limit=limit;this.ordinal=0;this.anchors=new Map();this.turns=new Map();}
  message(row,text,phase){
    const key='item-'+(++this.ordinal);
    if(!row)return;
    this.anchors.set(key,{row,hash:fingerprint(text),phase:phase??null});
    while(this.anchors.size>this.limit)this.anchors.delete(this.anchors.keys().next().value);
  }
  add(row){
    if(!row.turnId)return;
    let rows=this.turns.get(row.turnId);if(!rows)this.turns.set(row.turnId,rows=[]);
    rows.push(row);
    while(this.turns.size>this.limit)this.turns.delete(this.turns.keys().next().value);
  }
  recover(turn){
    if(turn.status!=='completed'||!turn.items.length||!turn.items.every(item=>messageTypes.has(item.type)&&/^item-\d+$/.test(item.id)))return turn;
    const rows=this.turns.get(turn.id);if(!rows)return turn;
    const native=new Map();
    for(const item of turn.items){
      const anchor=this.anchors.get(item.id),row=anchor?.row;
      if(!row||row.turnId!==turn.id||row.item.type!==item.type)return turn;
      let text;
      if(item.type==='agentMessage'){
        if((item.phase??null)!==anchor.phase)return turn;
        text=item.text;
      }else{
        if(!Array.isArray(item.content)||item.content.some(part=>part.type!=='text'||typeof part.text!=='string'))return turn;
        text=item.content.map(part=>part.text).join('');
        if(row.item.clientId&&row.item.clientId!==item.clientId)return turn;
      }
      if(typeof text!=='string'||fingerprint(text)!==anchor.hash||native.has(row.item.id))return turn;
      native.set(row.item.id,item);
    }
    const messages=rows.filter(row=>messageTypes.has(row.item.type));
    if(messages.length!==native.size||messages.some(row=>!native.has(row.item.id)))return turn;
    if(messages.some((row,index)=>native.get(row.item.id)!==turn.items[index]))return turn;
    const tools=rows.filter(row=>row.item.type==='savedToolCall'&&!row.item.hidden);
    // A turn completion can precede its last disk flush. Wait for the file event;
    // a partial saved command must not replace a completed native tool card.
    if(!tools.length||tools.some(row=>row.item.status==='Running'))return turn;
    const toolRows=new Set(tools);
    return {...turn,items:rows.filter(row=>native.has(row.item.id)||toolRows.has(row)).map(row=>native.get(row.item.id)||{...row.item,bridgeRecoveredTurn:turn.id})};
  }
}

export class RequestDismissals{
  constructor(storage=globalThis.localStorage){this.storage=storage;try{const saved=JSON.parse(storage.getItem('bridge-dismissed-requests')||'[]');this.keys=new Set(Array.isArray(saved)?saved.filter(key=>typeof key==='string').slice(-1000):[]);}catch{this.keys=new Set();}}
  key(thread,id){return JSON.stringify([thread,id]);}
  has(thread,id){return this.keys.has(this.key(thread,id));}
  set(thread,id,value){const key=this.key(thread,id);if(value)this.keys.add(key);else this.keys.delete(key);while(this.keys.size>1000)this.keys.delete(this.keys.values().next().value);try{this.storage.setItem('bridge-dismissed-requests',JSON.stringify([...this.keys]));}catch{}}
}

export class HomeAttention{
  constructor(container,{dismissals,open,changed}){Object.assign(this,{container,dismissals,open,changed});this.groups=[];this.seen=new Set();}
  receive(value,{home=true,auto=true}={}){this.groups=value.data||[];this.render(home);const active=this.groups.filter(group=>group.requests.some(request=>!this.dismissals.has(group.threadId,request.id)));if(home&&auto&&!value.incomplete&&active.length===1){const group=active[0],fresh=group.requests.filter(request=>!this.dismissals.has(group.threadId,request.id)&&!this.seen.has(this.dismissals.key(group.threadId,request.id)));if(fresh.length){this.stayHome();this.open(group.threadId);}}}
  stayHome(){for(const group of this.groups)for(const request of group.requests)this.seen.add(this.dismissals.key(group.threadId,request.id));}
  render(home=true){
    const el=(tag,text)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node;};
    this.container.replaceChildren();this.container.hidden=!home||!this.groups.length;if(this.container.hidden)return;
    const active=this.groups.filter(group=>group.requests.some(request=>!this.dismissals.has(group.threadId,request.id)));
    const title=el('h2',active.length?`${active.length} ${active.length===1?'chat needs':'chats need'} your answer`:'Saved for later');this.container.append(title);
    for(const group of this.groups){
      for(const request of group.requests){
        const dismissed=this.dismissals.has(group.threadId,request.id),card=el('article');card.className='attention-card';card.dataset.requestId=request.id;
        const heading=el('strong',group.title),open=el('button','Answer');open.type='button';open.onclick=()=>{this.dismissals.set(group.threadId,request.id,false);this.changed();this.open(group.threadId);};
        card.append(heading);if(!dismissed)card.append(el('p',request.label));else card.append(el('small','Saved for later'));card.append(open);
        if(!dismissed){const close=el('button','×');close.type='button';close.className='attention-dismiss';close.setAttribute('aria-label','Dismiss question for '+group.title);close.onclick=()=>{this.dismissals.set(group.threadId,request.id,true);this.stayHome();this.changed();};card.append(close);}
        else card.classList.add('attention-dismissed');this.container.append(card);
      }
    }
  }
}

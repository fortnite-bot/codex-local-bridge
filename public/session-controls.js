const byId=id=>document.getElementById(id);
export function sessionControls({api,getDetail,refresh,notice,requestId,archived}) {
  let editingThread=null,archiving=false;
  async function goalAction(action,fields={}) {
    const threadId=action==='edit'?editingThread:getDetail()?.thread.id;
    if(!threadId)return;
    const result=await api('/api/threads/'+threadId+'/goal',{requestId:requestId(),action,...fields});
    await refresh();return result;
  }
  byId('pause-goal').onclick=()=>goalAction('pause').catch(e=>notice(e.message,true));
  byId('delete-goal').onclick=()=>goalAction('delete').catch(e=>notice(e.message,true));
  byId('edit-goal').onclick=()=>{
    const detail=getDetail();if(!detail?.goal)return;
    editingThread=detail.thread.id;byId('goal-text').value=detail.goal.objective;
    byId('goal-budget').value=detail.goal.tokenBudget || '';
    byId('goal-error').textContent='';byId('goal-dialog').showModal();
  };
  byId('cancel-goal').onclick=()=>{editingThread=null;byId('goal-dialog').close();};
  byId('goal-form').onsubmit=async event=>{
    event.preventDefault();
    try {
      await goalAction('edit',{objective:byId('goal-text').value,...(byId('goal-budget').value?{tokenBudget:Number(byId('goal-budget').value)}:{})});
      editingThread=null;byId('goal-dialog').close();
    }catch(error){byId('goal-error').textContent=error.message;}
  };
  const closeChatMenu=()=>{byId('chat-options').hidden=true;byId('chat-actions').setAttribute('aria-expanded','false');};
  byId('chat-actions').onclick=()=>{
    const open=byId('chat-options').hidden;byId('chat-options').hidden=!open;
    byId('chat-actions').setAttribute('aria-expanded',String(open));
  };
  document.addEventListener('pointerdown',event=>{if(!event.target.closest('.chat-actions'))closeChatMenu();});
  document.addEventListener('keydown',event=>{if(event.key==='Escape')closeChatMenu();});
  byId('archive-chat').onclick=async()=>{
    closeChatMenu();
    const threadId=getDetail()?.thread.id;if(!threadId)return;
    archiving=true;byId('archive-chat').disabled=true;
    try{await api('/api/threads/'+threadId+'/archive',{requestId:requestId()});await archived(threadId);}
    catch(error){notice(error.message,true);}
    finally{archiving=false;byId('archive-chat').disabled=!getDetail()?.thread.id;}
  };
  const changePlan=async enabled=>{
    const detail=getDetail();if(!detail?.controlled)return;
    byId('plan-mode').disabled=true;
    try{await api('/api/threads/'+detail.thread.id+'/settings',{requestId:requestId(),planMode:enabled});byId('composer-options').hidden=true;byId('composer-more').setAttribute('aria-expanded','false');await refresh();}
    catch(error){notice(error.message,true);}
    finally{byId('plan-mode').disabled=false;}
  };
  byId('plan-mode').onclick=()=>changePlan(false);
  byId('enable-plan').onclick=()=>changePlan(true);
  const ready=document.createElement('section');ready.className='plan-ready';ready.hidden=true;ready.setAttribute('aria-label','Implement this plan');
  const title=document.createElement('strong');title.textContent='Implement this plan?';
  const implement=document.createElement('button');implement.type='button';implement.textContent='Yes, implement this plan';
  const revise=document.createElement('button');revise.type='button';revise.className='subtle';revise.textContent='No, tell Codex what to do differently';
  ready.append(title,implement,revise);byId('composer').before(ready);
  let candidate=null,implementing=false;const dismissed=new Set();
  revise.onclick=()=>{if(candidate)dismissed.add(candidate.planId);ready.hidden=true;byId('message').focus();};
  implement.onclick=async()=>{
    if(!candidate||implementing)return;const chosen={...candidate};implementing=true;implement.disabled=true;
    try{await api('/api/threads/'+chosen.threadId+'/implement-plan',{requestId:requestId(),planId:chosen.planId,turnId:chosen.turnId});dismissed.add(chosen.planId);await refresh();}
    catch(error){notice(error.message,true);}
    finally{implementing=false;implement.disabled=false;}
  };
  return detail=>{
    byId('archive-chat').disabled=archiving||!detail?.thread.id;
    const goal=detail?.goal;
    byId('goal-panel').hidden=!goal;
    if(goal){
      byId('goal-state').textContent='Goal · '+({active:'Running',paused:'Paused',blocked:'Blocked',complete:'Complete',usageLimited:'Usage limit',budgetLimited:'Budget limit'}[goal.status] || goal.status);
      byId('goal-summary').textContent=goal.objective;
      byId('goal-objective').textContent=goal.objective;
      byId('goal-usage').textContent=(goal.tokensUsed || 0).toLocaleString()+(goal.tokenBudget?' / '+goal.tokenBudget.toLocaleString():'')+' tokens · '+Math.round((goal.timeUsedSeconds || 0)/60)+' min';
      byId('pause-goal').hidden=goal.status!=='active';
      for(const id of ['pause-goal','edit-goal','delete-goal']){
        byId(id).disabled=!detail.controlled;
        byId(id).title=detail.controlled?'':'Connect this chat through Bridge to change its goal.';
      }
    }
    const plan=detail?.settings?.collaborationMode?.mode==='plan';
    byId('plan-mode').setAttribute('aria-pressed',String(plan));
    byId('plan-mode').title=(plan?'Disable':'Enable')+' Plan mode';
    byId('plan-mode').hidden=!detail?.controlled||!plan;
    byId('enable-plan').hidden=plan;byId('enable-plan').disabled=!detail?.controlled;
    byId('message').placeholder=plan?'Describe your task to generate a plan…':'Work with Codex';
    const latest=detail?.turns?.[0];
    const entry=detail?.items?.find(entry=>{const item=entry.item||entry;return ['plan','userMessage'].includes(item.type)&&(entry.turnId||item.bridgeTurnId)===latest?.id;});
    candidate=(entry?.item||entry)?.type==='plan'?{threadId:detail.thread.id,turnId:latest.id,planId:(entry.item||entry).id}:null;
    ready.hidden=!candidate||Boolean(detail?.activeTurn)||latest?.status!=='completed'||dismissed.has(candidate.planId);
    implement.disabled=implementing||!detail?.controlled;
  };
}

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
  byId('plan-mode').onclick=async()=>{
    const detail=getDetail();if(!detail?.controlled)return;
    byId('plan-mode').disabled=true;
    try{await api('/api/threads/'+detail.thread.id+'/settings',{requestId:requestId(),planMode:detail.settings?.collaborationMode?.mode!=='plan'});await refresh();}
    catch(error){notice(error.message,true);}
    finally{byId('plan-mode').disabled=false;}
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
    byId('plan-mode').hidden=!detail?.controlled;
  };
}

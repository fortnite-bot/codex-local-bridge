export function localScheduleValue(date,timeZone){
  const p=Object.fromEntries(new Intl.DateTimeFormat('sv-SE',{timeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(date).map(part=>[part.type,part.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`;
}
export function suggestedScheduleZone(fallback='UTC'){
  try{return new Intl.DateTimeFormat().resolvedOptions().timeZone||fallback;}catch{return fallback;}
}
export function scheduleZones(selected){
  let zones=[];try{zones=Intl.supportedValuesOf?.('timeZone')||[];}catch{}
  return [...new Set([selected,'UTC',...zones])].sort();
}
export function scheduleMaximum(now,timeZone){
  const local=localScheduleValue(now,timeZone),[year,month,day]=local.slice(0,10).split('-').map(Number);
  const next=new Date(Date.UTC(year,month,1)),last=new Date(Date.UTC(year,month+1,0)).getUTCDate();
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth()+1).padStart(2,'0')}-${String(Math.min(day,last)).padStart(2,'0')}${local.slice(10)}`;
}
export function creditsResetTime(windows,now){
  const future=(windows||[]).filter(w=>Number.isSafeInteger(w.resetsAt)&&w.resetsAt*1000>now);
  const exhausted=future.filter(w=>w.remainingPercent===0);
  if(!future.length)return null;
  // If several limits are exhausted, wait until all have reset.
  return (exhausted.length?Math.max(...exhausted.map(w=>w.resetsAt)):Math.min(...future.map(w=>w.resetsAt)))*1000+60000;
}

const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const keys=(value,allowed)=>object(value)&&Object.keys(value).every(key=>allowed.includes(key));
const text=value=>typeof value==='string'&&value.length>0&&value.length<=16384;
const paths=value=>value==null||Array.isArray(value)&&value.length<=1000&&value.every(text);

export function approvalChoices(params){
  const labels={accept:params.grantRoot?'Allow requested access':'Allow once',acceptForSession:'Allow for this session',decline:'Decline',cancel:'Cancel'};
  const available=Array.isArray(params.availableDecisions)?params.availableDecisions:['accept','decline'];
  return available.filter((decision,index)=>typeof decision==='string'&&Object.hasOwn(labels,decision)&&available.indexOf(decision)===index).map(decision=>({decision,label:labels[decision]}));
}

export function reviewPermissions(profile){
  let supported=keys(profile,['network','fileSystem']);const lines=[],grant={};
  if(profile?.network!=null){
    const network=profile.network;
    supported&&=keys(network,['enabled'])&&(network.enabled===null||typeof network.enabled==='boolean');
    lines.push('Internet access: '+(network.enabled===true?'requested':network.enabled===false?'disabled':'unchanged'));
    grant.network=network;
  }
  if(profile?.fileSystem!=null){
    const files=profile.fileSystem;
    supported&&=keys(files,['read','write','entries','globScanMaxDepth'])&&paths(files.read)&&paths(files.write);
    supported&&=files.globScanMaxDepth===undefined||Number.isSafeInteger(files.globScanMaxDepth)&&files.globScanMaxDepth>=0;
    for(const mode of ['read','write'])if(Array.isArray(files[mode]))for(const path of files[mode])lines.push((mode==='read'?'Read: ':'Write: ')+path);
    if(files.entries!==undefined){
      supported&&=Array.isArray(files.entries)&&files.entries.length<=1000;
      for(const entry of Array.isArray(files.entries)?files.entries:[]){
        const path=entry?.path;
        let valid=keys(entry,['path','access'])&&['read','write','deny'].includes(entry.access)&&object(path);
        if(path?.type==='path')valid&&=keys(path,['type','path'])&&text(path.path);
        else if(path?.type==='glob_pattern')valid&&=keys(path,['type','pattern'])&&text(path.pattern);
        else if(path?.type==='special'){
          const value=path.value;
          valid&&=keys(path,['type','value'])&&object(value)&&keys(value,['kind','path','subpath'])&&['root','minimal','project_roots','tmpdir','slash_tmp','unknown'].includes(value.kind);
          if(value?.kind==='unknown')valid&&=text(value.path);
          if(value?.subpath!=null)valid&&=text(value.subpath);
        }else valid=false;
        supported&&=valid;
        lines.push(String(entry?.access||'Access')+': '+(path?.path||path?.pattern||JSON.stringify(path?.value??path)));
      }
    }
    if(files.globScanMaxDepth!==undefined)lines.push('Maximum glob scan depth: '+files.globScanMaxDepth);
    grant.fileSystem=files;
  }
  supported&&=Object.keys(grant).length>0;
  return {supported,grant,text:lines.join('\n')||'No additional access specified.'};
}

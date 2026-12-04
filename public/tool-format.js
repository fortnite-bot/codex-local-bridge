// Public tool records have several shapes across Codex versions. Only unwrap
// known shell wrappers. A compound or computed command keeps its original form.
export function shellCommand(command) {
  if (Array.isArray(command)) {
    const index = command.findIndex(arg=>/^(?:-command|-lc|-c|\/c)$/i.test(arg));
    return (index >= 0 ? command.slice(index+1) : command).join(' ');
  }
  const text = String(command || '').trim();
  const match = /^(?:"[^"\r\n]*(?:powershell|pwsh|cmd|bash|sh)(?:\.exe)?"|'[^'\r\n]*(?:powershell|pwsh|cmd|bash|sh)(?:\.exe)?'|(?:\S*[\\/])?(?:powershell|pwsh|cmd|bash|sh)(?:\.exe)?)\s+(?:(?:-noprofile|-noninteractive|-nologo)\s+)*(?:-command|-lc|-c|\/c)\s+([\s\S]+)$/i.exec(text);
  if (!match) return text;
  const arg=match[1];
  return /^"[^"]*"$/.test(arg) || /^'[^']*'$/.test(arg) ? arg.slice(1,-1) : arg;
}

function readJson(text) {
  if (typeof text!=='string' || text.length>512000) return null;
  try { return JSON.parse(text); } catch { return null; }
}

export function describeCall(name, input, label='') {
  const args=typeof input==='string' ? readJson(input) : input;
  if (typeof args?.cmd==='string') return {title:'Shell',command:shellCommand(args.cmd)};
  if (typeof input==='string' && /(?:^|[.])exec$/.test(name)) {
    const commands=[];
    for (const match of input.matchAll(/\btools\.exec_command\s*\(\s*\{\s*(?:cmd|"cmd")\s*:\s*("(?:\\.|[^"\\])*")\s*[,}]/g)) {
      const command=readJson(match[1]);
      if (typeof command==='string') commands.push(shellCommand(command));
    }
    if (commands.length) return {title:'Shell',command:commands.join('\n$ ')};
  }
  const suffix=name.split('.').at(-1);
  const title=({exec:'Tool call',exec_command:'Shell',apply_patch:'File changes',write_stdin:'Terminal',wait:'Wait'})[suffix] || suffix.replaceAll('_',' ');
  return {title,command:label && label!==name && !/^(?:const |let |text\(|await |store\(|import )/.test(label) ? label : ''};
}

export function describeOutput(raw) {
  const output=[], codes=[];
  function append(v,depth) {
    if (depth>7 || v==null) return;
    if (Array.isArray(v)) {
      if(v.length===2 && typeof v[0]==='string' && v[1] && typeof v[1]==='object' && ('output'in v[1] || 'chunk_id'in v[1]))append(v[1],depth+1);
      else for (const part of v) append(part,depth+1);
      return;
    }
    if (typeof v==='object') {
      if (!Object.keys(v).length) return;
      if ('exit_code' in v && Number.isInteger(v.exit_code)) codes.push(v.exit_code);
      if (typeof v.output==='string') output.push(v.output);
      else if ('output' in v) append(v.output,depth+1);
      else if (v.status==='fulfilled') append(v.value,depth+1);
      else if (typeof v.text==='string') append(v.text,depth+1);
      else if ('content' in v) append(v.content,depth+1);
      else if (!('data' in v) && !('image_url' in v)) output.push(JSON.stringify(v,null,2));
      return;
    }
    let text=String(v);
    text=text.replace(/^(?:[ \t]*\r?\n)*[ \t]*(?:Script completed|Script running with cell ID[^\r\n]*)\r?\nWall time:?[^\r\n]*\r?\nOutput:[ \t]*(?:\r?\n|$)/,'');
    const parsed=/^\s*[\[{]/.test(text) && readJson(text);
    if (parsed && !Array.isArray(parsed) && !Object.keys(parsed).length) return;
    if (parsed && (Array.isArray(parsed) || 'chunk_id' in parsed || 'exit_code' in parsed || parsed.type==='input_text')) append(parsed,depth+1);
    else if (text) output.push(text);
  }
  append(raw,0);
  return {output:output.join('\n'),exitCode:codes.find(n=>n!==0) ?? codes[0]};
}

export function toolResults(raw) {
  const results=[];
  function visit(value){
    if(Array.isArray(value)){for(const entry of value)visit(entry);return;}
    if(typeof value==='string'){const parsed=readJson(value);if(parsed)visit(parsed);return;}
    if(!value || typeof value!=='object')return;
    if('chunk_id' in value || 'session_id' in value && 'output' in value){results.push(value);return;}
    if(value.status==='fulfilled'){visit(value.value);return;}
    if(typeof value.text==='string')visit(value.text);
  }
  visit(raw);return results;
}

const vscode=require('vscode'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');

exports.activate=async function(context){
  const {install}=JSON.parse(fs.readFileSync(path.join(context.extensionPath,'bridge.json'),'utf8'));
  const runtime=path.join(install,'runtime');
  const output=vscode.window.createOutputChannel('Codex Bridge');context.subscriptions.push(output);
  async function configure(){
    const extension=vscode.extensions.getExtension('openai.chatgpt');if(!extension)return;
    const properties=extension.packageJSON.contributes?.configuration?.properties;
    const groups=Array.isArray(extension.packageJSON.contributes?.configuration)?extension.packageJSON.contributes.configuration:null;
    if(!properties?.['chatgpt.cliExecutable'] && !groups?.some(g=>g.properties?.['chatgpt.cliExecutable'])){output.appendLine('This Codex version does not expose a CLI override. Existing chats are preserved.');return;}
    const bin=path.join(extension.extensionPath,'bin');
    const candidates=fs.readdirSync(bin).filter(n=>n.startsWith('windows-'));
    const arch=process.arch==='arm64'?'aarch64':'x86_64';
    const platform=candidates.find(n=>n.includes(arch));if(!platform)return;
    const native=path.join(bin,platform,'codex.exe');if(!fs.existsSync(native))return;
    const version=crypto.createHash('sha256').update(extension.extensionPath).digest('hex').slice(0,16);
    const dir=path.join(runtime,'native-adapters',version);fs.mkdirSync(dir,{recursive:true});
    const executable=path.join(dir,'codex-owner.exe');
    if(!fs.existsSync(executable))fs.copyFileSync(path.join(install,'bin/codex-owner.exe'),executable);
    fs.writeFileSync(path.join(dir,'launcher.json'),JSON.stringify({node:path.join(install,'bin/node.exe'),script:path.join(install,'src/owner-proxy.mjs'),nativeCli:native}));
    const settings=vscode.workspace.getConfiguration('chatgpt'),current=settings.get('cliExecutable');
    // The dedicated Bridge editor already uses the shared native backend.
    if(current && path.basename(current).toLowerCase()==='codex-bridge.exe')return;
    if(current!==executable)await settings.update('cliExecutable',executable,vscode.ConfigurationTarget.Global);
    output.appendLine('Native connection configured for Codex '+extension.packageJSON.version+'. Active work is preserved.');
  }
  await configure();
  context.subscriptions.push(vscode.extensions.onDidChange(()=>configure().catch(e=>output.appendLine(e.message))));
};

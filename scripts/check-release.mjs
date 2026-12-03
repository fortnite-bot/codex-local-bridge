import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {ROOT} from '../src/config.mjs';

const files=execFileSync('git',['ls-files','-z'],{cwd:ROOT,encoding:'utf8'}).split('\0').filter(Boolean);
if(!files.length)throw Error('Stage the source tree before checking a release.');
const allowedRoot=new Set(['README.md','LICENSE','SECURITY.md','CONTRIBUTING.md','.gitignore','.gitattributes','package.json','package-lock.json','Start-Bridge.ps1','Open-Bridge-VSCode.ps1','Connect-Phone.ps1','Install-Shortcuts.ps1','Install-Reliable-Bridge.ps1','Connect Phone.cmd','Open Codex Bridge.cmd','Open VS Code through Bridge.cmd']);
const errors=[];
for(const file of files){
  if(!(allowedRoot.has(file)||/^(src|public|test|scripts|docs|editor-owner|\.github)\//.test(file)))errors.push(`${file}: outside source allowlist`);
  if(/(^|\/)(runtime|node_modules|bin|\.env)(\/|$)|\.(exe|dll|vsix|zip|log|jsonl|sqlite\d*|db|pem|key|pfx|png|jpe?g)$/i.test(file))errors.push(`${file}: private/generated artifact`);
  const text=fs.readFileSync(path.join(ROOT,file),'utf8');
  // Report only filenames: a failed privacy check must not print the value.
  if(/C:[\\/]+Users[\\/]+(?!Public\b|Default\b)[\w.-]+|desktop-[a-z0-9]+|https:\/\/[^\s"']+\.ts\.net|\b(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,})\b/i.test(text))errors.push(`${file}: possible personal identifier or credential`);
}
if(errors.length){process.stderr.write(errors.join('\n')+'\n');process.exitCode=1;}
else console.log(`Release source allowlist and privacy checks passed (${files.length} files). Run Gitleaks separately for broader secret detection.`);

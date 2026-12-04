import fs from 'node:fs';
import {ROOT, isMain, projectFiles, sourcePath} from './check-files.mjs';

const allowedRoot = new Set(['README.md', 'AGENTS.md', 'LICENSE', 'SECURITY.md', 'CONTRIBUTING.md', '.gitignore', '.gitattributes', 'package.json', 'package-lock.json', 'Start-Bridge.ps1', 'Open-Bridge-VSCode.ps1', 'Connect-Phone.ps1', 'Install-Shortcuts.ps1', 'Install-Reliable-Bridge.ps1', 'Connect Phone.cmd', 'Open Codex Bridge.cmd', 'Open VS Code through Bridge.cmd']);

export function checkRelease(root = ROOT) {
  const files = projectFiles(root), errors = [];
  if (!files.length) errors.push('No source files found in the Git working tree.');
  for (const file of files) {
    if (!(allowedRoot.has(file) || /^(src|public|test|scripts|docs|editor-owner|\.github)\//.test(file))) errors.push(`${file}: outside source allowlist`);
    if (/(^|\/)(runtime|node_modules|bin|\.env)(\/|$)|\.(exe|dll|vsix|zip|log|jsonl|sqlite\d*|db|pem|key|pfx|png|jpe?g)$/i.test(file)) errors.push(`${file}: private/generated artifact`);
    let text;
    try { text = fs.readFileSync(sourcePath(root, file), 'utf8'); }
    catch { errors.push(`${file}: missing or unsafe source file`); continue; }
    // Report only filenames: a failed privacy check must not print the value.
    if (/C:[\\/]+Users[\\/]+(?!Public\b|Default\b)[\w.-]+|desktop-[a-z0-9]+|https:\/\/[^\s"']+\.ts\.net|\b(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,})\b/i.test(text)) errors.push(`${file}: possible personal identifier or credential`);
  }
  return {files, errors};
}

if (isMain(import.meta.url)) {
  const {files, errors} = checkRelease();
  if (errors.length) { process.stderr.write(errors.join('\n') + '\n'); process.exitCode = 1; }
  else console.log(`Release source allowlist and privacy checks passed (${files.length} tracked and nonignored new files). This checks working-tree contents, not a staged snapshot. Run Gitleaks separately for broader source/history secret detection.`);
}

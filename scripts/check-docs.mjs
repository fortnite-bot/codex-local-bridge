import fs from 'node:fs';
import path from 'node:path';
import {ROOT, isMain, projectFiles, sourcePath} from './check-files.mjs';

// This deliberately checks target paths, not external services or heading slugs.
// Remove code samples so example Markdown is not interpreted as project links.
export function markdownTargets(markdown) {
  let fence = null;
  const prose = markdown.split(/\r?\n/).map(line => {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = null;
      return '';
    }
    return fence ? '' : line;
  }).join('\n').replace(/(`+)[\s\S]*?\1/g, '');
  const targets = [];
  for (const match of prose.matchAll(/!?\[[^\]\n]*\]\(\s*(<[^>\n]+>|[^\s)]+)(?:\s+['"][^\n]*?['"])?\s*\)/g)) targets.push(match[1].replace(/^<|>$/g, ''));
  for (const match of prose.matchAll(/^ {0,3}\[[^\]\n]+\]:\s*(<[^>\n]+>|\S+)/gm)) targets.push(match[1].replace(/^<|>$/g, ''));
  return targets;
}

export function checkDocs(root = ROOT) {
  const files = projectFiles(root).filter(file => /\.md$/i.test(file)), errors = [];
  let checked = 0;
  if (!files.length) errors.push('No Markdown documentation found.');
  for (const file of files) {
    let text;
    try { text = fs.readFileSync(sourcePath(root, file), 'utf8'); }
    catch { errors.push(`${file}: missing or unsafe documentation file`); continue; }
    for (const target of markdownTargets(text)) {
      if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(target)) continue;
      const rawPath = target.split(/[?#]/, 1)[0];
      if (!rawPath) continue;
      let decoded;
      try { decoded = decodeURIComponent(rawPath).replace(/\\([() ])/g, '$1'); }
      catch { errors.push(`${file}: invalid encoding in local link ${target}`); continue; }
      const filename = decoded.startsWith('/') ? path.resolve(root, '.' + decoded) : path.resolve(root, path.dirname(file), decoded);
      const relative = path.relative(root, filename);
      checked++;
      if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) errors.push(`${file}: local link leaves repository: ${target}`);
      else if (!fs.existsSync(filename)) errors.push(`${file}: missing local link target: ${target}`);
    }
  }
  return {files, checked, errors};
}

if (isMain(import.meta.url)) {
  const {files, checked, errors} = checkDocs();
  if (errors.length) { process.stderr.write(errors.join('\n') + '\n'); process.exitCode = 1; }
  else console.log(`Local Markdown link paths passed (${checked} targets in ${files.length} files). External URLs and heading anchors require separate review.`);
}

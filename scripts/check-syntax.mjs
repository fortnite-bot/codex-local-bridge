import {spawnSync} from 'node:child_process';
import {ROOT, isMain, projectFiles, sourcePath} from './check-files.mjs';

export function checkSyntax(root = ROOT) {
  const files = projectFiles(root).filter(file => /\.(?:mjs|cjs|js)$/.test(file));
  const errors = [];
  if (!files.length) errors.push('No JavaScript source files found.');
  for (const file of files) {
    try {
      const result = spawnSync(process.execPath, ['--check', sourcePath(root, file)], {cwd: root, encoding: 'utf8', timeout: 10000});
      if (result.status !== 0) errors.push(`${file}: JavaScript syntax check failed; run node --check on this file for details.`);
    } catch { errors.push(`${file}: missing or unsafe source file`); }
  }
  return {files, errors};
}

if (isMain(import.meta.url)) {
  const {files, errors} = checkSyntax();
  if (errors.length) { process.stderr.write(errors.join('\n') + '\n'); process.exitCode = 1; }
  else console.log(`JavaScript syntax checks passed (${files.length} source, test, companion and browser files).`);
}

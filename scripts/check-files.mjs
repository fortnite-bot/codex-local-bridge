import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {ROOT} from '../src/config.mjs';

export {ROOT};

// Include new source files before staging, but never discover ignored runtime data.
// Tracked files remain included even if a later ignore rule would hide them.
export function projectFiles(root = ROOT) {
  const output = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {cwd: root, encoding: 'utf8'});
  return [...new Set(output.split('\0').filter(Boolean))].sort();
}

export function sourcePath(root, file) {
  const filename = path.resolve(root, file);
  if (!fs.lstatSync(filename).isFile()) throw new Error('not a regular source file');
  const relative = path.relative(fs.realpathSync(root), fs.realpathSync(filename));
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) throw new Error('source file is outside the repository');
  return filename;
}

export function isMain(url) {
  return Boolean(process.argv[1]) && url === pathToFileURL(path.resolve(process.argv[1])).href;
}

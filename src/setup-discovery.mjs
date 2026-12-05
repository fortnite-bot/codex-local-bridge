import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
const { discoverNativeCli } = createRequire(import.meta.url)(
  '../editor-owner/executable-discovery.cjs'
);
const id = (value) =>
  crypto.createHash('sha256').update(value.toLowerCase()).digest('hex').slice(0, 24);
export async function discoverEditors({
  editorRoots,
  extensionRoots,
  arch = process.arch,
  versionOf
} = {}) {
  editorRoots ??= [
    path.join(process.env.LOCALAPPDATA || os.homedir(), 'Programs/Microsoft VS Code'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft VS Code')
  ];
  extensionRoots ??= [
    path.join(os.homedir(), '.vscode/extensions'),
    ...editorRoots.map((root) => path.join(root, 'data/extensions'))
  ];
  const editors = [],
    extensions = [],
    issues = [];
  for (const root of [...new Set(editorRoots)]) {
    try {
      const product = JSON.parse(
        await fs.readFile(path.join(root, 'resources/app/product.json'), 'utf8')
      );
      const metadata = JSON.parse(
        await fs.readFile(path.join(root, 'resources/app/package.json'), 'utf8')
      );
      const executable = path.join(root, 'Code.exe');
      if (
        product.applicationName !== 'code' ||
        (product.quality && product.quality !== 'stable') ||
        !(await fs.stat(executable)).isFile()
      )
        continue;
      editors.push({
        id: id(executable),
        path: executable,
        cli: path.join(root, 'bin/code.cmd'),
        version: metadata.version,
        label: 'Microsoft VS Code ' + metadata.version,
        extensionsRoot: path.join(root, 'data/extensions')
      });
    } catch (error) {
      if (error.code !== 'ENOENT') issues.push('editor_unreadable');
    }
  }
  for (const root of [...new Set(extensionRoots)]) {
    let entries,
      obsolete = {};
    try {
      entries = await fs.readdir(root, { withFileTypes: true });
    } catch (error) {
      if (error.code !== 'ENOENT') issues.push('extensions_unreadable');
      continue;
    }
    try {
      obsolete = JSON.parse(await fs.readFile(path.join(root, '.obsolete'), 'utf8'));
    } catch {}
    for (const entry of entries) {
      if (
        !entry.isDirectory() ||
        entry.isSymbolicLink() ||
        !entry.name.startsWith('openai.chatgpt-') ||
        obsolete[entry.name]
      )
        continue;
      try {
        const native = discoverNativeCli(path.join(root, entry.name), { arch });
        const cliVersion = versionOf ? await versionOf(native.path) : null;
        if (versionOf && !/^codex(?:-cli)? [0-9][A-Za-z0-9.+-]*$/.test(cliVersion))
          throw Error('Unexpected CLI version');
        extensions.push({
          ...native,
          id: id(native.extensionPath),
          cliVersion: cliVersion?.replace(/^codex(?:-cli)? /, ''),
          label: 'Codex ' + native.version + (cliVersion ? ' · ' + cliVersion : '')
        });
      } catch {
        issues.push('codex_unverified');
      }
    }
  }
  return {
    editors,
    extensions,
    issues: [...new Set(issues)],
    state: !editors.length
      ? 'editor_missing'
      : !extensions.length
        ? 'codex_missing'
        : editors.length > 1 || extensions.length > 1
          ? 'choice_required'
          : 'detected'
  };
}
export async function validateWorkspace(directory) {
  if (typeof directory !== 'string' || !path.isAbsolute(directory))
    throw Error('Choose a workspace using Browse.');
  const real = await fs.realpath(directory),
    stat = await fs.stat(real);
  if (!stat.isDirectory()) throw Error('Choose an accessible workspace folder.');
  await fs.access(real, fs.constants.R_OK | fs.constants.W_OK);
  return real;
}

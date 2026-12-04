import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parse } from 'acorn';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sha = (value) => crypto.createHash('sha256').update(value).digest('hex');

// Static source inspection only. Never load the extension, attach a debugger,
// open a user database, evaluate native code or invoke a draft operation.
export function inspectNativeDraftContract({ version, source }, target) {
  const methods = {};
  const nodes = [parse(source, { ecmaVersion: 'latest', sourceType: 'script' })];
  while (nodes.length) {
    const node = nodes.pop();
    if (!node || typeof node !== 'object') continue;
    if (node.type === 'MethodDefinition' && Object.hasOwn(target.methods, node.key?.name))
      methods[node.key.name] = sha(source.slice(node.start, node.end));
    for (const child of Object.values(node))
      if (Array.isArray(child))
        nodes.push(...child.filter((value) => value && typeof value === 'object'));
      else if (child && typeof child === 'object') nodes.push(child);
  }
  const sourceSha256 = sha(source),
    artifactMatches = version === target.version && sourceSha256 === target.extensionMainSha256;
  const methodsMatch = Object.entries(target.methods).every(
    ([name, digest]) => methods[name] === digest
  );
  return {
    version: /^[0-9.]+$/.test(version) ? version : 'unknown',
    sourceSha256,
    methods,
    artifactMatches,
    methodsMatch,
    persistedEntryCasObserved: artifactMatches && methodsMatch,
    writeEnabled: false,
    reason: 'live_composer_revision_unavailable',
    missingGuarantees: target.missingGuarantees
  };
}
export async function inspectExtension(directory) {
  const manifest = JSON.parse(await fs.readFile(path.join(directory, 'package.json'), 'utf8'));
  if (
    manifest.name !== 'chatgpt' ||
    manifest.publisher !== 'openai' ||
    typeof manifest.main !== 'string'
  )
    throw Error('Choose an official Codex extension package.');
  const base = await fs.realpath(directory),
    main = await fs.realpath(path.resolve(base, manifest.main));
  if (!main.startsWith(base + path.sep))
    throw Error('Extension entry point is outside its package.');
  const targets = JSON.parse(
    await fs.readFile(path.join(root, 'docs/compatibility-targets.json'), 'utf8')
  );
  return inspectNativeDraftContract(
    { version: manifest.version, source: await fs.readFile(main, 'utf8') },
    targets.nativeDraft
  );
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 4 || process.argv[2] !== '--extension') {
    console.error(
      'Use node scripts/check-native-drafts.mjs --extension <official-extension-directory>'
    );
    process.exitCode = 1;
  } else
    inspectExtension(process.argv[3])
      .then((result) => console.log(JSON.stringify(result, null, 2)))
      .catch(() => {
        console.error('Native draft contract could not be inspected. No native state was changed.');
        process.exitCode = 1;
      });
}

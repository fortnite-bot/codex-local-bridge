const fs = require('node:fs'),
  path = require('node:path');
// Shared by the loaded companion and setup. Never choose the first of several
// architecture matches or substitute a CLI from another extension installation.
function discoverNativeCli(extensionPath, { arch = process.arch } = {}) {
  const metadata = JSON.parse(fs.readFileSync(path.join(extensionPath, 'package.json'), 'utf8'));
  if (
    metadata.publisher !== 'openai' ||
    metadata.name !== 'chatgpt' ||
    typeof metadata.version !== 'string'
  )
    throw Error('The official Codex extension could not be verified.');
  const architecture = { x64: 'x86_64', arm64: 'aarch64' }[arch];
  if (!architecture) throw Error('This Windows architecture is unsupported.');
  const bin = path.join(extensionPath, 'bin');
  const candidates = fs
    .readdirSync(bin, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() &&
        !entry.isSymbolicLink() &&
        entry.name.startsWith('windows-') &&
        entry.name.split('-').includes(architecture)
    )
    .map((entry) => path.join(bin, entry.name, 'codex.exe'))
    .filter((file) => {
      try {
        return fs.lstatSync(file).isFile();
      } catch {
        return false;
      }
    });
  if (candidates.length !== 1)
    throw Error(
      candidates.length
        ? 'Several matching Codex executables were found. Select the intended official extension in setup.'
        : 'No matching Windows Codex executable was found.'
    );
  return { path: candidates[0], version: metadata.version, extensionPath };
}
module.exports = { discoverNativeCli };

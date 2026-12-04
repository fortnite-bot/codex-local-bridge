import fs from 'node:fs';
import path from 'node:path';

const buildPattern = /^[a-f0-9]{20}$/;
const retentionMs = 30 * 86400000;

// Only generated files with known names are disposable. Unknown contents,
// links, incomplete scans and the active/recent generations are retained.
export function pruneWebBuilds(
  directory,
  activeId,
  files,
  { now = Date.now(), limit = 1000 } = {}
) {
  if (
    !buildPattern.test(activeId) ||
    !Array.isArray(files) ||
    files.some((name) => typeof name !== 'string' || path.basename(name) !== name)
  )
    throw Error('Invalid browser build inventory.');
  const root = path.resolve(directory),
    stat = fs.lstatSync(root);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error('Invalid browser build directory.');
  const entries = fs.readdirSync(root);
  if (entries.length > limit) return { removed: 0, incomplete: true };
  const known = new Set(files),
    builds = [];
  for (const id of entries) {
    if (!buildPattern.test(id)) continue;
    const target = path.join(root, id),
      info = fs.lstatSync(target);
    if (info.isDirectory() && !info.isSymbolicLink()) builds.push({ id, target, info });
  }
  builds.sort((a, b) => b.info.mtimeMs - a.info.mtimeMs || a.id.localeCompare(b.id));
  const keep = new Set([activeId, ...builds.slice(0, 2).map((build) => build.id)]);
  let removed = 0;
  for (const build of builds) {
    if (keep.has(build.id) || now - build.info.mtimeMs < retentionMs) continue;
    const names = fs.readdirSync(build.target);
    if (names.some((name) => !known.has(name))) continue;
    const snapshot = names.map((name) => ({
      name,
      stat: fs.lstatSync(path.join(build.target, name))
    }));
    if (snapshot.some((row) => !row.stat.isFile() || row.stat.isSymbolicLink())) continue;
    const current = fs.lstatSync(build.target);
    if (
      current.ino !== build.info.ino ||
      current.dev !== build.info.dev ||
      current.mtimeMs !== build.info.mtimeMs ||
      current.isSymbolicLink()
    )
      continue;
    // Each target stays immediately below the verified build root. Never use
    // recursive deletion: an unexpected new file leaves the directory intact.
    if (path.dirname(build.target) !== root) throw Error('Browser build escaped its root.');
    for (const row of snapshot) fs.unlinkSync(path.join(build.target, row.name));
    try {
      fs.rmdirSync(build.target);
      removed++;
    } catch (error) {
      if (!['ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error;
    }
  }
  return { removed, incomplete: false };
}

// Requests renew an old build's lease at most once per day, with no timer.
export function createBuildLease(directory, { now = Date.now } = {}) {
  const renewed = new Map();
  return (id) => {
    if (!buildPattern.test(id)) return;
    const at = now();
    if (at - (renewed.get(id) ?? -Infinity) < 86400000) return;
    const target = path.join(directory, id),
      stat = fs.lstatSync(target);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error('Invalid browser build lease.');
    fs.utimesSync(target, at / 1000, at / 1000);
    if (renewed.size >= 1000) renewed.clear();
    renewed.set(id, at);
  };
}

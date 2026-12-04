import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
export async function atomicJson(file, value) {
  const temporary = file + '.' + crypto.randomUUID() + '.tmp';
  try {
    const handle = await fs.open(temporary, 'wx', 0o600);
    try {
      await handle.writeFile(JSON.stringify(value, null, 2) + '\n');
      await handle.sync();
    } finally {
      await handle.close();
    }
    const deadline = Date.now() + 1500;
    while (true) {
      try {
        await fs.rename(temporary, file);
        break;
      } catch (error) {
        if (
          process.platform !== 'win32' ||
          !['EPERM', 'EBUSY', 'EACCES'].includes(error.code) ||
          Date.now() >= deadline
        )
          throw error;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    }
  } finally {
    await fs.rm(temporary, { force: true });
  }
}
export async function jsonFile(file, fallback) {
  try {
    return JSON.parse((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
  } catch (error) {
    if (error.code === 'ENOENT' && fallback !== undefined) return fallback;
    throw Object.assign(
      Error('An installation record is missing or damaged. No replacement was made.', {
        cause: error
      }),
      { code: 'installation_record_invalid', record: path.basename(file) }
    );
  }
}
export function contained(root, filename) {
  const base = path.resolve(root),
    target = path.resolve(filename),
    relative = path.relative(base, target);
  if (
    !relative ||
    relative === '..' ||
    relative.startsWith('..' + path.sep) ||
    path.isAbsolute(relative)
  )
    throw Error('The operation escaped its owned installation directory.');
  return target;
}
export async function ordinaryTree(root) {
  const stat = await fs.lstat(root);
  if (!stat.isDirectory() || stat.isSymbolicLink())
    throw Error('An owned installation directory is linked or unavailable.');
}
export async function lifecycleState(root) {
  const file = path.join(root, 'data/lifecycle.json'),
    state = await jsonFile(file, { format: 1, desired: 'stopped' });
  if (state.format !== 1 || !['running', 'stopped', 'maintenance'].includes(state.desired))
    throw Error('The lifecycle intent is damaged; no process was started.');
  return state;
}
export async function setLifecycle(root, desired) {
  if (!['running', 'stopped', 'maintenance'].includes(desired))
    throw Error('Invalid lifecycle intent.');
  const file = path.join(root, 'data/lifecycle.lock'),
    until = Date.now() + 5000;
  let handle;
  while (!handle) {
    try {
      handle = await fs.open(file, 'wx', 0o600);
    } catch (error) {
      const retryable =
        error.code === 'EEXIST' ||
        (process.platform === 'win32' && ['EPERM', 'EACCES', 'EBUSY'].includes(error.code));
      if (!retryable || Date.now() >= until)
        throw Error(
          'Lifecycle ownership is busy or uncertain. Use recovery after its owner exits.'
        );
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }
  try {
    await handle.writeFile(
      JSON.stringify({ format: 1, pid: process.pid, nonce: crypto.randomUUID() })
    );
    await handle.sync();
    const previous = await lifecycleState(root),
      next = { ...previous, format: 1, desired };
    if (desired === 'maintenance' && previous.desired !== 'maintenance')
      next.priorDesired = previous.desired;
    if (desired !== 'maintenance') delete next.priorDesired;
    await atomicJson(path.join(root, 'data/lifecycle.json'), next);
  } finally {
    await handle.close();
    await fs.unlink(file);
  }
}

export async function reclaimAbandonedMaintenance(root, port, lifecycle = false) {
  await ordinaryTree(root);
  const file = lifecycle
    ? path.join(root, 'data/lifecycle.lock')
    : path.join(root, 'maintenance.lock');
  let before;
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4096)
      throw Error('Maintenance ownership is damaged.');
    before = await fs.readFile(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
  let owner;
  try {
    owner = JSON.parse(before);
    if (
      owner.format !== 1 ||
      !Number.isSafeInteger(owner.pid) ||
      owner.pid < 1 ||
      typeof owner.nonce !== 'string'
    )
      throw Error();
  } catch {
    throw Error('Maintenance ownership is damaged; no lock was removed.');
  }
  const process = await port.processState(owner.pid);
  if (process.alive !== false)
    throw Error(
      'The previous maintenance owner is still present or uncertain. No process or lock was changed.'
    );
  if ((await fs.readFile(file, 'utf8')) !== before)
    throw Error('Maintenance ownership changed during recovery.');
  await fs.unlink(file);
  return true;
}

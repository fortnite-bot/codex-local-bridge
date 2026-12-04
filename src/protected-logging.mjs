import fs from 'node:fs';
import path from 'node:path';
import { format } from 'node:util';
import crypto from 'node:crypto';
import { isProtected, protectedPurpose } from './protected-storage.mjs';

export const logMagic = Buffer.from('CBLOG001');
export function appendProtectedLog(file, value, cipher) {
  if (!cipher) throw Error('Protected logging requires server storage access.');
  let prefix = logMagic;
  if (fs.existsSync(file)) {
    const fd = fs.openSync(file, 'r'),
      head = Buffer.alloc(8);
    let size;
    try {
      fs.readSync(fd, head, 0, 8, 0);
      size = fs.fstatSync(fd).size;
    } finally {
      fs.closeSync(fd);
    }
    if (head.equals(logMagic)) prefix = Buffer.alloc(0);
    else if (size) {
      if (!isProtected(head)) throw Error('Plaintext diagnostic downgrade refused.');
      const old = cipher.open(fs.readFileSync(file), protectedPurpose(file)),
        record = cipher.seal(old, 'log:' + path.basename(file)),
        length = Buffer.alloc(4);
      length.writeUInt32BE(record.length);
      const temporary = file + '.' + crypto.randomUUID() + '.tmp';
      fs.writeFileSync(temporary, Buffer.concat([logMagic, length, record]), {
        flag: 'wx',
        mode: 0o600,
        flush: true
      });
      fs.renameSync(temporary, file);
      prefix = Buffer.alloc(0);
    }
  }
  const record = cipher.seal(Buffer.from(value), 'log:' + path.basename(file)),
    length = Buffer.alloc(4);
  length.writeUInt32BE(record.length);
  fs.appendFileSync(file, Buffer.concat([prefix, length, record]), { mode: 0o600, flush: true });
}
export function readProtectedLog(file, cipher) {
  const bytes = fs.readFileSync(file);
  if (!bytes.subarray(0, 8).equals(logMagic)) throw Error('Invalid protected diagnostic log.');
  const records = [];
  let offset = 8;
  while (offset < bytes.length) {
    if (offset + 4 > bytes.length) throw Error('Truncated protected diagnostic log.');
    const size = bytes.readUInt32BE(offset);
    offset += 4;
    if (size < 8 || size > 64 * 1024 * 1024 + 1024 || offset + size > bytes.length)
      throw Error('Invalid protected diagnostic record.');
    records.push(cipher.open(bytes.subarray(offset, offset + size), 'log:' + path.basename(file)));
    offset += size;
  }
  return Buffer.concat(records);
}
export function installProtectedLogging(runtime, cipher) {
  const file = path.join(runtime, 'server-private.cblog');
  const write = (...values) => {
    try {
      appendProtectedLog(file, new Date().toISOString() + ' ' + format(...values) + '\n', cipher);
    } catch {
      process.stderr.write('Protected diagnostic storage is unavailable.\n');
    }
  };
  for (const name of ['log', 'warn', 'error', 'info', 'debug']) console[name] = write;
  process.on('uncaughtException', (error) => {
    write(error);
    process.exit(1);
  });
  process.on('unhandledRejection', (error) => {
    write(error);
    process.exit(1);
  });
}

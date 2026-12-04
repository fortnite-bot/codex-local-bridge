import fs from 'node:fs';
import crypto from 'node:crypto';
import { StringDecoder } from 'node:string_decoder';

const damaged = (line) =>
  Error(
    `Receipt storage is damaged at line ${line}. Reconcile delivery history before restoring a consistent backup; do not delete receipts to retry.`
  );
export function readReceiptFile(file) {
  const entries = new Map();
  let records = 0,
    bytes = 0,
    line = 0,
    partial = '',
    trailingNewline = true;
  if (!fs.existsSync(file)) return { entries, records, bytes, trailingNewline };
  const consume = (text) => {
    line++;
    if (!text.trim()) return;
    let record;
    try {
      record = JSON.parse(text);
    } catch {
      throw damaged(line);
    }
    if (
      !record ||
      Array.isArray(record) ||
      typeof record !== 'object' ||
      typeof record.id !== 'string' ||
      !/^[a-zA-Z0-9_-]{16,100}$/.test(record.id) ||
      typeof record.fingerprint !== 'string' ||
      !/^[a-f0-9]{64}$/.test(record.fingerprint) ||
      typeof record.operation !== 'string' ||
      !record.operation ||
      !['pending', 'complete', 'uncertain'].includes(record.state)
    )
      throw damaged(line);
    const previous = entries.get(record.id);
    if (previous && previous.fingerprint !== record.fingerprint) throw damaged(line);
    entries.set(record.id, record);
    records++;
  };
  const fd = fs.openSync(file, 'r'),
    buffer = Buffer.alloc(64 * 1024),
    decoder = new StringDecoder('utf8');
  try {
    let count;
    while ((count = fs.readSync(fd, buffer, 0, buffer.length, null))) {
      bytes += count;
      const parts = (partial + decoder.write(buffer.subarray(0, count))).split('\n');
      partial = parts.pop();
      for (const text of parts) {
        if (text.length > 8 * 1024 * 1024) throw damaged(line + 1);
        consume(text);
      }
      if (partial.length > 8 * 1024 * 1024) throw damaged(line + 1);
    }
    partial += decoder.end();
    trailingNewline = !partial.length;
    if (partial.trim()) consume(partial);
  } finally {
    fs.closeSync(fd);
  }
  return { entries, records, bytes, trailingNewline };
}

export async function writeReceiptSnapshot(file, entries) {
  const temporary = file + '.' + crypto.randomUUID() + '.compact',
    handle = await fs.promises.open(temporary, 'wx', 0o600);
  let bytes = 0;
  try {
    for (const entry of entries) {
      const line = JSON.stringify(entry) + '\n';
      await handle.writeFile(line);
      bytes += Buffer.byteLength(line);
    }
    await handle.sync();
    await handle.close();
    await fs.promises.rename(temporary, file);
    return bytes;
  } catch (error) {
    await handle.close().catch(() => {});
    await fs.promises.unlink(temporary).catch(() => {});
    throw error;
  }
}

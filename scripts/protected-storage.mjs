import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { logMagic, readProtectedLog } from '../src/protected-logging.mjs';
import {
  loadStorageCipher,
  recoverStorageCipher,
  installRecoveredKey,
  readProtectedFile
} from '../src/protected-storage.mjs';

// Local operator tool, deliberately not an HTTP endpoint. Passwords and keys
// never appear in arguments, environment variables, or diagnostic output.
export async function readPassphrase() {
  if (process.stdin.isTTY)
    throw Error(
      'Provide the recovery passphrase through redirected standard input, not a command argument.'
    );
  let value = '';
  for await (const chunk of process.stdin) {
    value += chunk;
    if (Buffer.byteLength(value) > 1026) throw Error('Recovery passphrase is too long.');
  }
  return value.replace(/\r?\n$/, '');
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [action, runtimeArg, fileArg, ...extra] = process.argv.slice(2);
    if (
      !runtimeArg ||
      !fileArg ||
      extra.length ||
      !['export-key', 'import-key', 'read'].includes(action)
    )
      throw Error(
        'Usage: protected-storage.mjs export-key|import-key|read <runtime-directory> <file>.'
      );
    const runtime = fs.realpathSync(runtimeArg),
      file = path.resolve(fileArg);
    if (action === 'export-key') {
      const cipher = loadStorageCipher(runtime),
        bytes = cipher.recovery(await readPassphrase());
      fs.writeFileSync(file, bytes, { flag: 'wx', mode: 0o600, flush: true });
      process.stdout.write(
        'Encrypted recovery key saved. Store it separately from its passphrase.\n'
      );
    } else if (action === 'import-key') {
      const cipher = recoverStorageCipher(fs.readFileSync(file), await readPassphrase());
      installRecoveredKey(runtime, cipher);
      process.stdout.write(
        'Storage key recovered for this Windows user. Delivery remains subject to restore review.\n'
      );
    } else {
      if (path.dirname(file) !== runtime)
        throw Error('Read accepts only files directly inside the selected runtime.');
      const cipher = loadStorageCipher(runtime),
        bytes = fs.readFileSync(file);
      process.stdout.write(
        bytes.subarray(0, 8).equals(logMagic)
          ? readProtectedLog(file, cipher)
          : readProtectedFile(file, cipher)
      );
    }
  } catch (error) {
    process.stderr.write(error.message + '\n');
    process.exitCode = 1;
  }
}

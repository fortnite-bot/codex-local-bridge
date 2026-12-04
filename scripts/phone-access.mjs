import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PhoneAccessPolicy } from '../src/phone-access.mjs';
import { loadStorageCipher } from '../src/protected-storage.mjs';

export function phoneAccessMain(args = process.argv.slice(2)) {
  const [action, flag, directory, ...extra] = args;
  if (
    !['disable', 're-pair'].includes(action) ||
    flag !== '--runtime' ||
    typeof directory !== 'string' ||
    !path.isAbsolute(directory) ||
    extra.length
  )
    throw Error(
      'Use phone-access.mjs disable|re-pair --runtime <absolute-active-runtime-directory>.'
    );
  const runtime = fs.realpathSync(directory),
    token = fs.readFileSync(path.join(runtime, 'access-token'), 'utf8').trim(),
    cipher = loadStorageCipher(runtime);
  const policy = new PhoneAccessPolicy({ runtime, token, cipher });
  const result = action === 'disable' ? policy.disable() : policy.enable({ operation: 're-pair' });
  console.log(JSON.stringify(result));
  return result;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    phoneAccessMain();
  } catch {
    console.error(
      'Phone access could not be changed. Verify the active runtime, original storage key and protected policy. No backend credential was changed.'
    );
    process.exitCode = 1;
  }
}

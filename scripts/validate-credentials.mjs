import path from 'node:path';
import { secrets } from '../src/config.mjs';
try {
  if (process.argv.length !== 3 || !path.isAbsolute(process.argv[2]))
    throw Error('An absolute runtime directory is required.');
  secrets(process.argv[2]);
} catch {
  // Deliberately no paths or supplied token bytes, even through PowerShell.
  console.log(
    'Existing Bridge credentials are missing or damaged. Restore the original pair from protected backup before setup or upgrade.'
  );
  process.exitCode = 1;
}

import path from 'node:path';
import { parseArgs } from 'node:util';
import { createInstallation, stagePayload, verifyPayload } from '../src/installation-payload.mjs';

// Deliberately no default target and no activation command until the Windows
// owned-process host adapter is implemented and independently exercised.
try {
  const { values, positionals } = parseArgs({
    options: { root: { type: 'string' }, bundle: { type: 'string' }, sha256: { type: 'string' } },
    allowPositionals: true
  });
  const [command] = positionals;
  if (
    positionals.length !== 1 ||
    !['create', 'stage', 'verify'].includes(command) ||
    (command !== 'verify' && !path.isAbsolute(values.root || '')) ||
    (command !== 'create' && !path.isAbsolute(values.bundle || ''))
  )
    throw Error(
      'Use create --root <new-absolute-directory>, or stage --root <directory> --bundle <directory> --sha256 <digest>, or verify --bundle <directory> --sha256 <digest>.'
    );
  if (command === 'create') {
    await createInstallation(values.root);
    console.log(
      'Created an empty staging installation. No startup or system settings were changed.'
    );
  } else if (command === 'stage')
    console.log(JSON.stringify(await stagePayload(values.root, values.bundle, values.sha256)));
  else {
    const result = await verifyPayload(values.bundle, values.sha256);
    console.log(
      JSON.stringify({
        version: result.version,
        distribution: result.distribution,
        dataSchema: result.dataSchema
      })
    );
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

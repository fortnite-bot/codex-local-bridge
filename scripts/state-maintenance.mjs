import fs from 'node:fs/promises';
import path from 'node:path';
import { verifyStateBackup, restoreStateBackup } from '../src/state-backup.mjs';
import { recoverStorageCipher, installRecoveredKey } from '../src/protected-storage.mjs';
import { readPassphrase } from './protected-storage.mjs';

const [action, ...args] = process.argv.slice(2),
  options = {};
try {
  for (let i = 0; i < args.length; i += 2) {
    if (
      !['--runtime', '--backup', '--trusted-key', '--destination', '--recovery-key'].includes(
        args[i]
      ) ||
      !args[i + 1] ||
      args[i + 1].startsWith('--') ||
      options[args[i]]
    )
      throw Error('Invalid maintenance arguments.');
    options[args[i]] = args[i + 1];
  }
  if (['backup', 'compact'].includes(action)) {
    if (!options['--runtime'] || Object.keys(options).length !== 1)
      throw Error('Use backup or compact with --runtime <active-runtime-directory>.');
    const runtime = path.resolve(options['--runtime']),
      config = JSON.parse(await fs.readFile(path.join(runtime, 'config.json'), 'utf8')),
      token = (await fs.readFile(path.join(runtime, 'access-token'), 'utf8')).trim();
    if (!Number.isInteger(config.webPort) || config.webPort < 1024 || config.webPort > 65535)
      throw Error('Invalid active Bridge port.');
    const { randomUUID } = await import('node:crypto'),
      response = await fetch(`http://127.0.0.1:${config.webPort}/api/maintenance/${action}`, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId: randomUUID() }),
        signal: AbortSignal.timeout(120000)
      }),
      result = await response.json();
    if (!response.ok) throw Error(result.error || 'Bridge maintenance failed.');
    console.log(JSON.stringify(result, null, 2));
  } else if (['verify', 'restore'].includes(action)) {
    if (
      !options['--backup'] ||
      !options['--trusted-key'] ||
      Object.keys(options).length !==
        (action === 'restore' ? 3 : 2) + (options['--recovery-key'] ? 1 : 0) ||
      (action === 'restore' && !options['--destination'])
    )
      throw Error(
        'Use verify/restore with --backup <directory> --trusted-key <public-key.pem> and, for restore, --destination <new-runtime-directory>.'
      );
    const key = await fs.readFile(options['--trusted-key']);
    const cipher = options['--recovery-key']
      ? recoverStorageCipher(await fs.readFile(options['--recovery-key']), await readPassphrase())
      : undefined;
    if (action === 'verify') {
      const manifest = await verifyStateBackup(options['--backup'], key, { cipher });
      console.log(
        JSON.stringify({
          verified: true,
          backupId: manifest.backupId,
          fileCount: manifest.files.length
        })
      );
    } else {
      const result = await restoreStateBackup(options['--backup'], options['--destination'], key, {
        cipher
      });
      if (cipher) installRecoveredKey(options['--destination'], cipher);
      console.log(JSON.stringify(result));
    }
  } else
    throw Error(
      'Usage: state-maintenance.mjs backup|compact --runtime <directory>, or verify|restore --backup <directory> --trusted-key <public-key.pem> [--destination <new-runtime-directory>].'
    );
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

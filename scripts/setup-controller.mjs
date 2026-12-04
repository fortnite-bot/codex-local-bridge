import fs from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import { parseArgs } from 'node:util';
import { SetupFlow } from '../src/setup-flow.mjs';
import { SetupOperations } from '../src/setup-operations.mjs';
import { WindowsInstallPort } from '../src/windows-install-port.mjs';
import { InstallationHost } from '../src/installation-control.mjs';
import { lifecycleState } from '../src/install-files.mjs';
const { values } = parseArgs({
  options: {
    installation: { type: 'string' },
    bundle: { type: 'string' },
    sha256: { type: 'string' },
    background: { type: 'boolean' },
    fixture: { type: 'string' }
  }
});
if (!path.isAbsolute(values.installation || '') || !path.isAbsolute(values.bundle || ''))
  throw Error('An explicit installation and packaged payload are required.');
let operations;
if (values.fixture) {
  const fixture = JSON.parse(await fs.readFile(values.fixture, 'utf8'));
  if (fixture.fixture !== true) throw Error('Synthetic GUI fixture marker is required.');
  const { FixtureSetupOperations } = await import('../src/setup-fixture.mjs');
  operations = new FixtureSetupOperations(fixture);
} else
  operations = new SetupOperations({
    root: values.installation,
    bundle: values.bundle,
    manifestSha256: values.sha256,
    port: new WindowsInstallPort({ scripts: path.join(values.bundle, 'scripts') })
  });
if (values.background) {
  if ((await lifecycleState(values.installation)).desired === 'running') await operations.resume();
} else {
  const flow = new SetupFlow(operations, { fixture: Boolean(values.fixture) }),
    input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of input) {
    let id = null;
    try {
      if (line.length > 16384) throw Error('Setup request is too large.');
      const request = JSON.parse(line);
      id = request.id;
      if (!Number.isSafeInteger(id) || typeof request.action !== 'string')
        throw Error('Invalid setup request.');
      const value = await flow.handle(request.action, request.input || {});
      process.stdout.write(JSON.stringify({ id, ok: true, value }) + '\n');
    } catch {
      process.stdout.write(
        JSON.stringify({
          id,
          ok: false,
          error:
            'The setup operation could not complete. Recheck the selected components; existing state was retained.'
        }) + '\n'
      );
    }
  }
}

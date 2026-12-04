import path from 'node:path';
import { parseArgs } from 'node:util';
import { SetupOperations } from '../src/setup-operations.mjs';
import { healthReport } from '../src/health-report.mjs';
try {
  const { values } = parseArgs({ options: { installation: { type: 'string' } } });
  if (!path.isAbsolute(values.installation || ''))
    throw Error('Use --installation with the intended absolute installation directory.');
  const operations = new SetupOperations({ root: values.installation, port: {} });
  console.log(JSON.stringify(healthReport(await operations.health()), null, 2));
} catch {
  console.error(
    'Read-only diagnostics could not inspect the selected installation. No configuration or credentials were changed.'
  );
  process.exitCode = 1;
}

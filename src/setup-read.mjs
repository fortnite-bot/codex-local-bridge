import { localDeviceRead } from '../scripts/device-control.mjs';
import { readCredential } from './config.mjs';
import path from 'node:path';
const endpoints = new Set(['/api/health', '/api/storage', '/api/devices']);
// Read-only consumer of the core API. Authentication stays in device-control
// and the production server; this boundary only bounds setup's response size/time.
export async function readSetupState(
  runtime,
  target,
  { fetchImpl = fetch, timeout = 3000, maxBytes = 1024 * 1024 } = {}
) {
  if (
    !endpoints.has(target) ||
    !Number.isSafeInteger(timeout) ||
    timeout < 1 ||
    timeout > 10000 ||
    !Number.isSafeInteger(maxBytes) ||
    maxBytes < 1 ||
    maxBytes > 1024 * 1024
  )
    throw Error('Unsupported setup inspection.');
  readCredential(path.join(runtime, 'access-token'));
  return localDeviceRead(runtime, target, {
    fetch: async (url, options) => {
      const response = await fetchImpl(url, {
        ...options,
        signal: AbortSignal.timeout(timeout),
        redirect: 'error'
      });
      const chunks = [];
      let size = 0;
      try {
        if (Number(response.headers.get('content-length')) > maxBytes)
          throw Error('Inspection response is too large.');
        if (response.body)
          for await (const chunk of response.body) {
            size += chunk.length;
            if (size > maxBytes) throw Error('Inspection response is too large.');
            chunks.push(chunk);
          }
        return new Response(Buffer.concat(chunks), { status: response.status });
      } catch {
        await response.body?.cancel().catch(() => {});
        throw Error('Setup inspection is unavailable.');
      }
    }
  });
}

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { localDeviceRequest, localDeviceRead } from './device-control.mjs';
import { loadStorageCipher, readProtectedFile } from '../src/protected-storage.mjs';
import { SecureChannel, encryptedProtocol } from '../src/channel-crypto.mjs';

export async function supervisorMain(args = process.argv.slice(2)) {
  const [action, ...rest] = args,
    options = {};
  if (!['list', 'start', 'prompt', 'stop', 'close', 'watch'].includes(action))
    throw Error(
      'Use chat-supervisor.mjs list|start|prompt|stop|close|watch --runtime <directory> [--parent <main-chat>] [--input <encrypted-request-file>].'
    );
  for (let i = 0; i < rest.length; i += 2) {
    if (!['--runtime', '--parent', '--input'].includes(rest[i]) || !rest[i + 1] || options[rest[i]])
      throw Error('Invalid supervisor arguments.');
    options[rest[i]] = rest[i + 1];
  }
  if (!options['--runtime']) throw Error('Choose the active Bridge runtime.');
  const runtime = fs.realpathSync(options['--runtime']),
    parent = options['--parent'];
  if (parent && !/^[a-zA-Z0-9_-]{1,120}$/.test(parent)) throw Error('Invalid main chat.');
  if (action === 'list') {
    const result = await localDeviceRead(
      runtime,
      '/api/supervisors' + (parent ? '?parentThreadId=' + encodeURIComponent(parent) : '')
    );
    console.log(
      JSON.stringify(
        {
          memory: result.memory,
          data: result.data.map((g) => ({
            ...g,
            workers: g.workers.map(({ taskText, ...w }) => w)
          }))
        },
        null,
        2
      )
    );
    return;
  }
  if (action === 'watch') {
    if (!parent) throw Error('Choose --parent for event streaming.');
    const config = JSON.parse(fs.readFileSync(path.join(runtime, 'config.json'))),
      token = fs.readFileSync(path.join(runtime, 'access-token'), 'utf8').trim();
    const origin = `http://${config.webHost === '::1' ? '[::1]' : '127.0.0.1'}:${config.webPort}`;
    const ws = new WebSocket(origin.replace(/^http/, 'ws') + '/api/live', encryptedProtocol, {
        origin,
        headers: { Authorization: 'Bearer ' + token }
      }),
      channel = new SecureChannel('client');
    await new Promise((resolve, reject) => {
      const deadline = setTimeout(() => {
        ws.close();
        reject(Error('Supervisor event stream did not open.'));
      }, 10000);
      ws.once('error', () => {
        clearTimeout(deadline);
        reject(Error('Supervisor event stream unavailable.'));
      });
      ws.on('open', async () => {
        try {
          ws.send(await channel.offer());
        } catch {
          ws.close();
        }
      });
      ws.on('message', async (bytes) => {
        try {
          if (!channel.ready) {
            await channel.handshake(bytes);
            clearTimeout(deadline);
            ws.send(await channel.seal({ id: 1, subscribe: parent }));
            console.log(JSON.stringify({ stream: 'connected', parentThreadId: parent }));
            return;
          }
          const frame = await channel.open(bytes),
            e = frame.event;
          if (
            e?.method.startsWith('bridge/supervisor') ||
            (e?.method === 'bridge/childTranscript' && e.params?.kind === 'bridge') ||
            e?.method === 'bridge/childStreamLimit'
          ) {
            const value = structuredClone(e);
            if (value.params.group) for (const w of value.params.group.workers) delete w.taskText;
            console.log(JSON.stringify(value));
          }
        } catch {
          ws.close();
          reject(Error('Invalid supervisor stream.'));
        }
      });
      ws.once('close', () => {
        clearTimeout(deadline);
        resolve();
      });
    });
    return;
  }
  let value = {};
  if (options['--input'])
    value = JSON.parse(
      readProtectedFile(path.resolve(options['--input']), loadStorageCipher(runtime))
    );
  if (action !== 'start' && !parent) throw Error('Choose --parent for this action.');
  if (['start', 'prompt', 'stop'].includes(action) && !options['--input'])
    throw Error(
      'Provide an encrypted --input file. Prompts are never accepted on the command line.'
    );
  if (
    options['--input'] &&
    (typeof value.requestId !== 'string' || !/^[a-zA-Z0-9_-]{16,100}$/.test(value.requestId))
  )
    throw Error(
      'The encrypted request must retain its original requestId for safe reconciliation.'
    );
  value.requestId ??= crypto.randomUUID();
  const endpoint = action === 'start' ? '/api/supervisors' : `/api/supervisors/${parent}/${action}`;
  const result = await localDeviceRequest(runtime, endpoint, value);
  if (result.workers) for (const w of result.workers) delete w.taskText;
  console.log(JSON.stringify(result, null, 2));
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  supervisorMain().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });

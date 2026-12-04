import fs from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

export async function acquireStorageStartup(runtime, config) {
  let helper,
    released = false;
  const release = () => {
    if (released) return;
    released = true;
    helper?.stdin.end();
  };
  if (process.platform === 'win32') {
    const root = (await fs.realpath(runtime)).toLowerCase(),
      name =
        'Global\\CodexBridge.Storage.' + crypto.createHash('sha256').update(root).digest('hex');
    const script = `$ErrorActionPreference='Stop';$m=[Threading.Mutex]::new($false,'${name}');$held=$false;try{try{$held=$m.WaitOne(30000)}catch [Threading.AbandonedMutexException]{$held=$true};if(!$held){exit 2};[Console]::WriteLine('ACQUIRED');[Console]::Out.Flush();while([Console]::OpenStandardInput().ReadByte() -ne -1){}}finally{if($held){$m.ReleaseMutex()};$m.Dispose()}`;
    helper = spawn(
      path.join(
        process.env.SystemRoot || 'C:\\Windows',
        'System32/WindowsPowerShell/v1.0/powershell.exe'
      ),
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }
    );
    try {
      await new Promise((resolve, reject) => {
        let text = '';
        const timer = setTimeout(() => reject(Error('Storage startup lock timed out.')), 35000);
        helper.stdout.on('data', (chunk) => {
          text += chunk;
          if (text.includes('ACQUIRED')) {
            clearTimeout(timer);
            resolve();
          }
        });
        helper.once('error', () => {
          clearTimeout(timer);
          reject(Error('Storage startup lock is unavailable.'));
        });
        helper.once('exit', () => {
          clearTimeout(timer);
          reject(Error('Storage startup lock was not acquired.'));
        });
      });
    } catch (error) {
      release();
      helper.kill();
      throw error;
    }
  }
  const busy = await new Promise((resolve) => {
    const socket = net.connect(config.webPort, config.webHost);
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(1000, () => finish(true));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
  if (busy) {
    release();
    throw Error('Bridge port is already in use; protected storage was not changed.');
  }
  return { release };
}

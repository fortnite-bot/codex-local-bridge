import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { readProtectedFile, writeProtectedFile } from './protected-storage.mjs';

const digest = (token) => crypto.createHash('sha256').update(token).digest('hex');

// Local operator control, independent of native/backend ownership. A browser
// cannot re-enable itself. Re-pair deliberately replaces only browser access.
export class PhoneAccessPolicy {
  constructor({ runtime, token, cipher }) {
    if (
      typeof token !== 'string' ||
      token.length < 24 ||
      token.length > 512 ||
      /\s/.test(token) ||
      !cipher
    )
      throw Error('Valid existing phone access credentials and protected storage are required.');
    Object.assign(this, { runtime, token, cipher, file: path.join(runtime, 'phone-access.cbe') });
  }
  read() {
    if (!fs.existsSync(this.file)) return { version: 1, disabled: false };
    let value;
    try {
      const stat = fs.lstatSync(this.file);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4096) throw Error();
      value = JSON.parse(readProtectedFile(this.file, this.cipher));
      if (
        value.version !== 1 ||
        typeof value.disabled !== 'boolean' ||
        typeof value.generation !== 'string' ||
        !Number.isFinite(Date.parse(value.changedAt)) ||
        (!value.disabled && !/^[a-f0-9]{64}$/.test(value.tokenHash))
      )
        throw Error();
    } catch {
      throw Error(
        'Phone access policy is damaged. Recover the protected policy before re-pairing.'
      );
    }
    return value;
  }
  available() {
    if (this.watchFailed) return false;
    try {
      let stamp;
      try {
        const stat = fs.lstatSync(this.file);
        stamp = [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':');
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        stamp = 'absent';
      }
      if (stamp !== this.cachedStamp) {
        this.cachedState = this.read();
        this.cachedStamp = stamp;
      }
      const state = this.cachedState;
      return !state.disabled && (!state.tokenHash || state.tokenHash === digest(this.token));
    } catch {
      return false;
    }
  }
  disable() {
    this.read(); // Never overwrite damaged state as an implicit repair.
    writeProtectedFile(
      this.file,
      Buffer.from(
        JSON.stringify({
          version: 1,
          disabled: true,
          generation: crypto.randomUUID(),
          changedAt: new Date().toISOString()
        })
      ),
      this.cipher
    );
    return { disabled: true, nativeWorkContinues: true };
  }
  enable({ operation } = {}) {
    if (operation !== 're-pair')
      throw Error('Explicit local re-pair is required to enable phone access.');
    this.disable();
    const token = crypto.randomBytes(32).toString('base64url'),
      target = path.join(this.runtime, 'access-token'),
      temporary = target + '.' + crypto.randomUUID() + '.tmp';
    try {
      fs.writeFileSync(temporary, token + '\n', { flag: 'wx', mode: 0o600, flush: true });
      fs.renameSync(temporary, target);
    } finally {
      if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
    }
    // The old process remains disabled because it holds the previous token.
    // Only a deliberate owned-web restart can load the new credential.
    writeProtectedFile(
      this.file,
      Buffer.from(
        JSON.stringify({
          version: 1,
          disabled: false,
          generation: crypto.randomUUID(),
          changedAt: new Date().toISOString(),
          tokenHash: digest(token)
        })
      ),
      this.cipher
    );
    return {
      disabled: false,
      restartRequired: true,
      rePairRequired: true,
      nativeWorkContinues: true
    };
  }
  watch(closeBrowserConnections) {
    const closeIfDisabled = () => {
      if (!this.available()) closeBrowserConnections();
    };
    let watcher;
    try {
      watcher = fs.watch(this.runtime, { persistent: false }, (_event, name) => {
        if (String(name) === 'phone-access.cbe') {
          this.cachedStamp = null;
          closeIfDisabled();
        }
      });
      watcher.on('error', () => {
        this.watchFailed = true;
        watcher.close();
        closeBrowserConnections();
      });
    } catch {
      this.watchFailed = true;
      closeBrowserConnections();
    }
    return () => watcher?.close();
  }
}

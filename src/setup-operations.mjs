import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import QRCode from 'qrcode';
import {
  verifyPayload,
  readInstallation,
  createInstallation,
  stagePayload,
  activatePayload,
  recoverActivation
} from './installation-payload.mjs';
import { discoverEditors, validateWorkspace } from './setup-discovery.mjs';
import { tailscaleReadiness, ownedRouteStillMatches } from './tailscale-readiness.mjs';
import {
  atomicJson,
  jsonFile,
  lifecycleState,
  setLifecycle,
  reclaimAbandonedMaintenance
} from './install-files.mjs';
import { validateConfig, secrets, readCredential } from './config.mjs';
import { InstallationHost } from './installation-control.mjs';
import { loadStorageCipher, readProtectedFile } from './protected-storage.mjs';
import { healthDisplay } from './health-report.mjs';
import { localDeviceOperator } from '../scripts/device-control.mjs';
import { readSetupState } from './setup-read.mjs';
const hash = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
// Only the protected local operator identity may be omitted from phone pairing.
// Browser names and fingerprint fields are supplied by the browser itself.
export function pairingDevices(rows, local) {
  return rows
    .filter((row) => !(local && row.id === local.deviceId && row.keyId === local.keyId))
    .map(({ id, keyId, status, createdAt }) => ({ id, keyId, status, createdAt }));
}
export class SetupOperations {
  constructor({ root, bundle, manifestSha256, port, phonePolicy, readState = readSetupState }) {
    Object.assign(this, { root, bundle, manifestSha256, port, phonePolicy, readState });
    this.data = path.join(root, 'data');
    this.host = new InstallationHost(root, port);
  }
  async initialize() {
    let installed = false,
      config;
    try {
      await readInstallation(this.root);
      installed = true;
      config = await jsonFile(path.join(this.data, 'config.json'), null);
    } catch (error) {
      try {
        await fs.access(this.root);
        throw Error(
          'The destination already exists and is not a verified versioned installation. Existing state was not adopted.'
        );
      } catch (check) {
        if (check.code !== 'ENOENT') throw check;
      }
    }
    const manifest = await this.verify();
    return {
      installed,
      release: {
        version: manifest.version,
        sourceCommit: manifest.sourceCommit,
        signing: manifest.signing || 'unsigned',
        node: manifest.node || null,
        validationOnly: manifest.validationOnly === true
      },
      settings: config
        ? {
            workspace: config.workspaces[0],
            timeZone: config.timeZone || 'Europe/Amsterdam',
            keepAwake: config.keepAwake || 'never',
            startup: config.startAtSignIn === true,
            httpsPort: config.publicOrigin ? Number(new URL(config.publicOrigin).port || 443) : 8443
          }
        : {},
      health: installed ? await this.health() : null
    };
  }
  async policy() {
    if (this.phonePolicy) return this.phonePolicy;
    let Policy;
    try {
      Policy = (await import('./phone-access.mjs')).PhoneAccessPolicy;
    } catch {
      throw Error(
        'Core phone-access controls are unavailable. Use a complete matching Bridge release.'
      );
    }
    return new Policy({
      runtime: this.data,
      token: readCredential(path.join(this.data, 'access-token')),
      cipher: loadStorageCipher(this.data)
    });
  }
  async verify() {
    return verifyPayload(this.bundle, this.manifestSha256);
  }
  async discover() {
    return discoverEditors({ versionOf: (file) => this.port.version(file) });
  }
  async install(values, discovery) {
    const manifest = await this.verify(),
      editor = discovery.editors.find((row) => row.id === values.editorId),
      extension = discovery.extensions.find((row) => row.id === values.extensionId);
    if (!editor || !extension)
      throw Error('Editor selection changed. Recheck installed components.');
    const workspace = await validateWorkspace(values.workspace);
    let state;
    try {
      state = await readInstallation(this.root);
    } catch {
      await createInstallation(this.root);
      state = await readInstallation(this.root);
    }
    await this.port.protect(this.root, state.id);
    let generateCredentials = false,
      config = await jsonFile(path.join(this.data, 'config.json'), null);
    if (config) {
      secrets(this.data);
      validateConfig(config);
    } else {
      if (state.active || state.transaction?.previous)
        throw Error(
          'The active configuration is missing. Restore the original protected backup before setup.'
        );
      const present = await Promise.all(
        ['access-token', 'backend-token'].map(async (name) => {
          try {
            await fs.access(path.join(this.data, name));
            return true;
          } catch (error) {
            if (error.code !== 'ENOENT') throw error;
            return false;
          }
        })
      );
      if (present.some(Boolean)) secrets(this.data);
      else generateCredentials = true;
      config = {
        configVersion: 1,
        backendHost: '127.0.0.1',
        webHost: '127.0.0.1',
        allowLan: false,
        allowedHosts: [],
        workspaces: [],
        ...(await this.port.allocatePorts())
      };
    }
    const next = validateConfig({
      ...config,
      configVersion: 1,
      codexPath: extension.path,
      editorPath: editor.path,
      workspaces: [workspace, ...config.workspaces.filter((item) => item !== workspace)],
      timeZone: values.timeZone,
      keepAwake: values.keepAwake,
      startAtSignIn: values.startup
    });
    const candidate = {
      id: manifest.version + '-' + this.manifestSha256.slice(0, 12),
      manifest: this.manifestSha256
    };
    try {
      await verifyPayload(path.join(this.root, 'versions', candidate.id), candidate.manifest);
    } catch {
      await stagePayload(this.root, this.bundle, this.manifestSha256);
    }
    try {
      readCredential(path.join(this.data, 'host-token'));
    } catch (error) {
      try {
        await fs.access(path.join(this.data, 'host-token'));
        throw error;
      } catch (check) {
        if (check.code !== 'ENOENT') throw check;
        await fs.writeFile(
          path.join(this.data, 'host-token'),
          crypto.randomBytes(32).toString('base64url'),
          { flag: 'wx', mode: 0o600 }
        );
      }
    }
    if (generateCredentials)
      for (const name of ['access-token', 'backend-token'])
        await fs.writeFile(
          path.join(this.data, name),
          crypto.randomBytes(32).toString('base64url'),
          { flag: 'wx', mode: 0o600 }
        );
    await atomicJson(path.join(this.data, 'config.json'), next);
    const app = path.join(this.root, 'Bridge.exe'),
      resources = await jsonFile(path.join(this.data, 'owned-resources.json'), { format: 1 });
    try {
      const current = await fs.readFile(app);
      if (!resources.bootstrapHash || hash(current) !== resources.bootstrapHash)
        throw Error('The application entry point is not owned by this installation.');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const bytes = await fs.readFile(path.join(this.bundle, 'bin/bridge-app.exe'));
      await fs.writeFile(app, bytes, { flag: 'wx' });
      resources.bootstrapHash = hash(bytes);
    }
    await atomicJson(path.join(this.data, 'owned-resources.json'), resources);
    const finishResources = async () => {
      if (values.companions)
        resources.companions = await this.port.installCompanions({
          root: this.root,
          id: state.id,
          payload: path.join(this.root, 'versions', candidate.id),
          editor,
          extension
        });
      await this.port.startup(this.root, state.id, values.startup);
      resources.startupValue = this.port.startupValue(this.root);
      await this.port.shortcut(this.root, state.id);
      resources.shortcut = true;
      resources.editor = editor;
      await atomicJson(path.join(this.data, 'owned-resources.json'), resources);
    };
    if (state.transaction) await recoverActivation(this.root, this.host);
    state = await readInstallation(this.root);
    if (state.active && (await lifecycleState(this.root)).desired === 'stopped') {
      await finishResources();
      await atomicJson(path.join(this.data, 'pending-update.json'), candidate);
      return {
        version: manifest.version,
        ready: false,
        staged: true,
        running: false,
        requiresStart: true
      };
    }
    if (!state.active) await setLifecycle(this.root, 'running');
    if (state.active?.id === candidate.id) await this.host.startDeliberately();
    else await activatePayload(this.root, candidate, this.host);
    await finishResources();
    return {
      version: manifest.version,
      ready: true,
      companions: values.companions ? 'installed' : 'not_installed'
    };
  }
  async config() {
    return jsonFile(path.join(this.data, 'config.json'));
  }
  async tailscale(values = {}) {
    const file = await this.port.tailscalePath();
    if (!file) return tailscaleReadiness({ available: false });
    let status, serve;
    try {
      status = JSON.parse((await this.port.run(file, ['status', '--json'])).stdout);
      serve = JSON.parse((await this.port.run(file, ['serve', 'status', '--json'])).stdout);
    } catch {
      return tailscaleReadiness({ available: true });
    }
    const config = await this.config();
    return tailscaleReadiness({
      status,
      serve,
      origin: config.publicOrigin,
      webPort: config.webPort,
      httpsPort: values.httpsPort || 8443
    });
  }
  async createRoute(values) {
    const ready = await this.tailscale(values);
    if (ready.code !== 'needs_route') return ready;
    const file = await this.port.tailscalePath();
    let check = await this.tailscale(values);
    if (check.code !== 'needs_route') return check;
    await atomicJson(path.join(this.data, 'owned-route.json'), {
      format: 1,
      created: false,
      host: ready.host,
      target: ready.target,
      port: ready.port
    });
    try {
      await this.port.run(file, ['serve', '--bg', '--https=' + ready.port, ready.target]);
    } catch {
      return {
        code: 'https_approval_required',
        action:
          'Tailscale could not create HTTPS. Complete any sign-in, device or HTTPS approval in Tailscale, then recheck.'
      };
    }
    const config = await this.config(),
      result = await this.tailscale({ ...values, httpsPort: ready.port });
    if (result.code !== 'ready') return result;
    await atomicJson(path.join(this.data, 'owned-route.json'), {
      format: 1,
      created: true,
      host: ready.host,
      target: ready.target,
      port: ready.port
    });
    await atomicJson(path.join(this.data, 'config.json'), {
      ...config,
      publicOrigin: ready.origin,
      allowedHosts: [...new Set([...(config.allowedHosts || []), new URL(ready.origin).hostname])]
    });
    return result;
  }
  async pair() {
    const config = await this.config();
    if (!(await this.policy()).available())
      throw Error('Phone access is disabled. Choose Pair again to create new access.');
    const token = readCredential(path.join(this.data, 'access-token'));
    if (!config.publicOrigin) throw Error('Configure the private route first.');
    const url = config.publicOrigin + '/#token=' + encodeURIComponent(token);
    return {
      url,
      qr: await QRCode.toDataURL(url, { width: 280, margin: 2, errorCorrectionLevel: 'M' }),
      confirmed: false,
      ...(await this.pairStatus())
    };
  }
  async pairStatus() {
    const list = await this.readState(this.data, '/api/devices');
    let local = null;
    try {
      local = JSON.parse(
        readProtectedFile(
          path.join(this.data, 'local-action-device.json'),
          loadStorageCipher(this.data)
        )
      );
      if (
        local.version !== 1 ||
        typeof local.deviceId !== 'string' ||
        typeof local.keyId !== 'string'
      )
        throw Error('Invalid local identity');
    } catch (error) {
      if (error.code !== 'ENOENT')
        throw Error('The local approval identity needs recovery. No browser key was hidden.');
    }
    return {
      devices: pairingDevices(list.data, local),
      confirmed: Boolean(
        this.confirmedDevice &&
        list.data.some(
          (row) =>
            row.id === this.confirmedDevice.id &&
            row.keyId === this.confirmedDevice.keyId &&
            row.status === 'approved'
        )
      )
    };
  }
  async approveBrowser(deviceId, keyId) {
    const before = await this.pairStatus(),
      device = before.devices.find(
        (row) =>
          row.id === deviceId && row.keyId === keyId && ['pending', 'approved'].includes(row.status)
      );
    if (!device)
      throw Error('The observed browser key changed. Recheck and compare it with your phone.');
    if (device.status === 'pending') await localDeviceOperator(this.data, 'approve', deviceId);
    const after = await this.pairStatus();
    if (
      !after.devices.some(
        (row) => row.id === deviceId && row.keyId === keyId && row.status === 'approved'
      )
    )
      throw Error('Browser approval was not confirmed.');
    this.confirmedDevice = { id: deviceId, keyId };
    return { ...after, confirmed: true };
  }
  async health() {
    // Independent GETs: a missing old health endpoint must not hide an available
    // metadata-only storage report. Never fall back to another disk traversal.
    const [healthResult, storageResult] = await Promise.allSettled([
      this.readState(this.data, '/api/health'),
      this.readState(this.data, '/api/storage')
    ]);
    let installed, config, intent;
    try {
      installed = await readInstallation(this.root);
    } catch {}
    try {
      config = validateConfig(await this.config());
    } catch {}
    try {
      intent = await lifecycleState(this.root);
    } catch {}
    const live =
      healthResult.status === 'fulfilled' &&
      healthResult.value &&
      typeof healthResult.value === 'object' &&
      !Array.isArray(healthResult.value)
        ? healthResult.value
        : {};
    const components = { ...(live.components || {}) };
    if (healthResult.status !== 'fulfilled')
      components.web =
        intent?.desired === 'stopped'
          ? { state: 'stopped', code: 'web_stopped' }
          : { state: 'unavailable', code: 'web_unreachable' };
    components.installation = {
      state: !installed ? 'missing' : installed.transaction ? 'review_required' : 'ready',
      code: !installed
        ? 'installation_damaged'
        : installed.transaction
          ? 'installation_pending'
          : 'installation_ready'
    };
    components.configuration = {
      state: config ? 'ready' : 'missing',
      code: config ? 'configuration_ready' : 'configuration_invalid'
    };
    try {
      const enabled = (await this.policy()).available();
      const paired =
        enabled &&
        healthResult.status === 'fulfilled' &&
        (await this.pairStatus()).devices.some((row) => row.status === 'approved');
      components.phone = {
        state: !enabled ? 'disabled' : paired ? 'approved' : 'pending',
        code: !enabled ? 'phone_disabled' : paired ? 'phone_approved' : 'phone_pending'
      };
    } catch {
      components.phone = { state: 'unavailable', code: 'not_checked' };
    }
    try {
      const tail = await this.tailscale(),
        known = {
          ready: ['ready', 'tailscale_ready'],
          missing: ['missing', 'tailscale_missing'],
          signed_out: ['signed_out', 'tailscale_signed_out'],
          offline: ['offline', 'tailscale_offline'],
          route_conflict: ['conflict', 'tailscale_route_conflict'],
          public_route: ['conflict', 'tailscale_route_conflict']
        };
      const [state, code] = known[tail.code] || ['partial', 'tailscale_unavailable'];
      components.tailscale = { state, code };
    } catch {
      components.tailscale = { state: 'unavailable', code: 'tailscale_unavailable' };
    }
    return healthDisplay({
      ...live,
      components,
      versions: { ...live.versions, installed: await this.installedVersion(installed) },
      storage: storageResult.status === 'fulfilled' ? storageResult.value : undefined
    });
  }
  async installedVersion(state) {
    try {
      if (!state?.active) return null;
      const bytes = await fs.readFile(
        path.join(this.root, 'versions', state.active.id, 'payload-manifest.json')
      );
      if (hash(bytes) !== state.active.manifest) return null;
      return JSON.parse(bytes).version;
    } catch {
      return null;
    }
  }
  async saveSettings(input) {
    if (Object.keys(input).some((key) => !['timeZone', 'keepAwake', 'startup'].includes(key)))
      throw Error('Unknown setting.');
    const config = await this.config(),
      next = validateConfig({
        ...config,
        timeZone: input.timeZone,
        keepAwake: input.keepAwake,
        startAtSignIn: input.startup
      });
    if (typeof input.startup !== 'boolean') throw Error('Choose whether Bridge starts at sign-in.');
    const state = await readInstallation(this.root);
    await this.port.startup(this.root, state.id, input.startup);
    try {
      await atomicJson(path.join(this.data, 'config.json'), next);
    } catch (error) {
      try {
        await this.port.startup(this.root, state.id, config.startAtSignIn === true);
      } catch {
        throw new AggregateError([error], 'Settings require reconciliation with sign-in startup.');
      }
      throw error;
    }
    return { timeZone: next.timeZone, keepAwake: next.keepAwake, startup: input.startup };
  }
  async start() {
    const pending = await jsonFile(path.join(this.data, 'pending-update.json'), null),
      state = await readInstallation(this.root);
    if (state.transaction) throw Error('Recover the interrupted update before starting Bridge.');
    if (pending) {
      await setLifecycle(this.root, 'running');
      if (state.active?.id !== pending.id) await activatePayload(this.root, pending, this.host);
      else await this.host.startDeliberately();
      await fs.unlink(path.join(this.data, 'pending-update.json'));
      return { activated: true };
    }
    return this.host.startDeliberately();
  }
  async resume() {
    return this.host.resumeIfDesired();
  }
  async recover() {
    secrets(this.data);
    await reclaimAbandonedMaintenance(this.root, this.port, true);
    await reclaimAbandonedMaintenance(this.root, this.port);
    const state = await readInstallation(this.root);
    if (state.transaction) await recoverActivation(this.root, this.host);
    return this.health();
  }
  async stop() {
    return this.host.stopDeliberately();
  }
  async disablePhone() {
    const result = (await this.policy()).disable();
    this.confirmedDevice = null;
    return result;
  }
  async enablePhone() {
    const result = (await this.policy()).enable({ operation: 're-pair' });
    if ((await lifecycleState(this.root)).desired === 'stopped') {
      this.confirmedDevice = null;
      return { ...result, requiresStart: true };
    }
    await this.stop();
    await this.start();
    this.confirmedDevice = null;
    return result;
  }
  async repair(values, discovery) {
    const extension = discovery.extensions.find((row) => row.id === values.extensionId);
    if (!extension) throw Error('Select the replacement official extension first.');
    const config = await this.config();
    secrets(this.data);
    await atomicJson(
      path.join(this.data, 'config.json'),
      validateConfig({ ...config, codexPath: extension.path })
    );
  }
  async uninstall({ deleteData = false } = {}) {
    await this.disablePhone();
    await this.stop();
    const state = await readInstallation(this.root),
      resources = await jsonFile(path.join(this.data, 'owned-resources.json'), { format: 1 });
    await this.port.startup(this.root, state.id, false);
    await this.port.shortcut(this.root, state.id, true);
    await this.port.removeCompanions?.({ root: this.root, resources });
    const route = await jsonFile(path.join(this.data, 'owned-route.json'), null),
      tailscale = await this.port.tailscalePath();
    if (route && tailscale) {
      const serve = JSON.parse(
        (await this.port.run(tailscale, ['serve', 'status', '--json'])).stdout
      );
      if (ownedRouteStillMatches(route, serve))
        await this.port.run(tailscale, ['serve', '--https=' + route.port, route.target, 'off']);
    }
    await atomicJson(path.join(this.data, 'uninstalled.json'), {
      format: 1,
      retainData: !deleteData
    });
    return {
      resourcesRemoved: true,
      retainData: !deleteData,
      cleanup:
        (await this.port.deferCleanup?.({
          root: this.root,
          id: state.id,
          deleteData,
          resources
        })) || 'Close this window to remove owned application files.'
    };
  }
  async cancel() {
    /* Completed activations and protected user state are retained. */
  }
}

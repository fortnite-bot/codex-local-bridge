import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { restoreEditorOverride } from './editor-settings.mjs';
import { jsonFile } from './install-files.mjs';
import { readCredential } from './config.mjs';
import net from 'node:net';
import os from 'node:os';
import { planOwnedRemoval } from './owned-removal.mjs';
import { safeEnv } from './config.mjs';
const execute = promisify(execFile);
export class WindowsInstallPort {
  constructor({ scripts, executeFile = execute, spawnFile = spawn } = {}) {
    if (process.platform !== 'win32' && executeFile === execute)
      throw Error('Windows lifecycle operations are unavailable on this platform.');
    Object.assign(this, { scripts, executeFile, spawnFile });
    this.tools = path.resolve(scripts, '../bin/bridge-host-tools.exe');
  }
  async run(file, args, timeout = 15000) {
    return this.executeFile(file, args, {
      windowsHide: true,
      env: safeEnv(),
      encoding: 'utf8',
      timeout,
      maxBuffer: 2 * 1024 * 1024
    });
  }
  async tool(action, args) {
    return this.run(this.tools, [action, ...args]);
  }
  async inspect(record, { id }) {
    if (
      !record ||
      !Number.isSafeInteger(record.pid) ||
      record.pid < 1 ||
      typeof record.node !== 'string' ||
      !path.isAbsolute(record.node) ||
      typeof record.script !== 'string' ||
      !path.isAbsolute(record.script) ||
      typeof record.creation !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{7}Z$/.test(record.creation) ||
      !Number.isFinite(Date.parse(record.creation.slice(0, 23) + 'Z')) ||
      new Date(record.creation.slice(0, 23) + 'Z').toISOString() !==
        record.creation.slice(0, 23) + 'Z'
    )
      return { alive: true, owned: false };
    const proof = JSON.parse(
      (
        await this.tool('inspect', [
          String(record.pid),
          record.node,
          record.script,
          id,
          record.creation,
          'v1'
        ])
      ).stdout
    );
    // alive refers to the recorded identity. An independently queried, different
    // creation time proves that identity ended, even while the PID is reused.
    return {
      ...proof,
      pidAlive: proof.alive,
      alive: proof.recordEnded === true ? false : proof.alive
    };
  }

  async processState(pid) {
    if (!Number.isSafeInteger(pid) || pid < 1) throw Error('Invalid maintenance owner.');
    return JSON.parse((await this.tool('process-state', [String(pid)])).stdout);
  }
  async creation(pid, node, script, id) {
    const state = JSON.parse(
      (await this.tool('inspect', [String(pid), node, script, id, '-', 'v1'])).stdout
    );
    if (!state.owned || !state.creation)
      throw Object.assign(
        Error('The newly started Bridge process identity could not be verified.'),
        { code: 'new_process_identity_unverified' }
      );
    return state.creation;
  }
  start(node, script, { root, id, data }) {
    const child = this.spawnFile(node, [script, '--installation-id', id], {
      cwd: path.dirname(script),
      env: {
        ...safeEnv(),
        CODEX_BRIDGE_DATA_DIR: data,
        CODEX_BRIDGE_INSTALLATION_ROOT: root,
        CODEX_BRIDGE_INSTALLATION_ID: id
      },
      stdio: ['ignore', 'ignore', 'ignore'],
      detached: true,
      windowsHide: true
    });
    child.unref();
    return child;
  }
  async allocatePorts() {
    const next = () =>
      new Promise((resolve, reject) => {
        const server = net.createServer();
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => {
          const value = server.address().port;
          server.close(() => resolve(value));
        });
      });
    let backendPort = await next(),
      webPort = await next();
    while (webPort === backendPort) webPort = await next();
    return { backendPort, webPort };
  }
  async protect(root, id) {
    await this.tool('protect', [root, id]);
  }
  startupValue(root) {
    return '"' + path.join(root, 'Bridge.exe') + '" --background';
  }
  async startup(root, id, enabled) {
    await this.tool(enabled ? 'startup-write' : 'startup-remove', [
      root,
      id,
      this.startupValue(root)
    ]);
  }
  async shortcut(root, id, remove = false) {
    return JSON.parse(
      (await this.tool(remove ? 'shortcut-remove' : 'shortcut', [root, id])).stdout
    );
  }
  power(mode) {
    const child = this.spawnFile(this.tools, ['power', mode], {
      stdio: ['pipe', 'ignore', 'ignore'],
      windowsHide: true
    });
    child.on('error', () => {});
    return child;
  }
  async localControl(root, action) {
    const config = await jsonFile(path.join(root, 'data/config.json')),
      state = await jsonFile(path.join(root, 'installation.json')),
      token = readCredential(path.join(root, 'data/host-token'));
    const response = await fetch(
      'http://127.0.0.1:' + config.webPort + '/api/local-install/' + action,
      {
        method: action === 'health' ? 'GET' : 'POST',
        headers: { Authorization: 'Bearer ' + token },
        signal: AbortSignal.timeout(30000)
      }
    );
    if (!response.ok) throw Error('Local installation control failed.');
    const result = await response.json();
    if (result.installationId !== state.id)
      throw Error('The local web service belongs to another installation.');
    return result;
  }
  async editorCli(editor, args) {
    const cli = path.join(path.dirname(editor.path), 'resources/app/out/cli.js');
    return this.executeFile(editor.path, [cli, ...args], {
      windowsHide: true,
      env: { ...safeEnv(), ELECTRON_RUN_AS_NODE: '1' },
      encoding: 'utf8',
      timeout: 60000,
      maxBuffer: 2 * 1024 * 1024
    });
  }
  async installCompanions({ root, payload, editor, extension }) {
    const directory = path.join(root, 'data/companion-staging-' + crypto.randomUUID());
    await fs.mkdir(directory);
    const ids = [];
    try {
      for (const kind of ['owner', 'controls']) {
        const configured = path.join(directory, kind + '.vsix');
        await this.tool('configure-vsix', [
          path.join(payload, 'companions', kind + '.vsix'),
          configured,
          root
        ]);
        const metadata = JSON.parse(
          await fs.readFile(
            path.join(
              payload,
              'editor-owner',
              kind === 'owner' ? 'package.json' : 'controls-package.json'
            ),
            'utf8'
          )
        );
        await this.editorCli(editor, [
          '--extensions-dir',
          path.dirname(extension.extensionPath),
          '--install-extension',
          configured,
          '--force'
        ]);
        ids.push(metadata.publisher + '.' + metadata.name);
      }
    } finally {
      const expected = path.join(root, 'data');
      if (path.dirname(directory) !== expected) throw Error('Unexpected companion staging path.');
      await fs.rm(directory, { recursive: true, force: true });
    }
    return { ids, editor, extensionRoot: path.dirname(extension.extensionPath) };
  }
  async removeCompanions({ root, resources }) {
    await restoreEditorOverride(path.join(root, 'data'));
    const owned = resources.companions;
    if (!owned?.editor || !owned?.extensionRoot || !Array.isArray(owned.ids)) return;
    let entries = [];
    try {
      entries = await fs.readdir(owned.extensionRoot, { withFileTypes: true });
    } catch {
      return;
    }
    for (const id of owned.ids) {
      let matching = false,
        foreign = false;
      for (const entry of entries) {
        if (!entry.isDirectory() || !entry.name.startsWith(id + '-')) continue;
        try {
          const config = JSON.parse(
            await fs.readFile(path.join(owned.extensionRoot, entry.name, 'bridge.json'), 'utf8')
          );
          if (
            config.layout === 1 &&
            path.resolve(config.install).toLowerCase() === path.resolve(root).toLowerCase()
          )
            matching = true;
          else foreign = true;
        } catch {
          foreign = true;
        }
      }
      if (matching && !foreign)
        await this.editorCli(owned.editor, [
          '--extensions-dir',
          owned.extensionRoot,
          '--uninstall-extension',
          id
        ]);
    }
  }
  async deferCleanup({ root, id, deleteData, resources }) {
    const parentPid = Number(process.env.CODEX_BRIDGE_SETUP_PARENT_PID),
      parentCreation = process.env.CODEX_BRIDGE_SETUP_PARENT_CREATION;
    if (!Number.isSafeInteger(parentPid) || parentPid < 1 || typeof parentCreation !== 'string')
      return { deferred: false, retained: true, reason: 'close_application_then_remove' };
    const self = JSON.parse((await this.tool('process-info', [String(process.pid)])).stdout);
    await planOwnedRemoval(root, resources, {
      deleteData,
      parents: [
        { pid: process.pid, creation: self.creation },
        { pid: parentPid, creation: parentCreation }
      ]
    });
    const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'CodexBridge-Uninstall-')),
      helper = path.join(temporary, 'cleanup.exe');
    await fs.copyFile(this.tools, helper);
    const child = this.spawnFile(helper, ['cleanup', root, id], {
      stdio: 'ignore',
      detached: true,
      windowsHide: true,
      env: safeEnv()
    });
    child.unref();
    return { deferred: true, retained: false, reason: 'finishes_after_window_closes' };
  }
  async version(file) {
    return (await this.run(file, ['--version'])).stdout.trim();
  }
  async tailscalePath() {
    const candidates = [
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Tailscale/tailscale.exe')
    ];
    for (const file of candidates)
      try {
        if ((await fs.stat(file)).isFile()) return file;
      } catch {}
    return null;
  }
}

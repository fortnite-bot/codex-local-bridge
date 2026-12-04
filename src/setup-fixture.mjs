// Explicit synthetic native-GUI fixture. Production Setup.exe is compiled
// without the fixture entrypoint. This adapter performs no install or OS action.
import { healthDisplay } from './health-report.mjs';
export class FixtureSetupOperations {
  constructor({ workspace }) {
    this.workspace = workspace;
    this.checks = 0;
    this.devices = [];
    this.confirmed = false;
    this.running = true;
  }
  async initialize() {
    return {
      installed: this.installed === true,
      release: {
        version: '0.0.0-dev.1',
        sourceCommit: 'a'.repeat(40),
        node: 'v26.12.1',
        signing: 'unsigned'
      },
      settings: { workspace: this.workspace },
      fixture: true
    };
  }
  async verify() {
    return { version: '0.0.0-dev.1' };
  }
  async discover() {
    return {
      state: 'detected',
      editors: [{ id: 'synthetic-editor', label: 'Microsoft VS Code 0.0.0 (synthetic)' }],
      extensions: [{ id: 'synthetic-extension', label: 'Codex 0.0.0 (synthetic)' }],
      issues: []
    };
  }
  async install() {
    this.installed = true;
    return { version: '0.0.0-dev.1', ready: true, companions: 'synthetic' };
  }
  async tailscale() {
    const choices = [
      { code: 'signed_out', action: 'Synthetic: open Tailscale and sign in, then recheck.' },
      { code: 'offline', action: 'Synthetic: connect this PC in Tailscale, then recheck.' },
      { code: 'needs_route', action: 'Synthetic: create a private HTTPS route on an unused port.' }
    ];
    return choices[Math.min(this.checks++, 2)];
  }
  async createRoute() {
    return { code: 'ready', action: 'Synthetic private route is ready.' };
  }
  async pair() {
    const { default: QRCode } = await import('qrcode');
    return {
      url: 'https://synthetic.example.test/#token=synthetic-fixture-only',
      qr: await QRCode.toDataURL('https://synthetic.example.test/#synthetic-fixture-only', {
        width: 280
      }),
      confirmed: false,
      devices: []
    };
  }
  async pairStatus() {
    this.devices = [
      {
        id: '00000000-0000-4000-8000-000000000001',
        keyId: 'ab'.repeat(32),
        status: this.confirmed ? 'approved' : 'pending'
      }
    ];
    return { devices: this.devices, confirmed: this.confirmed };
  }
  async approveBrowser(id, key) {
    if (id !== '00000000-0000-4000-8000-000000000001' || key !== 'ab'.repeat(32))
      throw Error('Synthetic key changed.');
    this.confirmed = true;
    return this.pairStatus();
  }
  async health() {
    return healthDisplay({
      versions: { installed: '0.0.0-dev.1', running: '0.0.0-dev.1', node: '26.12.1' },
      web: {
        state: this.running ? 'ready' : 'stopped',
        code: this.running ? 'web_ready' : 'web_stopped'
      },
      backend: { state: 'ready', code: 'backend_ready' },
      native: { state: 'partial', code: 'native_partial' },
      tailscale: { state: 'ready', code: 'tailscale_ready' },
      installation: { state: 'ready', code: 'installation_ready' },
      configuration: { state: 'ready', code: 'configuration_ready' },
      components: { storage: { state: 'ready', code: 'storage_ready' } },
      storage: {
        totalBytes: 40 * 1024 ** 2,
        incomplete: true,
        skipped: 2,
        inspectedAt: '2025-01-02T03:04:05.000Z',
        categories: Object.fromEntries(
          ['uploads', 'backups', 'diagnostics', 'state', 'other'].map((name) => [
            name,
            {
              bytes: name === 'diagnostics' ? 40 * 1024 ** 2 : 0,
              files: name === 'diagnostics' ? 4 : 0,
              budgetBytes: 16 * 1024 ** 2,
              overBudget: name === 'diagnostics'
            }
          ])
        )
      },
      watchers: { state: 'ready', code: 'watcher_ready' },
      phone: {
        state: this.confirmed ? 'approved' : 'pending',
        code: this.confirmed ? 'phone_approved' : 'phone_pending'
      }
    });
  }
  async start() {
    this.running = true;
  }
  async stop() {
    this.running = false;
  }
  async saveSettings(values) {
    return values;
  }
  async cancel() {}
  async disablePhone() {
    this.confirmed = false;
  }
  async enablePhone() {}
  async repair() {}
  async cleanup() {
    return { synthetic: true, reclaimableBytes: 0 };
  }
  async uninstall() {
    return { synthetic: true, retainData: true };
  }
}

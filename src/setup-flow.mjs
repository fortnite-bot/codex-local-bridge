import { validateWorkspace } from './setup-discovery.mjs';
import { healthReport } from './health-report.mjs';
const steps = [
  'Welcome',
  'Prepare',
  'Editor',
  'Workspace',
  'Private connection',
  'Pair browser',
  'Ready'
];
export class SetupFlow {
  constructor(operations, { fixture = false } = {}) {
    this.operations = operations;
    this.step = 0;
    this.fixture = fixture;
    this.busy = false;
    this.error = null;
    this.values = {
      workspace: '',
      editorId: null,
      extensionId: null,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      keepAwake: 'never',
      startup: false,
      companions: true,
      httpsPort: 8443
    };
    this.model = {};
  }
  snapshot() {
    return {
      step: this.step,
      steps,
      title: steps[this.step],
      fixture: this.fixture,
      error: this.error,
      busy: this.busy,
      values: this.values,
      ...this.model
    };
  }
  async handle(action, input = {}) {
    if (this.busy) throw Error('Setup is already working.');
    this.busy = true;
    this.error = null;
    try {
      if (action === 'initialize') {
        this.step = 0;
        this.model = await this.operations.initialize();
        this.model.timeZones = (Intl.supportedValuesOf?.('timeZone') || ['UTC']).map((id) => ({
          id
        }));
        if (this.model.settings) this.values = { ...this.values, ...this.model.settings };
      } else if (action === 'view') {
        if (!['overview', 'settings', 'health', 'remove'].includes(input.view))
          throw Error('Choose a supported local view.');
        this.model.view = input.view;
        if (input.view === 'health') this.model.health = await this.operations.health();
      } else if (action === 'begin-repair') {
        this.model.discovery = await this.operations.discover();
        this.model.repairMode = true;
        this.step = 2;
        if (this.model.discovery.editors.length === 1)
          this.values.editorId = this.model.discovery.editors[0].id;
        if (this.model.discovery.extensions.length === 1)
          this.values.extensionId = this.model.discovery.extensions[0].id;
      } else if (action === 'back') {
        if (this.model.repairMode) {
          this.model.repairMode = false;
          this.step = 0;
        } else if (this.step > 0) this.step--;
      } else if (action === 'cancel') {
        await this.operations.cancel?.();
        this.model.cancelled = true;
      } else if (action === 'choose-workspace') {
        this.values.workspace = await validateWorkspace(input.workspace);
      } else if (action === 'select') {
        const allowed = [
          'editorId',
          'extensionId',
          'timeZone',
          'keepAwake',
          'startup',
          'companions',
          'httpsPort'
        ];
        if (Object.keys(input).some((key) => !allowed.includes(key)))
          throw Error('Unknown setup selection.');
        const next = { ...this.values, ...input };
        if (
          !['never', 'ac', 'always'].includes(next.keepAwake) ||
          typeof next.startup !== 'boolean' ||
          typeof next.companions !== 'boolean'
        )
          throw Error('Choose valid background preferences.');
        new Intl.DateTimeFormat('en', { timeZone: next.timeZone }).format();
        if (
          !Number.isInteger(next.httpsPort) ||
          (next.httpsPort !== 443 && (next.httpsPort < 1024 || next.httpsPort > 65535))
        )
          throw Error('Choose an unused HTTPS port.');
        this.values = next;
      } else if (action === 'next') {
        if (this.step === 0) {
          await this.operations.verify();
          this.step = 1;
        } else if (this.step === 1) {
          this.model.discovery = await this.operations.discover();
          this.step = 2;
          const d = this.model.discovery;
          if (d.editors.length === 1) this.values.editorId = d.editors[0].id;
          if (d.extensions.length === 1) this.values.extensionId = d.extensions[0].id;
        } else if (this.step === 2) {
          this.selected();
          if (this.model.repairMode) {
            await this.operations.repair(this.values, this.model.discovery);
            this.model.repairMode = false;
            this.step = 0;
            this.model.view = 'health';
            this.model.health = await this.operations.health();
          } else this.step = 3;
        } else if (this.step === 3) {
          await validateWorkspace(this.values.workspace);
          this.selected();
          this.model.install = await this.operations.install(this.values, this.model.discovery);
          this.model.installed = true;
          this.step = 4;
          this.model.tailscale = await this.operations.tailscale(this.values);
        } else if (this.step === 4) {
          this.model.tailscale = await this.operations.tailscale(this.values);
          if (this.model.tailscale.code === 'needs_route')
            this.model.tailscale = await this.operations.createRoute(this.values);
          if (this.model.tailscale.code !== 'ready') throw Error(this.model.tailscale.action);
          this.model.pair = await this.operations.pair();
          this.step = 5;
        } else if (this.step === 5) {
          if (!this.model.pair?.confirmed)
            throw Error(
              'Compare and approve the browser key shown on your phone before finishing.'
            );
          this.model.health = await this.operations.health();
          this.step = 6;
        }
      } else if (action === 'recheck') {
        if (this.step === 2) this.model.discovery = await this.operations.discover();
        else if (this.step === 4)
          this.model.tailscale = await this.operations.tailscale(this.values);
        else if (this.step === 5)
          this.model.pair = { ...this.model.pair, ...(await this.operations.pairStatus()) };
        else this.model.health = await this.operations.health();
      } else if (action === 'approve-browser') {
        if (this.step !== 5 || typeof input.deviceId !== 'string' || input.keyId === undefined)
          throw Error('Select the browser key to approve.');
        this.model.pair = {
          ...this.model.pair,
          ...(await this.operations.approveBrowser(input.deviceId, input.keyId))
        };
      } else if (action === 'health') {
        this.model.health = await this.operations.health();
        this.model.view = 'health';
      } else if (action === 'copy-report') {
        return { diagnostic: healthReport(await this.operations.health()) };
      } else if (action === 'save-settings') {
        this.model.settings = await this.operations.saveSettings(input);
        this.values = { ...this.values, ...this.model.settings };
        this.model.health = await this.operations.health();
      } else if (action === 'start') {
        await this.operations.start();
        this.model.health = await this.operations.health();
      } else if (action === 'stop') {
        await this.operations.stop();
        this.model.health = await this.operations.health();
      } else if (action === 'disable-phone') {
        await this.operations.disablePhone();
        this.model.pair = { confirmed: false };
        this.model.health = await this.operations.health();
      } else if (action === 'enable-phone') {
        await this.operations.enablePhone();
        this.model.pair = await this.operations.pair();
        this.step = 5;
      } else if (action === 'recover-update') {
        this.model.health = await this.operations.recover();
        this.model.view = 'health';
      } else if (action === 'repair') {
        this.model.discovery = await this.operations.discover();
        await this.operations.repair(this.values, this.model.discovery);
        this.model.health = await this.operations.health();
      } else if (action === 'uninstall') {
        this.model.uninstall = await this.operations.uninstall({
          deleteData: input.deleteData === true
        });
      } else throw Error('Unknown setup action.');
    } catch (error) {
      this.error = String(error.message || 'Setup could not complete.').slice(0, 1000);
    } finally {
      this.busy = false;
    }
    return this.snapshot();
  }
  selected() {
    const d = this.model.discovery;
    if (
      !d?.editors.some((row) => row.id === this.values.editorId) ||
      !d?.extensions.some((row) => row.id === this.values.extensionId)
    )
      throw Error(
        'Choose the intended Microsoft VS Code and its official Codex extension, then recheck if either is missing.'
      );
  }
}

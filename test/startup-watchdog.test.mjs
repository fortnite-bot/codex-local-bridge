import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../public/startup.js', import.meta.url), 'utf8');

class Events {
  constructor() {
    this.listeners = new Map();
  }
  addEventListener(type, callback) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(callback);
  }
  removeEventListener(type, callback) {
    this.listeners.get(type)?.delete(callback);
  }
  emit(type, value = {}) {
    for (const callback of [...(this.listeners.get(type) || [])]) callback(value);
  }
  count(type) {
    return this.listeners.get(type)?.size || 0;
  }
}
function fixture({ body = true } = {}) {
  const window = new Events(),
    document = new Events(),
    elements = new Map(),
    timers = new Map();
  let reloads = 0,
    created = 0;
  window.location = {
    reload() {
      reloads++;
    }
  };
  document.getElementById = (id) => elements.get(id) || null;
  const add = (id, hidden = false) => {
    const value = new Events();
    Object.assign(value, { hidden, textContent: '', value: '' });
    elements.set(id, value);
    return value;
  };
  const appModule = add('app-module');
  const addBody = () => {
    add('reconnecting');
    add('startup-recovery', true);
    add('startup-status');
    add('startup-reload');
    add('app', true);
    add('login', true);
    add('message').value = 'Unsent phone text';
  };
  if (body) addBody();
  const context = vm.createContext({
    window,
    document,
    setTimeout(callback, delay) {
      const id = ++created;
      timers.set(id, { callback, delay });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    fetch() {
      throw Error('A startup watchdog must not poll the network');
    },
    localStorage: {
      clear() {
        throw Error('Do not clear browser identity or saved data');
      }
    },
    indexedDB: {
      deleteDatabase() {
        throw Error('Do not remove browser signing keys');
      }
    }
  });
  vm.runInContext(source, context);
  return {
    window,
    document,
    elements,
    timers,
    appModule,
    addBody,
    get reloads() {
      return reloads;
    },
    get timersCreated() {
      return created;
    },
    fireDeadline() {
      const [id, timer] = timers.entries().next().value;
      timers.delete(id);
      timer.callback();
    }
  };
}

test('one deadline exposes generic reload recovery without polling, clearing data or changing the draft', () => {
  const f = fixture();
  assert.equal(f.timers.size, 1);
  assert.equal([...f.timers.values()][0].delay, 20000);
  f.fireDeadline();
  assert.equal(f.elements.get('startup-recovery').hidden, false);
  assert.equal(f.elements.get('reconnecting').hidden, true);
  assert.equal(
    f.elements.get('startup-status').textContent,
    'The app could not finish loading. Reload to try again.'
  );
  assert.equal(f.elements.get('message').value, 'Unsent phone text');
  assert.equal(f.timers.size, 0);
  assert.equal(f.timersCreated, 1);
  assert.equal(f.reloads, 0);
  f.elements.get('startup-reload').emit('click');
  assert.equal(f.reloads, 1);
});

test('normal bootstrap cancels the watchdog and ignores later module or resource failures', () => {
  const f = fixture();
  f.window.emit('codex-phone-control-started');
  assert.equal(f.timers.size, 0);
  f.window.emit('error', { target: f.appModule, message: 'PRIVATE_DIAGNOSTIC_MUST_NOT_BE_SHOWN' });
  assert.equal(f.elements.get('startup-recovery').hidden, true);
  assert.equal(f.elements.get('reconnecting').hidden, false);
  assert.equal(f.elements.get('startup-status').textContent, '');
  assert.equal(f.window.count('error'), 0);
  assert.equal(f.document.count('DOMContentLoaded'), 0);
});

test('only the application module error triggers early recovery and never reveals error details', () => {
  const f = fixture();
  f.window.emit('error', { target: {}, message: 'Unrelated image failure' });
  assert.equal(f.elements.get('startup-recovery').hidden, true);
  assert.equal(f.timers.size, 1);
  f.window.emit('error', {
    target: f.appModule,
    message: 'PRIVATE_PAIRING_TOKEN',
    filename: '/private/path'
  });
  assert.equal(f.elements.get('startup-recovery').hidden, false);
  assert.equal(f.timers.size, 0);
  assert.equal(f.elements.get('startup-status').textContent.includes('PRIVATE'), false);
  assert.equal(f.elements.get('startup-status').textContent.includes('/private'), false);
  assert.equal(f.reloads, 0);
});

test('an error before body parsing retains the original deadline and reveals recovery after parsing', () => {
  const f = fixture({ body: false });
  f.window.emit('error', { target: f.appModule });
  assert.equal(f.timers.size, 1);
  f.addBody();
  f.document.emit('DOMContentLoaded');
  assert.equal(f.elements.get('startup-recovery').hidden, false);
  assert.equal(f.timers.size, 0);
  assert.equal(f.timersCreated, 1);
});

test('the deadline works even when a hanging import prevents DOMContentLoaded', () => {
  const f = fixture();
  // No DOMContentLoaded is delivered: a module fetch may still be pending.
  f.fireDeadline();
  assert.equal(f.elements.get('startup-recovery').hidden, false);
});

test('late successful bootstrap removes only its fallback and does not hide a recovered application', () => {
  const f = fixture();
  f.fireDeadline();
  f.elements.get('app').hidden = false;
  f.window.emit('codex-phone-control-started');
  assert.equal(f.elements.get('startup-recovery').hidden, true);
  assert.equal(f.elements.get('app').hidden, false);
  assert.equal(f.elements.get('reconnecting').hidden, true);
  assert.equal(f.elements.get('message').value, 'Unsent phone text');
});

test('late bootstrap before normal connection recovery restores the original connecting panel', () => {
  const f = fixture();
  f.fireDeadline();
  f.window.emit('codex-phone-control-started');
  assert.equal(f.elements.get('startup-recovery').hidden, true);
  assert.equal(f.elements.get('reconnecting').hidden, false);
});

test('repeated failure signals do not install duplicate reload actions or additional timers', () => {
  const f = fixture();
  f.window.emit('error', { target: f.appModule });
  f.document.emit('DOMContentLoaded');
  f.window.emit('error', { target: f.appModule });
  f.elements.get('startup-reload').emit('click');
  assert.equal(f.reloads, 1);
  assert.equal(f.timersCreated, 1);
});

// Classic script: this must run before the application module and its imports.
// It handles a missing bootstrap, not the app's normal network reconnection.
(() => {
  let started = false,
    failed = false,
    timer,
    connectionWasHidden,
    reloadBound = false;

  function showRecovery() {
    if (started) return;
    const recovery = document.getElementById('startup-recovery'),
      status = document.getElementById('startup-status'),
      reload = document.getElementById('startup-reload');
    // A module may fail while the parser is still above <body>. The existing
    // DOMContentLoaded listener and original deadline can finish this later.
    if (!recovery || !status || !reload) return;
    const connecting = document.getElementById('reconnecting');
    if (connecting) {
      if (connectionWasHidden === undefined) connectionWasHidden = connecting.hidden;
      connecting.hidden = true;
    }
    status.textContent = 'The app could not finish loading. Reload to try again.';
    reload.textContent = 'Reload';
    if (!reloadBound) {
      reloadBound = true;
      reload.addEventListener('click', () => window.location.reload());
    }
    recovery.hidden = false;
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  }
  function fail() {
    if (started) return;
    failed = true;
    showRecovery();
  }
  function domReady() {
    if (failed) showRecovery();
  }
  function moduleError(event) {
    if (event.target === document.getElementById('app-module')) fail();
  }
  function appStarted() {
    if (started) return;
    started = true;
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    window.removeEventListener('codex-phone-control-started', appStarted);
    window.removeEventListener('error', moduleError, true);
    document.removeEventListener('DOMContentLoaded', domReady);
    const recovery = document.getElementById('startup-recovery');
    if (recovery) recovery.hidden = true;
    const connecting = document.getElementById('reconnecting');
    if (
      connecting &&
      connectionWasHidden !== undefined &&
      document.getElementById('app')?.hidden !== false &&
      document.getElementById('login')?.hidden !== false
    )
      connecting.hidden = connectionWasHidden;
  }

  window.addEventListener('codex-phone-control-started', appStarted);
  window.addEventListener('error', moduleError, true);
  document.addEventListener('DOMContentLoaded', domReady);
  // Arm immediately: a hanging module import can itself delay DOMContentLoaded.
  timer = setTimeout(() => {
    timer = undefined;
    fail();
  }, 20000);
})();

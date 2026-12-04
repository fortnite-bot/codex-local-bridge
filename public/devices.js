export function installDevices({ identity, api, notice }) {
  const button = document.getElementById('devices'),
    dialog = document.getElementById('devices-dialog'),
    list = document.getElementById('device-list'),
    summary = document.getElementById('device-summary'),
    fingerprint = document.getElementById('device-fingerprint-result');
  const node = (tag, text) => {
    const e = document.createElement(tag);
    e.textContent = text;
    return e;
  };
  let generation = 0;
  const labelDrafts = new Map();
  const refresh = async () => {
    const version = ++generation;
    let current, description;
    try {
      current = await identity.ensure({ refresh: true });
      description = current
        ? `This browser: ${current.status}. Key ${current.keyId.slice(0, 12)}. Device labels do not verify a person's identity.`
        : 'Device signing is unavailable on this server.';
    } catch (error) {
      description = error.message;
    }
    if (version !== generation) return;
    let result;
    try {
      result = await api('/api/devices');
    } catch (error) {
      if (version === generation) throw error;
      return;
    }
    if (version !== generation) return;
    const rows = [],
      pending = new Set(),
      labels = new Map(),
      active = document.activeElement;
    const focused =
      list.contains(active) && active.dataset.deviceLabel
        ? { id: active.dataset.deviceLabel, start: active.selectionStart, end: active.selectionEnd }
        : null;
    for (const device of result.data) {
      const item = node('section', '');
      item.className = 'schedule-card';
      item.append(
        node('h3', device.name),
        node('p', `${device.status} · Key ${device.keyId.slice(0, 12)}`)
      );
      const code = node('code', device.id);
      item.append(code);
      if (device.status === 'pending') {
        pending.add(device.id);
        const label = document.createElement('input');
        label.value = labelDrafts.get(device.id) ?? device.name;
        label.dataset.deviceLabel = device.id;
        label.oninput = () => labelDrafts.set(device.id, label.value);
        labels.set(device.id, label);
        label.maxLength = 80;
        label.setAttribute('aria-label', 'Device label');
        const approve = node('button', 'Approve browser');
        approve.disabled = current?.status !== 'approved';
        approve.onclick = async () => {
          try {
            await api(`/api/devices/${device.id}/approve`, {
              requestId: crypto.randomUUID(),
              label: label.value
            });
            await refresh();
          } catch (error) {
            notice(error.message, true);
          }
        };
        item.append(label, approve);
      }
      if (device.status === 'approved') {
        const revoke = node('button', 'Revoke controls');
        revoke.className = 'subtle';
        revoke.disabled = current?.status !== 'approved';
        revoke.onclick = async () => {
          const own = device.id === current?.id;
          const confirmed = () =>
            notice('Controls revoked for this browser. Account read access remains available.');
          try {
            await api(`/api/devices/${device.id}/revoke`, { requestId: crypto.randomUUID() });
            identity.invalidate();
            await refresh();
            if (own) confirmed();
          } catch (error) {
            if (own) {
              // Closing the revoked socket can overtake its acknowledgement.
              // Reconcile read-only; never submit the revocation a second time.
              identity.invalidate();
              let state;
              try {
                state = await identity.ensure({ refresh: true });
              } catch {}
              if (state?.id === device.id && state.status === 'revoked') {
                confirmed();
                try {
                  await refresh();
                } catch {}
                return;
              }
            }
            notice(error.message, true);
          }
        };
        item.append(revoke);
      }
      rows.push(item);
    }
    list.replaceChildren(...rows);
    summary.textContent = description;
    for (const id of labelDrafts.keys()) if (!pending.has(id)) labelDrafts.delete(id);
    const restored = focused && labels.get(focused.id);
    if (restored) {
      restored.focus();
      if (focused.start !== null) restored.setSelectionRange(focused.start, focused.end);
    }
  };
  button.onclick = async () => {
    dialog.showModal();
    try {
      await refresh();
    } catch (error) {
      notice(error.message, true);
    }
  };
  document.getElementById('refresh-devices').onclick = () =>
    refresh().catch((error) => notice(error.message, true));
  document.getElementById('close-devices').onclick = () => dialog.close();
  document.getElementById('research-fingerprint').onclick = async () => {
    try {
      const result = await identity.fingerprintResearch();
      fingerprint.textContent = `Reported fingerprint: ${result.digest}. This is a change signal, not proof of identity. Browser key: ${identity.current?.keyId || 'not paired'}.`;
      window.dispatchEvent(new CustomEvent('bridge-fingerprint-measured', { detail: result }));
    } catch (error) {
      notice(error.message, true);
    }
  };
  document.getElementById('export-device-audit').onclick = async () => {
    try {
      const value = await api('/api/devices/audit'),
        blob = new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }),
        url = URL.createObjectURL(blob),
        a = document.createElement('a');
      a.href = url;
      a.download = 'bridge-device-audit.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      notice(error.message, true);
    }
  };
  return { refresh };
}

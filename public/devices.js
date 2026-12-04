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
  const refresh = async () => {
    list.replaceChildren();
    let current;
    try {
      current = await identity.ensure({ refresh: true });
      summary.textContent = current
        ? `This browser: ${current.status}. Key ${current.keyId.slice(0, 12)}. Device labels do not verify a person's identity.`
        : 'Device signing is unavailable on this server.';
    } catch (error) {
      summary.textContent = error.message;
    }
    const result = await api('/api/devices');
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
        const label = document.createElement('input');
        label.value = device.name;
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
      list.append(item);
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

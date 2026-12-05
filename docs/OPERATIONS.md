# Operations and troubleshooting

Use this guide to diagnose a local installation, update it safely, manage its data, or remove phone access.

## Identify the running installation

Initial source setup keeps configuration under the checkout's `runtime/`. The optional managed installer copies the app to `%LOCALAPPDATA%\CodexBridge` and records `runtime/installed-location.json` in the source checkout. Launch/phone scripts follow that record. Inspect the active installation before editing configuration or diagnosing an old source copy.

The managed copy includes runtime dependencies and documentation, not the Git history, test tree, or full development dependencies. Use a separate source Git checkout for developer commands, packaging checks, and source/test links in the documentation.

Do not paste complete runtime files into public reports. Paths, hostnames, thread identifiers, schedules, and connection links can be sensitive even when no obvious password appears.

## Check health without sending a prompt

For the default local web port, run:

```powershell
Invoke-RestMethod -Uri 'http://127.0.0.1:4863/healthz' -TimeoutSec 3
```

Use your configured port if it differs. A healthy response includes `ok: true`, `app: codex_local_bridge`, a static-asset `buildId`, and an installation identifier. This establishes that the web service responds; it does not prove that the Codex backend, native owner, or every queue capability is ready. Inspect the browser's connection state for those boundaries.

The background supervisor maintains a local health stream, attempts web recovery, and checks its private Serve route. Its singleton endpoint is local on the configured supervisor port (4864 by default). A separate PowerShell guardian runs `scripts/Start-Background.ps1`, restarts the supervisor after it exits, and requests that Windows stay awake, including on battery.

## Troubleshooting

| Symptom | Inspect and next step |
| --- | --- |
| Setup reports an invalid or missing executable | Check the replacement executable against the installed official extension, then use the explicit executable repair below. Ordinary setup retains existing configuration. |
| A credential is missing or damaged | Startup is blocked before listening. Follow [credential repair](#credential-repair); setup will not silently replace a damaged token. |
| Configuration cannot be read or parsed | Inspect the active `runtime/config.json` locally, check valid JSON and the [configuration reference](CONFIGURATION.md), and restore the intended fields without publishing the file. |
| Receipt storage is damaged or has an invalid record | Delivery is intentionally blocked rather than treating missing identities as unsent work. Preserve the file, reconcile pending actions against native history, and restore a consistent receipt/schedule snapshot. Do not remove the offending line or delete the journal just to retry. |
| Web service does not start | Inspect `runtime/bridge.err.log` for a source launch, or `runtime/web.log` and `runtime/supervisor.log` for a managed launch. Check the configured port before starting another instance. |
| A port belongs to another process | Identify that process before changing anything. Use a coordinated alternative configuration; do not kill an unrelated process or repeatedly start Bridge. |
| Web page loads but Codex stays reconnecting | Inspect `runtime/backend.log`, executable availability, and the existing Codex process. Recovery deliberately avoids replacing a live engine when identity/readiness is uncertain. |
| Phone cannot reach the private address | Confirm both devices' Tailscale connections and policy; inspect `tailscale status` and `tailscale serve status` locally. Keep the PC awake. Never enable Funnel as a workaround. |
| Phone setup reports an existing route conflict | Choose an unused `Connect-Phone.ps1 -HttpsPort` after inspecting the existing Serve routes. Do not replace another application's route. |
| Host/origin is rejected | Use the exact private URL produced by phone setup. Inspect `publicOrigin` and `allowedHosts` in the active configuration; avoid broad wildcard or security-bypass changes. |
| Native chat is visible but controls are unavailable | Check that the matching companions connected and the required capability is present. Older/incompatible or ambiguous hosts are deliberately read-only. See [Compatibility](COMPATIBILITY.md). |
| A send has an unknown outcome | Review the native conversation and delivery history before sending a new request. An automatic retry could duplicate work; a disconnected reply is not proof of failure. |
| Queue remains paused after Stop | This is deliberate. Reconcile native state and explicitly resume the intended work; unreadable state is kept paused. |
| Draft differs from the current editor text | Draft mirroring follows native storage commits. It is not a keystroke stream and never overwrites a phone draft. |
| Browser reports an unavailable app build | Refresh to load the currently available static assets. Capture the old/new build identifiers only if needed for a sanitized report. |
| A schedule time is rejected | Check the schedule's displayed time zone. Invalid or ambiguous local times at clock changes are rejected. The default zone is Europe/Amsterdam. |

## Upgrading an installation

Existing managed configuration is authoritative during an upgrade, including workspaces, private origin, feature choices and custom supervisor port. Source defaults apply only on first installation. Unversioned configurations migrate to `configVersion: 1`; future unsupported versions are refused rather than guessed.

1. Record the source revision with `git rev-parse HEAD`, current companion versions, and the official extension version. Read changes and compatibility notes before updating.
2. Verify the candidate source in a separate clean checkout using [Contributing](../CONTRIBUTING.md). Do not build a public archive from a running installation.
3. Finish or safely pause work and reconcile uncertain deliveries. Disable automatic startup/recovery while performing intentional maintenance so it does not race a stopped web service.
4. Protect a private backup of the relevant configuration and durable state if needed. Understand the [restoration limits](#local-data-and-retention) before relying on it.
5. Run the existing managed installer from the prepared source only after reviewing its effects. It can stop the identified Bridge web process, copy durable state, update local source/configuration, and register startup recovery. It does not intentionally terminate the detached Codex engine or reload active editors.
6. Update the local companions through `scripts/Install-Editor-Connection.ps1` when their code changed. Already-running native relays retain their loaded code until the next native connection; do not assume installed files immediately change active sessions.
7. Check local health, the private route, and the intended browser/native workflow. Confirm scheduled work and queues before re-enabling or resuming automatic activity.

There is no automated whole-installation rollback command or validated universal downgrade path. Keep a known source revision, but do not assume old code can safely consume newer runtime/native storage. Replacing source alone is not equivalent to restoring consistent operation.

## Executable repair

If an extension update moved the Codex executable, run this from the source checkout or managed installation, replacing the example with the matching installed executable:

```powershell
node scripts/setup.mjs --repair-codex --codex 'C:\path\to\codex.exe'
```

This changes only `codexPath` in the active configuration. A source checkout follows its managed-installation record. Workspaces, private origin, feature settings and credentials are retained, and active native sessions are not restarted. The configured shared backend uses the change on its next safe start; do not terminate active work to force it. Ordinary setup remains non-overwriting.

## Credential repair

Both credential files must contain the URL-safe 32-byte random token generated by setup. Missing, empty, truncated, or malformed credentials prevent startup. Normal setup refuses damaged existing files instead of rotating them.

If a protected valid backup exists, restore the affected token to the same installation. Do not copy tokens from an unrelated installation. A lost token cannot be recovered from configuration or browser state. Automatic credential regeneration is not supported; active native sessions must finish before deliberately replacing backend credentials. For an exposed token, use [Security](../SECURITY.md) instead of restoring compromised access.

## Local data and retention

| Location | Contents and implications |
| --- | --- |
| `runtime/config.json` | Private executable/workspace paths, allowed hosts, origin, and feature choices. |
| `runtime/access-token`, `runtime/backend-token` | Access credentials; back them up only in an appropriately protected location. |
| `runtime/receipts.jsonl` | Request identities, fingerprints, outcomes, and result/error metadata used for reconciliation. Deleting it discards delivery knowledge. |
| `runtime/schedules.json` | Schedule state and message text. An old restored copy can contain work whose later outcome is missing. |
| `runtime/uploads/` | Uploaded images. Pending/native work may still refer to these files. |
| `runtime/phone-read-events.jsonl` | Local read-event metadata including thread identities; not anonymous public telemetry. |
| `runtime/*.log` | Diagnostics. Review and sanitize before sharing any excerpt. |
| `runtime/web-builds/` | Static browser assets identified by content-derived build IDs. |
| `runtime/native-adapters/`, engine/editor copies, process records | Installation-specific integration and recovery state; not portable source artifacts. |
| Codex/VS Code's own storage | Native conversations, drafts, and queues outside Bridge's runtime; a Bridge backup is not a complete native-account backup. |

The project has no general automatic deletion policy or whole-installation restore command. Some supervisor/web log files rotate, but receipts, schedules and uploads are retained rather than automatically deleting delivery knowledge or referenced photos. Choosing a shorter retention period requires operator reconciliation first.

Take any consistency-sensitive backup during controlled downtime and protect it as sensitive data. Test restoration in isolation before trusting it. Restore/reconcile schedules and receipts together against actual native history; stale snapshots can omit knowledge of completed work. Do not start automatic delivery from an old backup without that review.

## Removing phone access or uninstalling

Disable the configured Serve route, using the port chosen during phone setup:

```powershell
tailscale serve --https=8443 off
```

A running supervisor can restore its configured private route, and the PowerShell guardian can restart the supervisor. Removing startup entries alone does not stop either running process. For lasting removal, handle all recovery layers after reviewing active work:

1. Disable or remove this installation's **Codex Bridge Background** scheduled task and its `Codex Bridge` sign-in entry under `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`. Inspect their command paths first so another installation is not affected.
2. Read the active installation's `runtime/guardian.json` locally. Verify that the recorded PID still belongs to PowerShell running that installation's `scripts/Start-Background.ps1`, then stop that guardian. A saved PID alone is insufficient because Windows can reuse it.
3. Identify the supervisor and web processes using `runtime/supervisor.json` and `runtime/bridge.json`, verifying their executable and command paths against that installation's `src/supervisor.mjs` and `src/server.mjs`. Safely stop the supervisor before the web process. Do not terminate an unrelated Node process or the detached Codex engine.
4. Confirm the intended Serve route is disabled; repeat the route-specific command above if recovery restored it during shutdown. For lasting phone removal, clear the active configuration's `publicOrigin` before deliberately restarting any recovery. Review [Configuration](CONFIGURATION.md) for reload behavior and separate credential handling.
5. If uninstalling, remove the local companions and clear their `chatgpt.cliExecutable` override to restore the normal native launcher on the next editor connection. Keep or securely remove local data according to your needs; removing the source checkout alone does not remove a managed installation.

For an exposed access code or stolen device, follow [SECURITY.md](../SECURITY.md). Disabling a route, logging out one browser, and rotating an access token have different effects; do not treat them as equivalent revocation.

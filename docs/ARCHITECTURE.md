# Architecture

This map describes the maintained source Git checkout. Source and test links refer to that checkout; a managed runtime installation does not include the Git history or test tree. Public-facing behavior and upstream compatibility limits are in [Compatibility](COMPATIBILITY.md); security assumptions are in the [security model](SECURITY-MODEL.md).

## Ownership and transport

A normal VS Code session keeps its native Codex process. The companion selects the executable belonging to the installed official extension and starts a stdio relay for future native connections. The relay forwards native input/output and branches events and narrowly routed controls to Bridge. A separate local app-server backend supports explicit phone fallback and the isolated Bridge editor.

```mermaid
flowchart TD
  Phone["Phone browser"] -->|"Private HTTPS and WSS"| Serve["Tailscale Serve"]
  Serve -->|"Loopback HTTP and WebSocket"| Web["Bridge web service"]
  Web <-->|"Owner-routed requests and events"| Relay["Native stdio relay"]
  Editor["VS Code and official extension"] <-->|"Native stdio"| Relay
  Relay <-->|"Native stdio"| Native["Editor-owned Codex process"]
  Web <-->|"Authenticated local RPC"| Shared["Shared fallback backend"]
  Web -->|"Receipts and schedules"| Runtime["Private runtime directory"]
```

The diagram shows logical relationships. `OwnerHub` and `RoutedRpc` run within the web service. Reading a chat does not resume an unloaded thread or take its writer lock. The shared-editor adapter can route a returning editor to an already-loaded fallback without replacing every native session with a single backend.

A separate queue-control companion uses the authenticated local `/api/editor-host` channel to access a compatible native coordinator. Its capability and revision checks are independent of merely observing a native owner. Experimental queue features remain disabled unless explicitly enabled in [configuration](CONFIGURATION.md#native-queue-options).

## Components and verification

| Responsibility | Implementation | Representative verification |
| --- | --- | --- |
| Application wiring and storage/native lifecycle | [`src/server.mjs`](../src/server.mjs) | [`test/protected-server.test.mjs`](../test/protected-server.test.mjs) |
| Injectable production HTTP/WSS boundary, login, cookies and host/origin rules | [`src/http-server.mjs`](../src/http-server.mjs) | [`test/http-boundary.test.mjs`](../test/http-boundary.test.mjs), [`test/input-security.test.mjs`](../test/input-security.test.mjs) |
| Authenticated browser transport and input bounds | [`src/live-socket.mjs`](../src/live-socket.mjs), [`src/input-security.mjs`](../src/input-security.mjs) | [`test/streaming.test.mjs`](../test/streaming.test.mjs), [`test/input-security.test.mjs`](../test/input-security.test.mjs) |
| Binary framing and additional channel encryption | [`src/wire.mjs`](../src/wire.mjs), [`src/channel-crypto.mjs`](../src/channel-crypto.mjs) | [`test/wire.test.mjs`](../test/wire.test.mjs), [`test/channel-crypto.test.mjs`](../test/channel-crypto.test.mjs) |
| Chat operations, queue controls, ownership rules | [`src/service.mjs`](../src/service.mjs) | [`test/queue.test.mjs`](../test/queue.test.mjs), [`test/native-queue-service.test.mjs`](../test/native-queue-service.test.mjs), [`test/queue-recovery.test.mjs`](../test/queue-recovery.test.mjs) |
| Native ownership and stdio relay | [`src/owner-hub.mjs`](../src/owner-hub.mjs), [`src/owner-proxy.mjs`](../src/owner-proxy.mjs), [`src/shared-editor.mjs`](../src/shared-editor.mjs) | [`test/owner-hub.test.mjs`](../test/owner-hub.test.mjs), [`test/owner-replay-process.test.mjs`](../test/owner-replay-process.test.mjs), [`test/shared-editor.test.mjs`](../test/shared-editor.test.mjs) |
| Editor companion and native queue adapter | [`editor-owner/`](../editor-owner/), [`src/editor-host-hub.mjs`](../src/editor-host-hub.mjs) | [`test/editor-host-channel.test.mjs`](../test/editor-host-channel.test.mjs), [`test/native-admission.test.mjs`](../test/native-admission.test.mjs), [`test/native-server-queue.test.mjs`](../test/native-server-queue.test.mjs) |
| Parent-related saved-child output | [`src/child-streams.mjs`](../src/child-streams.mjs), [`src/child-transcripts.mjs`](../src/child-transcripts.mjs), [`src/thread-streams.mjs`](../src/thread-streams.mjs) | [`test/child-streams.test.mjs`](../test/child-streams.test.mjs), [`scripts/child-stream-browser-check.mjs`](../scripts/child-stream-browser-check.mjs) |
| Model and reasoning selection | [`src/model-settings.mjs`](../src/model-settings.mjs), [`public/model-controls.js`](../public/model-controls.js) | [`test/model-settings.test.mjs`](../test/model-settings.test.mjs), [`scripts/plan-browser-check.mjs`](../scripts/plan-browser-check.mjs) |
| Passive chat-list status | [`src/thread-status.mjs`](../src/thread-status.mjs), [`src/thread-streams.mjs`](../src/thread-streams.mjs) | [`test/thread-status.test.mjs`](../test/thread-status.test.mjs), [`test/streaming.test.mjs`](../test/streaming.test.mjs) |
| Persisted queues, drafts, saved progress | [`src/editor-queue.mjs`](../src/editor-queue.mjs), [`src/editor-drafts.mjs`](../src/editor-drafts.mjs), [`src/saved-timeline.mjs`](../src/saved-timeline.mjs) | [`test/editor-queue.test.mjs`](../test/editor-queue.test.mjs), [`test/editor-drafts.test.mjs`](../test/editor-drafts.test.mjs), [`test/projected-tools.test.mjs`](../test/projected-tools.test.mjs) |
| Request receipts and scheduled delivery | [`src/journal.mjs`](../src/journal.mjs), [`src/scheduler.mjs`](../src/scheduler.mjs) | [`test/bridge.test.mjs`](../test/bridge.test.mjs), [`test/scheduler.test.mjs`](../test/scheduler.test.mjs) |
| Queue intent, locks, activation and recovery | [`src/queue-lifecycle.mjs`](../src/queue-lifecycle.mjs), [`src/lifecycle-contracts.d.ts`](../src/lifecycle-contracts.d.ts) | [`test/queue-recovery.test.mjs`](../test/queue-recovery.test.mjs), `npm run check:types` |
| Request identities, replay and answer confirmation | [`src/request-lifecycle.mjs`](../src/request-lifecycle.mjs) | Permission/request tests and the approval browser fixture, `npm run check:types` |
| Receipt compaction and guarded state backups | [`src/receipt-store.mjs`](../src/receipt-store.mjs), [`src/state-maintenance.mjs`](../src/state-maintenance.mjs), [`src/state-backup.mjs`](../src/state-backup.mjs) | [`test/journal-compaction.test.mjs`](../test/journal-compaction.test.mjs), [`test/state-backup.test.mjs`](../test/state-backup.test.mjs), [`test/restore-gate.test.mjs`](../test/restore-gate.test.mjs) |
| Backend connection and recovery | [`src/backend.mjs`](../src/backend.mjs), [`src/rpc.mjs`](../src/rpc.mjs), [`src/recovery.mjs`](../src/recovery.mjs) | [`test/recovery.test.mjs`](../test/recovery.test.mjs), [`test/bridge.test.mjs`](../test/bridge.test.mjs) |
| Browser state and controls | [`public/app.js`](../public/app.js), [`public/live-state.js`](../public/live-state.js), [`public/queue.js`](../public/queue.js), [`public/requests.js`](../public/requests.js) | The browser checks documented in [Contributing](../CONTRIBUTING.md) |
| Static build identity and caching | [`src/assets.mjs`](../src/assets.mjs), [`public/sw.js`](../public/sw.js) | Bundle parity checks in [CI](../.github/workflows/ci.yml) and browser fixtures |
| Windows install and supervised recovery | [`Install-Reliable-Bridge.ps1`](../Install-Reliable-Bridge.ps1), [`src/supervisor.mjs`](../src/supervisor.mjs) | Source review plus a separate Windows installation check; automated cross-platform tests are not proof of a real installation |

## A phone action

1. Pairing exchanges the private access code for a signed browser cookie. The browser opens `/api/live` with the required encrypted subprotocol; the server checks host, origin, session, and resource limits.
2. The browser sends a framed request with a transport ID and a named API path. State-changing operations also carry a durable request identity. Input validation happens before service dispatch.
3. The journal stores a fingerprint and pending receipt before invoking the action. Reusing the identity with different input is rejected. A confirmed duplicate returns the recorded result; an uncertain prior attempt requires reconciliation.
4. The service routes the operation to the current native owner or the appropriate shared backend. Native queue operations also check the available capability, source group, queue revision, and relevant turn state.
5. Native events and saved-state notifications update subscribed views. The browser uses stream identity and revisions to reconcile snapshots and deltas. Reconnection does not automatically repeat an uncertain mutation.

Chat-list observation keeps at most 256 status/rollout entries. The initial response admits at most six native metadata probes and six saved-file checks, sharing in-flight operations between concurrent requests. Remaining visible rows warm in the background with at most six concurrent probes, followed by one pushed list refresh. Passive goal and latest-turn summaries distinguish active goals and native safety reviews without opening a writer or reading a conversation body. Native evidence expires after 15 seconds; failed probes wait five seconds before another request-driven attempt. Saved-file checks are coalesced for one second, and unchanged mtime/identity/size signatures reuse their incremental reader. Native status events invalidate or replace the affected observation. Owner loss invalidates confirmation immediately, and late pre-disconnect replies cannot restore it. Unchecked, expired and saved-only evidence has explicit stale/observed fields; none can claim a confirmed running process. No interval loop is used.

The injected stream port is decorated by `ChildStreams`. Only server-known native parent/receiver relationships and encrypted supervisor worker identities establish child subscriptions. A dedicated transcript reader performs passive initial metadata/history reads, then scans saved changes on filesystem notifications without goal, queue or owner mutation work. Child snapshots, file paths and saved-state versions remain server-side. Every emitted child record passes `ChildOutputVisibility`; only changed public records and generic stream state reach the parent's encrypted socket. A directory watcher survives child-file replacement; missing metadata or failed directory watchers stay stale until a reconnect or explicit event. Child error retry loops are disabled. Parent unsubscribe releases its child bindings, with shared watchers retained only while another parent/viewer still needs them.

The internal HTTP and WebSocket interfaces support this application and are not promised as a stable external SDK. `HttpError` carries an HTTP status, message, and code. Delivery uncertainty is a distinct outcome (`delivery_unknown`), not a successful empty result.

## State and recovery

Cancelled-upload retention belongs to [`src/upload-lifecycle.mjs`](../src/upload-lifecycle.mjs). Server-verified cancellation starts a grace deadline; encrypted immutable per-image guards arbitrate reference publication against cleanup across processes. Existing native exposures remain pinned. [`test/upload-lifecycle.test.mjs`](../test/upload-lifecycle.test.mjs) covers ownership, delayed cleanup, cross-process preparation, restart and backup/restore. Cleanup runs behind the same mutation-drain boundary as other state maintenance.

`runtime/` belongs to the local installation and is never source material. It contains credentials/configuration, delivery receipts, schedules, uploads, process records, cached static builds, and diagnostics. Native Codex and VS Code also retain their own storage outside this directory. See the [data inventory](OPERATIONS.md#local-data-and-retention).

The service restores acknowledged Stop/resume intent before advancing queues. An interrupted or uncertain send stays unresolved until the relevant history/receipt establishes its outcome. Scheduled messages use the journal to distinguish confirmed delivery from an ambiguous interrupted dispatch.

`BridgeService` remains the facade for chat operations. `QueueLifecycle` owns queue locks, deadlines, pause/resume intent and restoration; `RequestLifecycle` owns native callback identities, replay reconciliation and answer confirmation. Narrow ports connect them to RPC, saved questions and current native adapters. Existing service accessors delegate to those owners for compatibility. Checked JSDoc is incremental: it covers these boundaries, not every existing module.

Receipt compaction serializes with append operations and retains the latest record for every request ID, including pending and uncertain requests. It preserves recovery ordering and does not compact the signed schedule audit. Startup reads bounded chunks rather than allocating the entire log as a string. The unique-request index still grows with the number of distinct actions; compaction is not permission to expire replay identities.

Backups temporarily suspend Bridge's automatic activation and new mutations, settle existing writers, then stage a signed allowlisted snapshot before making it available. This includes complete browser mutations through their audit outcome and all admitted draft writes through native compare-and-set settlement, even if the backend service is replaced. Encrypted `drafts/<sha256>.cbe` records and their attachment identities are included in backup/restore; startup, missing-key discovery and recovery reject malformed, plaintext or linked draft storage. Drafts have no plaintext legacy migration path. Native agent work continues independently. Restore writes a guard before copying state to a fresh destination. A guarded server does not connect its backend or expose restored API data/agent controls. The guard deliberately requires reconciliation before activation; a hash-valid old backup is not proof that its pending work has never run.

Web recovery and native engine lifetime are separate. A web-service restart disconnects browsers while leaving the detached engine running. Existing relays retain their loaded code until their next native connection.

Browser controls additionally pass through `DeviceAttribution`: a separate encrypted registry and signed evidence log validate approved browser keys and exact action proofs. Per-frame immutable actor context avoids sharing authority across concurrent socket requests. `DeviceIdentity` retains the browser signing key and uses the existing socket for nonce housekeeping when available; the HTTP alternate path signs the same durable action identity with a fresh nonce. Cookie renewal retains the authenticated session identity. Native relay channels remain separate. [Browser attribution](DEVICE-ATTRIBUTION.md) documents enrollment, evidence verification and limits.
## Design decisions to preserve

The development supervisor in `src/chat-supervisor.mjs` coordinates real app-server chats through existing service ports. It requires explicit activation, serializes team admission, checks available memory and binds each child identity before starting its first turn. `scripts/chat-supervisor.mjs` uses the signed local operator interface and the existing encrypted live socket; it never creates native Codex subagents. Supervisor task state is encrypted and included in guarded backups. Native status updates defer their disk writes during maintenance while the live view can continue receiving status. Team refresh passively reconciles child metadata and turn summaries after restart or reconnect without attaching to a writer. Activity labels retain the last observed state while separate freshness metadata identifies unconfirmed observations. Delivery uncertainty and queued intent are retained until authoritative evidence resolves them.

- **Native editor ownership:** observing a chat must not change its execution ownership or permissions.
- **No uncertain replay:** reconnection favors preserving delivery uncertainty over silently risking a duplicate agent action.
- **Private control surface:** the supported deployment is one trusted Windows user behind private HTTPS, with loopback local transports.
- **Capability-based native integration:** upstream private interfaces can change; unsupported or ambiguous state disables affected controls.
- **Explicit experimental paths:** server-queue display, queued dispatch, and new-input admission have independent opt-ins and capability checks.
- **Versioned static assets:** content-derived build IDs keep a browser's assets consistent; chat/API responses remain uncached.

The [versioned installation boundary](INSTALLATION-LIFECYCLE.md) stages exact manifest-verified payloads separately from persistent protected data. A dedicated authenticated guardian quiesces only its owned web role and preserves native sessions. Native WinForms setup and local settings/health use the same persistent data boundary. Release CI assembles an unsigned installer candidate; the legacy installer remains separate and public downloads remain source releases.

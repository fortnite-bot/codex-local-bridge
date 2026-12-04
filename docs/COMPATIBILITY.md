# Compatibility and behavior

This document describes the existing native integration contracts and their limits. The project is experimental, follows the maintained default branch, and depends on private upstream interfaces.

## Evidence boundary

The live checks described below were recorded in the repository README before the documentation reorganization, at commit [9684819](https://github.com/fortnite-bot/codex-local-bridge/commit/9684819e4d89611a2480c9400338e3e12913d359). They are historical maintainer reports, not a claim that those live checks were repeated for this documentation change. Companion version numbers refer to the Bridge companion, not a general compatibility guarantee for future Codex releases. Automated fixtures and current CI provide narrower, independently repeatable evidence; see [Contributing](../CONTRIBUTING.md).

There is no published exhaustive Codex/VS Code version matrix. Record exact Bridge revision, official extension version, companion version, platform, and tested workflow when adding a compatibility report. Use synthetic examples and keep account data, private device names, and transcripts out of public evidence.

## Queue synchronization and fallback


The app-server queue belongs to the running Codex backend. Its controls, including priority changes, update that queue and push the resulting order to connected browser views. Message IDs and payloads are preserved when reordering. Displaying these entries in VS Code's composer requires the compatible companion and opt-in adapter described below.

Approval cards show the command, reason, working directory, and requested access. Command choices follow the native request, including a session choice when Codex offers it. Additional permission requests can grant exactly the displayed access for the current turn or decline it. An unknown permission format can be declined here and reviewed in Codex; the browser cannot submit a broader custom grant.

Updated native relays keep a bounded in-memory snapshot of unanswered requests and send it when reconnecting. The web service also restores callbacks if a relay connects before backend startup finishes. The phone keeps a typed answer in its card while the owner is offline, disables sending, and re-enables it after recovery. Requests answered in VS Code while disconnected are removed when the complete snapshot arrives. This recovers pending questions; it never repeats an action or an uncertain response.

VS Code also has a separate composer queue. Its pending text and photos appear in the Bridge. With the corrected queue-control companion, supported caption edits, removal and within-source priority update the actual native queue and its input, preserving photos and metadata. Controls become available automatically after the matching helper connects; legacy or unsupported helpers remain read-only. Set `nativeQueueControls` to `false` in the private runtime configuration to disable these mutations. Website Send now/Steer requires the separate opt-in below; moving between the two queues is not yet supported.

The native server-queue adapter is experimental and disabled by default; `nativeServerQueue: true` in the private runtime configuration opts in. It connects the existing coordinator to original server submissions without copying them into composer storage. Once attachment is confirmed, both views display the installed coordinator's server-before-local source groups. Live tests with companion 1.1.2 verified native deletion, Resume in that group order, idle Send now, and active Steer, including exact photo bytes and single delivery. Dispatch reads authoritative turn status rather than the native history-subscription flag. Position numbers match the displayed list, with movement constrained to the source group's range. The native coordinator itself preserves these groups when reordering; cross-group interleaving is not offered here. Native drag reordering is unverified. Existing phone controls do not require this adapter.

Website Send now and Steer for native composer entries are a separate experimental path, disabled unless the private configuration enables `nativeQueuedDispatch: true` and a compatible companion advertises native dispatch support. They ask the original editor to prepare and send its stored message, preserving its context instead of rebuilding input in the web service. Queue revision, native ownership, and exact active-turn checks apply. Refused preparation leaves the message pending; uncertain delivery is not retried. Live website tests with companion 1.2.0 started an interrupted native queued photo and steered another into the exact running turn. Each delivered once with unchanged image bytes and the expected answer, over one WebSocket with no HTTP control requests. A separate live test preserved a queued native Plan choice after the composer returned to normal mode. Website Plan on/off also produced the corresponding turn modes without changing the model. Broader rich-context and permission-selection combinations remain unverified.

New website Queue messages can experimentally enter the original editor's native queue with companion 1.3.1 and private `nativeQueueAdmission: true`. This option is disabled by default. The editor appends through its own coordinator, retains the website request identity, captures the current native Plan choice and uses the thread's current server permissions. Upload IDs cross the encrypted control channel; the companion loads bounded, validated images from the local upload directory. The companion checks native queue-client readiness before persistence; ownership by itself is insufficient. A known refusal before admission can use the existing server-queue path; an unknown acknowledgement cannot. Older admission capabilities fall back instead of claiming this readiness contract. Existing server entries retain Codex's separate source group; moving them between legacy groups is not supported. Isolated tests exercised the installed native coordinator and replay preparation with photos, Plan on/off and three permission configurations. An installed website test then combined native and website entries in this queue, moved a website entry ahead of the native entry, and verified the same order in VS Code and automatic delivery. Original client IDs, exact photo bytes and native thread permissions were retained; Queue and Move used one WebSocket with zero HTTP control requests. Receipt reconciliation also covers a native snapshot arriving before its send receipt. Live compatibility checks also verified older-helper fallback without a native duplicate, captured queued Plan after returning the website to normal mode, and Stop/reconnect recovery with pending photo messages remaining paused beyond the fallback deadline.

Transport reconnects retain and revalidate the existing native binding instead of repeating discovery. Explicit reconnect commands and official extension changes still retire it. Pending sends are not replayed when a connection returns.

Normally VS Code consumes those records. When a recorded native send failure appears, the Bridge can hand a supported text/photo message to the app-server queue using the same client message ID. It checks existing queued and delivered identities before adding it. A known native failure bypasses the normal idle grace period while preserving FIFO, including messages already ahead of it. Failed messages cannot be edited while fallback is being reconciled, and fallback shares the per-chat queue operation lock. An active response is not interrupted to make room.

For other Bridge queue entries, the native consumer gets an idle minute before the Bridge attempts activation. Stop pauses automatic advancement. Recovery restores confirmed Stop and resume requests before observing queues or retrying native failures; a later queue notification cannot silently undo Stop. An authoritative new native turn can re-arm observation for a chat with a confirmed Bridge Queue, including when its owner reconnected late. Remaining work gets the normal idle grace period after that turn finishes. Unverifiable native queue state stays paused. An uncertain delivery after a disconnect is not automatically repeated. Messages with unsupported rich context, explicit permission overrides, or an incompatible captured Plan mode remain in VS Code for a native retry.

### Unsent drafts

**Draft in VS Code** displays persisted native draft text as storage commits arrive over the live connection. **Use text on phone** copies it into an empty phone composer. It refuses to overwrite an existing phone edit or flatten unsupported rich context into a sendable text-only message.

This is a read-only mirror: phone edits do not write back into the native composer. Draft updates depend on the editor persisting its state, so they are not a keystroke-level GUI stream. Native-format storage/browser checks cover creation, updates, deletion, and preservation of phone edits. An actual editor draft edit and deletion were also verified against an already-open installed website.

Questions and approvals appear as cards in the chat. Goal controls support pause, resume, edit, and delete; Plan mode and photos are available from the composer. Use Chat actions to archive a chat through Codex. Usage is available beside Schedules in the sidebar.

## Native ownership and history

The editor keeps its own backend. The relay forwards native input and output and branches events to the Bridge. A separate shared backend supports explicit phone fallback work. A returning editor can rejoin an already-loaded fallback on that same backend. Viewing an unloaded chat alone does not resume it.

Live native events feed the conversation directly. Filesystem notifications cover persisted queue, draft, and saved-state changes; healthy conversation updates do not rely on interval refreshes. Connection heartbeats and recovery timers still exist. Read-only saved progress is available when the owning live connection is unavailable.

For older native history projections, user submission IDs and confirmed saved assistant identities reconcile live events with history so a delivered message does not appear twice. Assistant IDs are replaced only when the saved ordinal, turn, phase, and exact content agree. A file-commit notification refreshes those identities if persistence follows the native event. Unmatched records are retained rather than merged by similar text.

Some older backends omit tools even from their full turn history. For completed turns, Bridge can restore public tool cards from the local saved records after verifying every projected message against its ordinal, turn, phase and full content. Restored commands participate in normal history pagination and can load their saved output. Active turns continue to use native events; unmatched or incomplete saved records leave native history unchanged. A reconnected view replaces old native cards from the recovered turn rather than showing both copies.

When a backend explicitly rejects `thread/items/list` as unimplemented, the website and shared editor connector can page full native turns instead. The adapter preserves item identities, outputs, photos, and forward/reverse cursors. Working native item endpoints pass through unchanged; support is checked again after reconnection. Connector changes apply to new editor connections without restarting running engines.

A running relay keeps its loaded code. Relay updates take effect when the editor next starts that connector process; installing the Bridge does not reload active editor work.

The browser uses binary records with ephemeral ECDH, HKDF-SHA-256, and directional AES-256-GCM keys inside authenticated WSS. This extra channel is not a replacement for TLS, a formally audited protocol, or protection against a compromised browser or PC. See [the security model](SECURITY-MODEL.md).

## Current limits


- The Codex app-server protocol and `chatgpt.cliExecutable` override can change. Matching executable discovery reduces version coupling; it cannot guarantee future compatibility.
- Native composer queue records are mirrored, including images. A recorded native send failure hands supported text/photo messages to the Bridge queue with the original client message ID. Normal waiting messages stay native; the matching queue-control companion supports caption edits, removal and within-source positions. Uncertain deliveries are not automatically retried. Additional rich context or explicit permission overrides require a native retry.
- Unsent native draft text is mirrored read-only in **Draft in VS Code**. Native storage commits push changes to the open website; there is no polling. **Use text on phone** copies into an empty phone composer. Phone edits do not write back to VS Code, and rich context is not silently flattened for sending.
- Native composer queue and draft discovery currently target standard VS Code on Windows, including existing named profiles. These persisted formats are private. Unsupported records are skipped without changing native files, and upstream format changes can require maintenance.
- No uninterrupted 20-hour or three-month compatibility guarantee has been established.

The companion follows installed extension metadata and watches extension changes to select the matching native executable for future connections. Contract tests exercise a changed extension path without reloading active work, and verify that native permission, Plan mode, photo, and unknown request fields pass through intact. These checks cover known contracts, not every permission UI or future upstream release.

## Where to go next

- [Configuration](CONFIGURATION.md) describes the default settings and experimental opt-ins.
- [Architecture](ARCHITECTURE.md) connects these behaviors to their implementations and tests.
- [Operations](OPERATIONS.md) covers diagnosis, upgrades, and removing access.
- [Security model](SECURITY-MODEL.md) records the security assumptions and remaining risks.

# Codex Local Bridge

Read and control local Codex sessions from a phone browser over a private Tailscale connection. VS Code remains the primary editor; opening a chat on the phone does not acquire an unloaded session's writer lock.

This is an independent Windows project. It is not an OpenAI product and is not affiliated with OpenAI, Microsoft, or Tailscale. It connects a browser to your PC; it does not add remote control to the official ChatGPT mobile app.

## Features

- Live conversation and tool output over one authenticated, encrypted WebSocket.
- Start, Queue, Steer, and Stop, with durable request receipts to prevent accidental repeats.
- Editable sending positions using Codex's native queue reorder operation.
- Bridge fallback for recorded native queue failures, preserving supported text, photos, and the original message identity.
- Read-only native draft text in the browser, with an explicit copy action that protects an existing phone draft.
- Questions and approval cards, image attachments, Plan mode, scheduled messages, goals, and native chat archiving.
- A VS Code companion that branches the native Codex stdio transport without scraping the editor UI.
- Private HTTPS through Tailscale Serve; no public ingress or Funnel is configured.
- Versioned static assets; chat responses are served with `no-store`.
- A touch layout designed around the iPhone 13 Pro's 390 × 844 CSS-pixel viewport, including safe-area and keyboard handling.

## Requirements

Windows 10/11, Node.js 22.13 or later, Python 3 for extension packaging, Microsoft VS Code with the official Codex extension, and a working Codex sign-in. Phone access requires Tailscale on both devices under an account or policy that allows them to connect.

## Setup

Run from PowerShell in the cloned project. Supply your own existing Codex executable and workspace; these paths stay in ignored runtime configuration.

```powershell
npm ci
node scripts/setup.mjs --codex 'C:\path\to\codex.exe' --workspace 'C:\path\to\workspace'
npm test
.\Start-Bridge.ps1 -OpenBrowser
```

For a managed background installation at `%LOCALAPPDATA%\CodexBridge`:

```powershell
.\Install-Reliable-Bridge.ps1
.\scripts\Install-Editor-Connection.ps1
.\Connect-Phone.ps1
```

The installation script copies the app and matching engine locally, registers sign-in recovery, and installs shortcuts. The supervisor requests that Windows stay awake while the Bridge runs, including on battery. Review this behavior before enabling background installation. Do not run installers against an installation with active work unless you have reviewed the migration code.

The editor connection sets the global `chatgpt.cliExecutable` override for the installed official extension. Existing sessions are not reloaded. Newly opened native connections use the matching executable discovered from the extension metadata. A separate queue-control companion can activate alongside an already-running native session; it does not change the native executable or restart Codex. For an isolated editor instead, use `Open-Bridge-VSCode.ps1`.

`Connect-Phone.ps1` derives the private hostname from Tailscale and configures Serve on port 8443 by default. It checks for an existing conflicting route. Open the private address shown by the script, choose **Connect phone**, and pair using the QR code. Treat the access code and pairing link like a password.

## Everyday use

Keep VS Code as your main workspace. With the PC powered on, the Bridge running, and Tailscale connected on both devices, open your paired private link on the phone and select a chat. Existing editor connections are discovered automatically; there is no release-this-chat or manual Connect step in the conversation.

| Control | Behavior |
| --- | --- |
| Send | Starts a response when the chat is idle. |
| Queue | Keeps a follow-up for a later response. The accepted message stays visible while waiting. |
| Steer | Sends an instruction to the active response. Available for a running, controllable chat through the composer options; it is not always shown. |
| Stop | Interrupts the current response. If a goal is running, it is paused so it cannot immediately restart the work. |
| Position → Move | Changes a message's sending position through Codex's native queue API. A changed queue is rejected rather than reordered using stale positions. |
| History | Opens delivery receipts without filling the conversation with queue history. |

### Queue synchronization and fallback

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

## How it works

```text
Phone browser -- private WSS --> Bridge web service -- local RPC --> Codex
                                     ^                              ^
                                     | native events and controls   |
                                VS Code stdio relay ----------------+
```

The editor keeps its own backend. The relay forwards native input and output and branches events to the Bridge. A separate shared backend supports explicit phone fallback work. A returning editor can rejoin an already-loaded fallback on that same backend. Viewing an unloaded chat alone does not resume it.

Live native events feed the conversation directly. Filesystem notifications cover persisted queue, draft, and saved-state changes; healthy conversation updates do not rely on interval refreshes. Connection heartbeats and recovery timers still exist. Read-only saved progress is available when the owning live connection is unavailable.

For older native history projections, user submission IDs and confirmed saved assistant identities reconcile live events with history so a delivered message does not appear twice. Assistant IDs are replaced only when the saved ordinal, turn, phase, and exact content agree. A file-commit notification refreshes those identities if persistence follows the native event. Unmatched records are retained rather than merged by similar text.

Some older backends omit tools even from their full turn history. For completed turns, Bridge can restore public tool cards from the local saved records after verifying every projected message against its ordinal, turn, phase and full content. Restored commands participate in normal history pagination and can load their saved output. Active turns continue to use native events; unmatched or incomplete saved records leave native history unchanged. A reconnected view replaces old native cards from the recovered turn rather than showing both copies.

When a backend explicitly rejects `thread/items/list` as unimplemented, the website and shared editor connector can page full native turns instead. The adapter preserves item identities, outputs, photos, and forward/reverse cursors. Working native item endpoints pass through unchanged; support is checked again after reconnection. Connector changes apply to new editor connections without restarting running engines.

A running relay keeps its loaded code. Relay updates take effect when the editor next starts that connector process; installing the Bridge does not reload active editor work.

The browser uses binary records with ephemeral ECDH, HKDF-SHA-256, and directional AES-256-GCM keys inside authenticated WSS. This extra channel is not a replacement for TLS, a formally audited protocol, or protection against a compromised browser or PC. See [the security model](docs/SECURITY-MODEL.md).

## Current limits

- The Codex app-server protocol and `chatgpt.cliExecutable` override can change. Matching executable discovery reduces version coupling; it cannot guarantee future compatibility.
- Native composer queue records are mirrored, including images. A recorded native send failure hands supported text/photo messages to the Bridge queue with the original client message ID. Normal waiting messages stay native; the matching queue-control companion supports caption edits, removal and within-source positions. Uncertain deliveries are not automatically retried. Additional rich context or explicit permission overrides require a native retry.
- Unsent native draft text is mirrored read-only in **Draft in VS Code**. Native storage commits push changes to the open website; there is no polling. **Use text on phone** copies into an empty phone composer. Phone edits do not write back to VS Code, and rich context is not silently flattened for sending.
- Native composer queue and draft discovery currently target standard VS Code on Windows, including existing named profiles. These persisted formats are private. Unsupported records are skipped without changing native files, and upstream format changes can require maintenance.
- No uninterrupted 20-hour or three-month compatibility guarantee has been established.

The companion follows installed extension metadata and watches extension changes to select the matching native executable for future connections. Contract tests exercise a changed extension path without reloading active work, and verify that native permission, Plan mode, photo, and unknown request fields pass through intact. These checks cover known contracts, not every permission UI or future upstream release.

## Development

```powershell
npm ci
npm test
npm run build:wire
npm run build:crypto
npm run check:release
```

Unit and transport tests use synthetic fixtures and do not require your account. `npm run smoke` is an optional live integration check: it starts real Codex work and may consume usage. Do not run it unintentionally in CI.

To exercise native-format draft commits and deletion through the real phone UI and encrypted channel, with synthetic storage and no account access, run:

```powershell
node scripts/draft-browser-check.mjs
node scripts/approval-browser-check.mjs --webkit
node scripts/history-browser-check.mjs --webkit
```

Browser checks use installed Google Chrome by default; `--webkit` uses Playwright WebKit (`npx playwright install webkit`). The approval check runs native-format fixtures through the real service and encrypted browser channel without granting any PC access. The history check covers live output arriving during an invisible older page and exhausted history staying closed. CI runs all three WebKit checks at iPhone 13 Pro dimensions, the automated suite on Windows and Linux with Node 22 and 24, reproducible bundle checks, dependency audits, and source/history secret scans. GitHub CodeQL and dependency updates are enabled. Security controls are informed by OWASP guidance; the project does not claim certification or an independent security audit.

See [CONTRIBUTING.md](CONTRIBUTING.md), [SECURITY.md](SECURITY.md), and the [release checklist](docs/RELEASE.md). The repository contains source only: no chats, access tokens, logs, screenshots, runtime configuration, or bundled editor/engine binaries.

## Removing access

Disable the configured Tailscale Serve route with `tailscale serve --https=8443 off`. Remove the **Codex Bridge Background** task and the `Codex Bridge` user sign-in entry if background installation was enabled. Finish active work before stopping Bridge processes. Uninstall the local companion and clear its `chatgpt.cliExecutable` setting to restore the normal native launcher on the next editor connection. Keep or securely remove local runtime data according to your needs.

MIT licensed. Third-party dependencies retain their own licenses; see [bundled-code notices](docs/THIRD-PARTY-NOTICES.md).

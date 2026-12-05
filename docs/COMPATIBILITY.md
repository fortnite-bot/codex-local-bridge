# Supported behavior and limits

Confirmed native queue failures retain their original message identity through fallback. Recovery re-arms existing accepted queues rather than adding the message again. Once handoff is confirmed and the failed copy still matches its original receipt fingerprint, Bridge removes that stale copy through the native coordinator using the current queue revision. Edited copies, uncertain sends and explicit Stop state are preserved. Automatic activation uses Queue start while idle, never Steer; a new explicit Queue can resume an earlier pause, but cannot override a later Stop.

Codex Phone Control supports Windows 10/11 with standard Microsoft VS Code and the official Codex extension. The phone interface runs in a browser; it is separate from the ChatGPT mobile app.

The project is experimental. Codex's app-server protocol, the editor's launcher setting, and native queue/draft formats can change. Unsupported or ambiguous integrations disable affected controls. There is no exhaustive upstream version matrix or long-duration reliability guarantee.

The packaged target is Windows 10/11 **x64**, .NET Framework 4.8 and stable Microsoft VS Code with the official Codex extension. The installer bundles Node 24; it does not bundle VS Code, Codex or Tailscale. Native and protocol evidence below identifies the narrower combinations actually checked. The phone layout targets iPhone 13 Pro Safari: WebKit fixtures exercise its 390×844 CSS-pixel viewport, reduced keyboard viewport and landscape, while physical iPhone and fresh-PC/reboot acceptance remain pending. Android Chrome is not a claimed deployment target.

Inspector discovery is isolated in `editor-owner/native-discovery.cjs`; private binding validation and execution stay in the native queue adapter. Its capability-based interface separates readable state, queue editing, queued dispatch, admission and server-queue observation. This makes unsupported changes safer to contain, not stable across upstream releases. Core history/streaming and normal app-server operations do not depend on heap discovery. Use the existing per-capability opt-ins; no general permission to bypass a missing native interface is implied.

## Versioned evidence

The maintained targets are in [compatibility-targets.json](compatibility-targets.json). [CI](../.github/workflows/ci.yml) installs Codex CLI **0.173.0-alpha.4.1** with its pinned npm integrity, checks 15 request contracts plus approval/event methods against its exported experimental schema, and initializes an isolated read-only stdio connection on Windows and Linux. It does not enqueue a prompt, invoke a model or use a signed-in account. Each run uploads a sanitized schema digest, exact CLI version, platform and checked methods.

Native editor evidence is narrower: Bridge source `66db8e6` was observed on Windows 10 build 19045 x64, VS Code **1.149.0**, official Codex extension **26.1123.101703**, CLI **0.173.0-alpha.4.1**, owner companion **1.0.0** and controls companion **1.3.1**. Conversation/queue reads and an unchanged-caption edit round-tripped through the live native coordinator, preserving message identities. This is one local combination, not a clean-machine test or certification of every control. The source packages now carry owner **1.1.0** and controls **1.5.4**; isolated package tests verify their contents, not activation inside that editor.

To repeat the protocol check, install the exact declared CLI separately and run `npm run check:upstream -- --codex <absolute-executable-or-wrapper.js> --output <report.json>`. A new target requires a reviewed integrity value, passing contract/transport reports and separately recorded native evidence for any native-editor claim. Passing schema checks alone cannot validate inspector discovery or private GUI behavior. The [upstream app-server documentation](https://github.com/openai/codex/blob/main/codex-rs/app-server/README.md) describes schema export; the checked contract is defined by the requests Bridge actually sends.

## Using the phone alongside VS Code

When no chat is selected, the home screen shows pending questions and approvals from connected/loaded chats and previously observed saved questions. If exactly one chat has a new, undismissed request, it opens automatically. An incomplete check is shown rather than treated as an empty result. Returning to the chat list does not repeatedly reopen the same question.

Use × to collapse a request without answering or declining it. The small saved-for-later entry remains available on the home screen and in the chat. Reopen it with **Answer** or **Open question**. This preference is stored in that browser, with request identities only; another device can have a different dismissal state. Typed answers remain in the current card while it is collapsed or receives live updates; they are not saved to browser storage. Clearing browser data also clears dismissal preferences.

VS Code remains the primary editor. Opening a conversation on the phone reads its available state without acquiring an unloaded chat's writer lock.

When the native connection is available, the phone receives live events and can use the controls supported by that owner. When it is unavailable, saved progress can still be readable, but live controls may be disabled. Explicit phone input can use the separate fallback backend; viewing alone does not start it.

A running native relay keeps its loaded code until its next normal connection. Installing an update does not reload your active editor sessions.

## Messages and queues

| Action | Behavior |
| --- | --- |
| Send | Starts a response in an idle, controllable chat. |
| Queue | Accepts a follow-up for later delivery and keeps it visible while pending. |
| Steer | Targets the exact running response; a changed or missing turn is rejected. |
| Stop | Interrupts the response, pauses a running goal, and pauses automatic queue advancement. |
| Edit, delete, or move | Requires a compatible native companion for native entries. Stale queue revisions are rejected. |

All waiting messages use the same Waiting status and the same Send now/Steer, Edit, Delete and position controls, regardless of where they were added. Controls remain visible but disabled while their required connection is unavailable. Caption edits retain existing photos.

The backend queue and VS Code's composer queue are distinct sources. Priority follows the native coordinator's source groups; arbitrary movement between legacy groups is not supported. Compatible phone input can join the native queue when the experimental admission option is enabled.

### Experimental native options

These options are disabled by default and require matching companion capabilities:

- `nativeServerQueue`: show backend submissions in the native coordinator without copying them into composer storage.
- `nativeQueuedDispatch`: use Send now or Steer on stored native composer entries through the original editor's preparation path.
- `nativeQueueAdmission`: place new phone Queue input into the original native queue after checking that its execution client is ready.

Ordinary native caption edits, deletion, and within-source positions are enabled when the matching queue-control companion is ready. Set `nativeQueueControls: false` to disable those mutations. See [Configuration](CONFIGURATION.md#native-queue-options) for settings and restart requirements.

### Delivery failures and reconnects

A recorded native send failure can fall back for supported text/photo input while preserving its original request identity. Normal waiting messages stay native. The native consumer gets an idle grace period before Bridge attempts activation of other eligible queued work.

A disconnect or missing receipt does not prove a send failed. Uncertain actions are not automatically repeated. Check the conversation and delivery history before sending again.

Stop intent survives recovery; a later queue notification must not silently resume it. Explicit Queue or a new authoritative native turn can resume eligible observation. Unverifiable queue state stays paused.

Fallback uses an explicit supported-shape contract. Unknown row, context, photo or submission-option fields, nonempty rich context, remote execution, captured service tiers and incompatible collaboration settings are refused before submission. Supported text, original photo bytes/identities and client metadata remain exact. Explicit permission overrides require handling in VS Code. These fixture boundaries do not establish compatibility with future native formats.

## Drafts, questions, and approvals

Model and reasoning selectors read the selected thread owner’s current model catalogue, including supported effort levels. Changes use native `thread/settings/update` for subsequent turns and preserve collaboration mode, existing mode instructions, permissions and service tier. A revision check rejects selections opened before a newer editor setting. No running turn is interrupted, and stored queue entries are not rewritten. If an entry needs recovery under its captured mode, retain or restore those settings before retrying it.

The chat list and open-chat header use **Goal running**, **Running**, **Review**, **Question**, or **Stopped**. Reviews and questions take priority over work indicators. Connection freshness is separate: a reconnect retains the last observed activity, with stale observations identified in the row tooltip, rather than inventing a stop or replacing activity with “Unavailable.” Unopened or inactive chats default to Stopped until activity is observed. Visible rows are checked in bounded background batches and updated through the existing live connection.

Opening a chat imports a supported VS Code text draft once into an empty composer. Later native updates do not overwrite phone edits. An existing Bridge draft takes precedence, including an intentionally cleared draft. Unsupported native context or attachments stay in VS Code. **Use text on phone** remains available for an explicit copy into an empty composer. Background saves when hiding the tab leave typing and focus available when you return. Edits made while a save is in progress stay pending and are saved when you leave the chat.

Leaving a chat saves its unsent text and uploaded-photo identities in Bridge's encrypted draft storage. Draft revisions reject stale browser saves. Intentional edits, including clearing an imported draft or sending it, are saved on departure; an empty field that is still loading never clears a native draft. Native write-back requires an atomic compare-and-set adapter with the original native revision. The current native adapter only observes saved SQLite state, so native updates and deletion stay disabled. The inspected extension has an internal persisted-record `expectedValue` guard, but buffered composer publishes, retained documents and attachment state have no revision-checked snapshot/flush acknowledgement on the current companion channel. A persisted-record match therefore cannot authorize a live composer write. Bridge retains its own draft quietly; native write-back limitations are explained in the draft help. Save failures, conflicting native edits and uncertain native writes still produce notifications. Ambiguous profile drafts and retained documents block automatic text import. The supported wrapper subset has a nested `draft` record and optional `viewState` containing known context arrays. Empty known context arrays do not make a plain wrapper rich. Attachments remain in the native record and disable text-only import; unknown wrapper, draft or view-state fields are rejected. Closing a browser before a save finishes can lose unsaved changes; navigation within Bridge waits for the save attempt.

Questions and approval cards preserve the native request's choices. The browser cannot grant broader custom permissions. Review unknown permission formats in Codex.

A disconnected question card retains a typed phone answer and disables sending until the owner returns. Requests answered elsewhere are removed when the complete pending-request snapshot arrives.

## History and live updates

Healthy conversation updates use native events. Filesystem notifications cover persisted drafts, queues, and saved progress; connection heartbeats and recovery timers still run.

Older backends can omit tool records or lack the item-history endpoint. Bridge can use saved completed-turn records and full-turn pagination, preserving identities rather than merging messages by similar text. Unmatched or incomplete saved records do not replace native history.

Chat lists check existing owners passively through a bounded, request-driven cache rather than relying solely on the state database. Fresh native events can establish activity even when list and metadata replies report `notLoaded`. Owner changes and disconnects invalidate that confirmation; expired or unavailable observations show **Last seen running** or **Status unavailable**. Saved rollout activity is always labelled **Observed working**, since a saved start marker cannot prove that a disconnected process is still running. Large lists can contain unchecked, explicitly stale rows while bounded reads catch up on later refreshes. There is no status polling interval. Progress refreshes keep running rows in their existing slots.

**Load earlier messages** continues to a user-prompt boundary, including Steer and delivered Queue prompts, and scrolls to the newly loaded segment. Unused rows from a native page remain available to the next click. Native child transcripts use the same boundary behavior.

### Native agents and Bridge supervisor

Native `collabAgentToolCall` records embed their receiver chats as tool-style output cards. Viewing a child uses passive metadata and history reads and never resumes it. Known native child output streams through the existing encrypted live socket when the native relay supplies notifications; reconnects reload available public history. Saved-only children also update while their parent is open: bounded parent-related subscriptions watch rollout filesystem notifications and send changed public records through that parent's existing encrypted socket. No child polling interval, attach or resume is used. Watchers are shared across viewers and released with the final parent subscription. The panel retains visible output while errors are labelled stale; file recreation, native events or reconnect can recover it. Missing child metadata or an unavailable directory watcher requires a later event or reconnect, rather than a retry loop. At most twelve related children per parent and fifty saved-child streams globally are watched; excess subscriptions are reported visibly. Bridge workers restored from encrypted supervisor state use the same passive path. Hidden reasoning and private server callbacks are excluded. Child deltas require a previously accepted public item identity for that child and matching item type/turn. Rejected identities cannot be revived by unlabelled deltas or completion events; unknown identities wait for a passive public snapshot. The same guard covers native embeds and Bridge supervisor projection. Unsupported agent record formats cannot establish a relationship and do not produce an embed.

Start a **Bridge supervisor** by explicitly asking Codex to use `bridge-supervisor` and supplying the tasks in your prompt. Codex uses the supervisor CLI/API; the browser has no team creation dialog. The server enforces one open main team, at most three workers and the available-memory check. Generic requests for agents do not activate Bridge supervision. The panel appears automatically when the conversation has an existing team. The panel collects visible worker output and exposes explicit queued follow-ups, exact-turn Stop and closing a finished team. Uncertain actions require reconciliation; they are not retried automatically.

## Reporting an integration problem

Include Windows, VS Code, official Codex extension and Bridge companion versions, plus the source revision if available. Describe whether the issue affects reading, a particular control, or reconnection. Use synthetic examples and keep pairing links, runtime files, chats and device identifiers out of public reports.

See [Troubleshooting](OPERATIONS.md#troubleshooting), [Architecture](ARCHITECTURE.md), and the [security model](SECURITY-MODEL.md).

## Native precautionary review

Controls companion 1.5.4 adds a distinct native-review capability. It reads a complete current explanation from the original editor cache, requires explicit human acknowledgment, checks an unchanged review revision, and invokes the native manager continuation path. It does not derive findings from ordinary messages or accept browser-supplied native context. Incomplete history tails, missing findings or native continuation context, unknown backend capability versions, and competing owners keep continuation disabled. This adapter also depends on private native interfaces and must be reverified when they change; the phone controls never grant a general bypass.

## Queue delivery recovery

Native admission checks required history support before persisting a message. If that endpoint is unimplemented or initialization is still busy after a bounded pre-admission wait, Bridge accepts the original input through the existing server queue. It never uses this fallback after an uncertain native admission. One failed delivery does not disable unrelated edit, reorder or delete controls.

Fallback retains a captured service tier only when it matches the original owner's known thread settings. Standard `default` and an explicitly reported unset tier are equivalent; missing settings are not treated as proof. Context checks run before a delivery receipt is opened. Historical receipts containing the exact former local context-validation refusal may be reconciled under their original fingerprint and request identity after current preflight succeeds. The correction is appended to the encrypted journal and carried into later receipts; transport uncertainties remain blocked. Older builds cannot read the added `rejected` receipt disposition, so do not downgrade a reconciled installation.

## Existing installation identifiers

Codex Phone Control was previously named Codex Local Bridge. Existing installation folders, executable names, extension IDs, private links, repository URLs and protocol identifiers retain their original names for compatibility. Existing shortcuts with the old name continue to work. A display-name change does not require pairing again or moving saved data.

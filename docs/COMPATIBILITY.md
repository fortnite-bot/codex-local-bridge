# Supported behavior and limits

Confirmed native queue failures retain their original message identity through fallback. Recovery re-arms existing accepted queues rather than adding the message again. Once handoff is confirmed and the failed copy still matches its original receipt fingerprint, Bridge removes that stale copy through the native coordinator using the current queue revision. Edited copies, uncertain sends and explicit Stop state are preserved. Automatic activation uses Queue start while idle, never Steer; a new explicit Queue can resume an earlier pause, but cannot override a later Stop.

Codex Local Bridge supports Windows 10/11 with standard Microsoft VS Code and the official Codex extension. The phone interface runs in a browser; it is separate from the ChatGPT mobile app.

The project is experimental. Codex's app-server protocol, the editor's launcher setting, and native queue/draft formats can change. Unsupported or ambiguous integrations disable affected controls. There is no exhaustive upstream version matrix or long-duration reliability guarantee.

Inspector discovery is isolated in `editor-owner/native-discovery.cjs`; private binding validation and execution stay in the native queue adapter. Its capability-based interface separates readable state, queue editing, queued dispatch, admission and server-queue observation. This makes unsupported changes safer to contain, not stable across upstream releases. Core history/streaming and normal app-server operations do not depend on heap discovery. Use the existing per-capability opt-ins; no general permission to bypass a missing native interface is implied.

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

Unsupported rich context, explicit permission overrides, or incompatible captured Plan settings require handling in VS Code.

## Drafts, questions, and approvals

**Draft in VS Code** shows persisted native draft text. **Use text on phone** copies it into an empty phone composer. It does not overwrite a phone edit, write back to VS Code, or flatten unsupported rich context. Changes appear when VS Code saves its draft state, rather than after every keystroke.

Questions and approval cards preserve the native request's choices. The browser cannot grant broader custom permissions. Review unknown permission formats in Codex.

A disconnected question card retains a typed phone answer and disables sending until the owner returns. Requests answered elsewhere are removed when the complete pending-request snapshot arrives.

## History and live updates

Healthy conversation updates use native events. Filesystem notifications cover persisted drafts, queues, and saved progress; connection heartbeats and recovery timers still run.

Older backends can omit tool records or lack the item-history endpoint. Bridge can use saved completed-turn records and full-turn pagination, preserving identities rather than merging messages by similar text. Unmatched or incomplete saved records do not replace native history.

## Reporting an integration problem

Include Windows, VS Code, official Codex extension and Bridge companion versions, plus the source revision if available. Describe whether the issue affects reading, a particular control, or reconnection. Use synthetic examples and keep pairing links, runtime files, chats and device identifiers out of public reports.

See [Troubleshooting](OPERATIONS.md#troubleshooting), [Architecture](ARCHITECTURE.md), and the [security model](SECURITY-MODEL.md).

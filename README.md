# Codex Local Bridge

[![CI](https://github.com/fortnite-bot/codex-local-bridge/actions/workflows/ci.yml/badge.svg)](https://github.com/fortnite-bot/codex-local-bridge/actions/workflows/ci.yml)

Read and control local Codex sessions from a phone browser over a private Tailscale connection. VS Code remains the primary editor. Opening an existing chat on the phone does not resume an unloaded session or acquire its writer lock.

**Status: experimental, Windows only.** The current default branch is maintained. Native integration depends on Codex and VS Code interfaces that can change; there is no guarantee of future compatibility or uninterrupted long-duration operation. The [compatibility notes](docs/COMPATIBILITY.md) distinguish implemented behavior, historical live checks, and unverified combinations.

This is an independent project with no affiliation with OpenAI, Microsoft, or Tailscale. It connects a browser to your PC; it does not add remote control to the official ChatGPT mobile app.

## What you can do

- Follow conversations and tool output over an authenticated, encrypted WebSocket.
- Send, Queue, Steer, and Stop, with durable request receipts to help avoid accidental repeats.
- Reorder queued messages, answer questions and approval cards, attach images, switch Plan mode, schedule messages, manage goals, and archive chats.
- See persisted native draft text and explicitly copy it into an empty phone composer.
- Connect the native editor through a companion that branches the Codex stdio transport without scraping the UI.
- Access the app through private Tailscale HTTPS. The scripts do not configure public ingress or Funnel.

The touch layout targets the iPhone 13 Pro's 390 × 844 CSS-pixel viewport, with safe-area and keyboard handling. Browser checks use synthetic data; this is not a claim of exhaustive device or accessibility coverage.

## Preview

![Actual Bridge interface with synthetic queue content](docs/images/queue-fixture.png)

This is the actual web UI rendered by WebKit with synthetic data, not a live account or proof of native delivery. [Reproduce the preview](docs/PREVIEW.md).

## Requirements

| Requirement | Purpose |
| --- | --- |
| Windows 10 or 11 | Supported host for setup, installation, and native editor integration. |
| Node.js 22.13 or later | Application and verification commands. CI covers Node 22 and 24. |
| Windows PowerShell and the .NET Framework C# compiler | PowerShell entry points and local launcher compilation. Setup expects the Framework64 v4.0.30319 compiler. |
| Python 3 | Packaging the local VS Code companions. |
| Microsoft VS Code and the official Codex extension | Native sessions and the matching Codex executable, with a working Codex sign-in. |
| Tailscale on the PC and phone | Private phone access; account/network policy must allow the devices to connect. |

Linux is used for automated tests, not supported as a deployment host. Account-free source checks are described in [Contributing](CONTRIBUTING.md).

## Quickstart

Run in PowerShell. First obtain and verify the source:

```powershell
git clone https://github.com/fortnite-bot/codex-local-bridge.git
cd codex-local-bridge
npm ci
npm run check
```

Inspect setup options with `node scripts/setup.mjs --help` (or `-h`); help works without changing configuration or starting anything, including on non-Windows development machines.

Then use your existing Codex executable and workspace. Replace both example paths with your own absolute paths. The executable normally lives under the installed official extension's `bin/windows-*` directory; use the build for your machine's architecture.

```powershell
node scripts/setup.mjs --codex 'C:\path\to\codex.exe' --workspace 'C:\path\to\workspace'
.\Start-Bridge.ps1 -OpenBrowser
```

Setup creates private `runtime/` configuration and tokens, applies a Windows ACL, and compiles the local launcher. It does not replace existing tokens or an existing configuration. The browser should open the Bridge; once the backend is ready, select an existing chat to inspect it. Sending a message or approving a request performs real work under your Codex account.

To connect the phone, keep both devices connected to Tailscale and run:

```powershell
.\Connect-Phone.ps1
```

Open the private address shown by the script, choose **Connect phone**, and scan the QR code. The default HTTPS port is 8443; `-HttpsPort` selects another unused port. Treat the access code, pairing link, and QR code like a password. See [configuration](docs/CONFIGURATION.md) and [troubleshooting](docs/OPERATIONS.md#troubleshooting) if the expected result does not appear.

### Optional background installation and native editor connection

After initial setup, these commands install a managed copy at `%LOCALAPPDATA%\CodexBridge`, add recovery at sign-in, install shortcuts, and connect your normal editor:

```powershell
.\Install-Reliable-Bridge.ps1
.\scripts\Install-Editor-Connection.ps1
```

The background process requests that Windows stay awake while Bridge runs, including on battery. The editor companion sets the global `chatgpt.cliExecutable` override for the official extension. Existing sessions are not reloaded; new native connections use the matching executable discovered from extension metadata. For an isolated editor, use `Open-Bridge-VSCode.ps1`.

Installation can replace the Bridge web process and migrate local state. Finish or safely pause work and review [upgrading an installation](docs/OPERATIONS.md#upgrading-an-installation) before installing over a running instance.

## Everyday controls

Keep VS Code as the main workspace and the PC powered on. Existing editor connections are discovered automatically; selecting a conversation requires no manual release or connect step.

| Control | Behavior |
| --- | --- |
| Send | Starts a response when the chat is idle. |
| Queue | Keeps a follow-up for later; an accepted message remains visible while waiting. |
| Steer | Sends an instruction to the active response when that chat can be controlled. |
| Stop | Interrupts the response and pauses a running goal and automatic queue advancement. |
| Position → Move | Reorders supported messages using the native queue API. Stale queue positions are rejected. |
| History | Shows delivery receipts. An uncertain delivery is not automatically repeated. |
| Draft in VS Code | Shows persisted draft text. **Use text on phone** copies into an empty composer without overwriting a phone edit. |

Questions and approvals appear as cards. Approval choices stay within the native request; an unknown permission format can be declined and reviewed in Codex. Goal controls support pause, resume, edit, and delete. Usage is beside Schedules in the sidebar. Archive is available after the selected chat has loaded.

## Native integration limits

- The editor keeps its own backend. A separate shared backend supports explicit phone fallback work; reading an unloaded chat does not take ownership.
- Native queues and drafts depend on private persisted formats in standard VS Code on Windows, including existing named profiles. Unsupported records are left unchanged.
- Queue editing requires a compatible connected companion. `nativeQueueControls: false` disables native queue mutations.
- Native server-queue display, queued Send now/Steer, and admission of phone messages into the native composer queue are separate experimental opt-ins, all disabled by default. See the [configuration reference](docs/CONFIGURATION.md#native-queue-options).
- Native queue reordering stays within source groups. Cross-group movement and native drag reordering are not established capabilities.
- Recorded native failures can use the supported text/photo fallback with the original identity. Uncertain deliveries, unsupported rich context, and incompatible captured permissions or Plan mode require reconciliation in the native editor.
- Draft mirroring is read-only and follows storage commits; it does not mirror each keystroke or write phone edits back into the editor.

See [compatibility and behavior](docs/COMPATIBILITY.md) for precise queue, reconnect, history, and historical verification details.

## Security and local data

This application can prompt a local coding agent and answer its approvals. Access is intended for your own trusted devices behind private HTTPS. Keep Codex's sandbox and approval controls enabled. The extra encrypted browser channel does not replace TLS or protect a compromised browser or PC.

Runtime configuration, tokens, receipts, schedules, uploads, and diagnostics remain local and are excluded from Git. Read the [security model](docs/SECURITY-MODEL.md), [reporting policy](SECURITY.md), and [operations guide](docs/OPERATIONS.md) before changing exposure, retaining backups, or removing access. The project claims no independent security audit or certification.

## Development and documentation

Run developer commands from a **source Git checkout**. The managed installation contains runtime dependencies and operator documentation; it is not a development checkout and does not include the Git history or test tree. Source/test links in the documentation refer to the checkout.

```powershell
npm ci
npm run check
```

This runs account-free source checks and automated tests. Browser checks, dependency auditing, and reproducible bundle checks are documented in [Contributing](CONTRIBUTING.md). **`npm run smoke` starts real Codex work and may consume usage; it is not part of the account-free checks.**

| Document | Use it for |
| --- | --- |
| [Contributing](CONTRIBUTING.md) | Development setup, verification, change expectations, and issue reports. |
| [Architecture](docs/ARCHITECTURE.md) | Components, data flow, ownership, and regression-test locations. |
| [Configuration](docs/CONFIGURATION.md) | Runtime fields, defaults, feature gates, and reload behavior. |
| [Operations](docs/OPERATIONS.md) | Health checks, diagnosis, upgrades, local data, and removing access. |
| [Compatibility](docs/COMPATIBILITY.md) | Native contracts, historical live checks, and known limits. |
| [Change history](docs/CHANGELOG.md) | User-facing changes and unreleased work. |
| [Release checklist](docs/RELEASE.md) | Source revision verification and distribution expectations. |
| [Project maturity checklist](docs/PROJECT-MATURITY.md) | The complete evidence-backed audit and remaining work. |

The repository distributes source and locally generated integration code; it does not include Codex/editor binaries or account data. MIT licensed; third-party dependencies retain their own licenses. See [bundled-code notices](docs/THIRD-PARTY-NOTICES.md).

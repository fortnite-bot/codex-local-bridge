# Codex Local Bridge

Read and control local Codex sessions from a phone browser over a private Tailscale connection. VS Code remains the primary editor; opening a chat on the phone does not acquire an unloaded session's writer lock.

This is an independent Windows project. It is not an OpenAI product and is not affiliated with OpenAI, Microsoft, or Tailscale. It connects a browser to your PC; it does not add remote control to the official ChatGPT mobile app.

## Features

- Live conversation and tool output over one authenticated, encrypted WebSocket.
- Start, Queue, Steer, and Stop, with durable request receipts to prevent accidental repeats.
- Questions and approval cards, image attachments, Plan mode, scheduled messages, goals, and native chat archiving.
- A VS Code companion that branches the native Codex stdio transport without scraping the editor UI.
- Private HTTPS through Tailscale Serve; no public ingress or Funnel is configured.
- Versioned static assets; chat responses are served with `no-store`.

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

The editor connection sets the global `chatgpt.cliExecutable` override for the installed official extension. Existing sessions are not reloaded. Newly opened native connections use the matching executable discovered from the extension metadata. For an isolated editor instead, use `Open-Bridge-VSCode.ps1`.

`Connect-Phone.ps1` derives the private hostname from Tailscale and configures Serve on port 8443 by default. It checks for an existing conflicting route. Open the private address shown by the script, choose **Connect phone**, and pair using the QR code. Treat the access code and pairing link like a password.

## How it works

```text
Phone browser -- private WSS --> Bridge web service -- local RPC --> Codex
                                     ^                              ^
                                     | native events and controls   |
                                VS Code stdio relay ----------------+
```

The editor keeps its own backend. The relay forwards native input and output and branches events to the Bridge. A separate shared backend supports explicit phone fallback work. A returning editor can rejoin an already-loaded fallback on that same backend. Viewing an unloaded chat alone does not resume it.

The browser uses binary records with ephemeral ECDH, HKDF-SHA-256, and directional AES-256-GCM keys inside authenticated WSS. This extra channel is not a replacement for TLS, a formally audited protocol, or protection against a compromised browser or PC. See [the security model](docs/SECURITY-MODEL.md).

## Current limits

- The Codex app-server protocol and `chatgpt.cliExecutable` override can change. Matching executable discovery reduces version coupling; it cannot guarantee future compatibility.
- Native composer queue records are mirrored, including images. A recorded native send failure hands supported text/photo messages to the Bridge queue with the original client message ID. Normal waiting messages stay native; editing native records still happens in VS Code. Uncertain deliveries are not automatically retried. Additional rich context or explicit permission overrides require a native retry.
- Unsent native draft text is mirrored read-only in **Draft in VS Code**. Native storage commits push changes to the open website; there is no polling. **Use text on phone** copies into an empty phone composer. Phone edits do not write back to VS Code, and rich context is not silently flattened for sending.
- Native composer queue and draft discovery currently target standard VS Code on Windows, including profile discovery for drafts. These persisted formats are private. Unsupported records are skipped without changing native files, and upstream format changes can require maintenance.
- No uninterrupted 20-hour or three-month compatibility guarantee has been established.

## Development

```powershell
npm ci
npm test
npm run build:wire
npm run build:crypto
npm run check:release
```

Unit and transport tests use synthetic fixtures and do not require your account. `npm run smoke` is an optional live integration check: it starts real Codex work and may consume usage. Do not run it unintentionally in CI.

See [CONTRIBUTING.md](CONTRIBUTING.md), [SECURITY.md](SECURITY.md), and the [release checklist](docs/RELEASE.md). The repository contains source only: no chats, access tokens, logs, screenshots, runtime configuration, or bundled editor/engine binaries.

## Removing access

Disable the configured Tailscale Serve route with `tailscale serve --https=8443 off`. Remove the **Codex Bridge Background** task and the `Codex Bridge` user sign-in entry if background installation was enabled. Finish active work before stopping Bridge processes. Uninstall the local companion and clear its `chatgpt.cliExecutable` setting to restore the normal native launcher on the next editor connection. Keep or securely remove local runtime data according to your needs.

MIT licensed. Third-party dependencies retain their own licenses; see [bundled-code notices](docs/THIRD-PARTY-NOTICES.md).

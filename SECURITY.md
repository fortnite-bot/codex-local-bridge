# Reporting vulnerabilities

Use the repository's **Security → Report a vulnerability** option for a private report. Do not post access codes, pairing links, runtime files, chats, or exploit details in public issues. If private reporting is unavailable, open a minimal issue asking for a private contact without including sensitive details.

Only the current default branch is maintained. There is no guaranteed response time or external security certification.

This service can prompt a local coding agent and answer its approvals. Anyone with a valid access code or authenticated browser can exercise those permissions. Restrict access to your own devices, retain Codex's sandbox/approval controls, and keep the service on loopback behind private HTTPS. Never enable Tailscale Funnel for this app.

The [security model](docs/SECURITY-MODEL.md) records trust boundaries, mitigations, and known limits. If an access code is exposed, disable the Serve route first, stop the web service safely, replace the ignored `runtime/access-token` with a fresh cryptographically random value, then restart only the web service and pair again. This invalidates existing cookies. A stolen backend token requires separate rotation after active native connections have been safely closed.

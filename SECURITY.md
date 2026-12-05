# Reporting vulnerabilities

Use the repository's **Security → Report a vulnerability** option for a private report. Do not post access codes, pairing links, runtime files, chats, or exploit details in public issues. If private reporting is unavailable, open a minimal issue asking for a private contact without including sensitive details.

The current default branch and latest published experimental prerelease are the maintenance targets; fixes are delivered in a new prerelease rather than by changing published artifacts. Older snapshots have no separate backport commitment. There is no guaranteed response time or external security certification.

This service can prompt a local coding agent and answer its approvals. A valid access code permits account-level reading; controls additionally require an approved browser key and signed action proof. Approved browsers share the local account's permissions. Restrict access to your own devices, retain Codex's sandbox/approval controls, and keep the service on loopback behind private HTTPS. Never enable Tailscale Funnel for this app.

For a lost phone or exposed access code, open the PC application and choose **Disable phone access**. The protected policy is saved before browsers are disconnected and survives recovery or restart. Native work continues. When ready, choose **Pair again with new access**, obtain the replacement link and compare the browser key on the PC. Old links and cookies stop working. A deliberate Stop remains saved until Start.

Source-managed installations use the same policy through the [local operator commands](docs/OPERATIONS.md#removing-phone-access-or-uninstalling). Do not manually edit credentials or the protected policy as a shortcut. Browser re-pairing preserves backend credentials, native sessions, receipts and stored work. A stolen backend token requires separate credential repair after active native connections have been safely closed.

The [security model](docs/SECURITY-MODEL.md) records trust boundaries, mitigations and known limits. [Operations](docs/OPERATIONS.md#removing-phone-access-or-uninstalling) distinguishes phone revocation, route removal and uninstall; do not terminate unrelated processes or treat those operations as equivalent.

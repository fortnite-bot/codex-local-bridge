# Change history

This file records user-facing changes beginning with the repository-maturity work. The project currently distributes the current default branch; these notes do not imply published historical versions. Earlier changes remain in the authentic [commit history](https://github.com/fortnite-bot/codex-local-bridge/commits/main/).

## Unreleased

### Added

- Account-free verification through `npm run check`, covering source/privacy policy, JavaScript syntax, local documentation targets, and the automated suite.
- Isolated companion artifact verification through `npm run check:package`, which builds and inspects both real VSIX packages without installing extensions or using an account.
- A complete [maturity checklist](PROJECT-MATURITY.md), source-mapped [architecture](ARCHITECTURE.md), [configuration reference](CONFIGURATION.md), and [operations guide](OPERATIONS.md).
- Concise contribution and agent instructions, and focused bug/feature report forms.
- Setup CLI help and early validation of unknown, incomplete, duplicate, or empty arguments.

### Changed

- The README now prioritizes current status, prerequisites, setup, everyday controls, and documentation navigation. Detailed native behavior and historical live reports are preserved in [Compatibility](COMPATIBILITY.md).
- The release checklist describes the existing public source project and future intentional releases instead of repeating an initial private-to-public publication procedure.
- Configuration rejects malformed field shapes and quoted boolean values, and reports missing or invalid JSON without echoing private contents. Existing valid configuration values and unknown future fields are preserved. See [Configuration](CONFIGURATION.md) before upgrading a hand-edited installation.
- The managed installer includes the documentation, project license, security policy, and contribution guide.
- Revocation guidance accounts for startup entries, the PowerShell guardian, and the supervisor restoring the web service or private route.

### Fixed

- The status endpoint reports the root package version instead of a separate hardcoded value.
- Source/privacy checks inspect nonignored new files before staging, rather than overlooking them.

For validation evidence and remaining Windows, upstream, device, and operational limits, see the [maturity checklist](PROJECT-MATURITY.md). No native queue opt-in, permission, delivery, or ownership semantics were intentionally changed in this revision.

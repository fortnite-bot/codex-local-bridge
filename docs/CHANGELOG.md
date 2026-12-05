# Changelog

Changes on the current source branch are listed under Unreleased. There are no tagged releases yet.

## Unreleased

### Added

- Explicit executable repair with `node scripts/setup.mjs --repair-codex --codex <path>`, preserving other active settings and credentials.

- Setup help and validation for incomplete or invalid command-line arguments.
- Setup, configuration, troubleshooting, and contributor guides.
- A synthetic interface preview that can be regenerated without a Codex account.
- Shared source, syntax, documentation, and test checks, plus companion package validation.

### Changed

- Configuration rejects malformed fields and quoted Boolean values without printing private contents.
- Managed installations include documentation, licenses, and security instructions.
- Access-removal instructions cover startup recovery, the guardian, supervisor, and web service.
- The README focuses on setup and everyday phone use.

### Fixed

- Missing or damaged credentials prevent startup; setup refuses invalid existing tokens instead of silently regenerating them.
- Managed upgrades preserve the active configuration, custom supervisor port and existing credentials rather than substituting stale source defaults. Initial state migration includes uploads.
- Native fallback rejects unknown semantic context and unpreservable options instead of dropping them from the submitted message.

- Damaged receipt records block recovery instead of silently losing delivery history. Preserve the journal and reconcile native history before restoring a consistent backup.
- Application status reports the package version.
- Source checks include nonignored new files before staging.

For upgrade precautions, see [Operations](OPERATIONS.md#upgrading-an-installation). For integration restrictions, see [Compatibility](COMPATIBILITY.md).

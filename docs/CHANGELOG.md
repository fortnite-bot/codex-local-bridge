# Changelog

- Queue and request lifecycles have separate state owners and checked JSDoc boundaries. Inspector discovery is isolated inside the optional native adapter.
- Receipt startup uses bounded reads and automatic serialized compaction retains every latest request outcome. Authenticated maintenance can create signed, consistent Bridge-state backups; verified restoration uses a fresh destination and blocks data/agent access until delivery reconciliation.

- The home screen highlights chats waiting for an answer or approval, and opens a single newly actionable chat automatically. Questions can be dismissed with × in either view and reopened later; dismissal is local to the browser and never sends or declines an answer.

- Confirmed native queue fallbacks resume observation after web recovery, including native owners outside the shared loaded list. Unchanged failed copies are retired through the native coordinator after confirmed handoff, and idle status can recover a missed completion event. Automatic recovery starts queued work only when idle; it does not steer a running turn.

- Scheduled messages now have content hashes and signed revision history, authenticated edits retain their audit trail, and Schedules can export an independently verifiable audit. Unexpected storage changes disable scheduled delivery; unsigned history is explicitly imported as a new baseline.

- Scheduling offers Now and Usage Reset alongside custom dates, with a one-calendar-month limit on new and edited schedules.

Changes on the current source branch are listed under Unreleased. There are no tagged releases yet.

## Unreleased

- Unified waiting-message controls and labels across editor and phone input; caption edits preserve photos and reject changed attachments.

### Added

- Scheduled Queue work opens VS Code when needed and catches up after Windows sign-in and Bridge startup. Editor-start failures stay pending; late Steer messages retain their safety cutoff.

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

- Damaged receipt records block recovery instead of silently losing delivery history. Preserve the journal and reconcile native history before restoring a consistent backup.
- Application status reports the package version.
- Source checks include nonignored new files before staging.

For upgrade precautions, see [Operations](OPERATIONS.md#upgrading-an-installation). For integration restrictions, see [Compatibility](COMPATIBILITY.md).

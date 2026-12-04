# Changelog

## Unreleased

## 0.2.0-alpha.2

- Normalize source ZIP timestamps to UTC so archives match across local and CI timezones. A regression builds the same committed tree under UTC and a non-UTC POSIX timezone.
- The first prerelease contains identical source files but its ZIP metadata depended on the build timezone. This correction uses a new immutable version; no configuration, storage or companion migration is required.

## 0.2.0-alpha.1

Experimental source prerelease. This is not a one-click Windows installer. Follow the [setup guide](GETTING-STARTED.md); preserve your private runtime when upgrading.

### Added

- Exact-version Codex protocol checks on Windows and Linux, with downloadable CI reports. Native editor observations are documented separately from protocol compatibility.
- Daily event-driven signed backups of Bridge state, retaining three verified automatic generations. Manual backups, incomplete snapshots, uploaded images and delivery identities are preserved. Set `automaticBackups: false` to opt out.
- Reproducible source archives, checksums and a release manifest linking application, companion and upstream versions to the source commit. The release workflow checks the extracted distribution before publishing.
- Checked queue, approval and queue-control contracts, plus enforced formatting of the critical lifecycle and storage modules.

### Changed

- Queue and approval lifecycles own their state outside the main service. Inspector discovery is isolated inside the optional native adapter.
- All waiting prompts use the same controls. Caption edits preserve photos and reject changed attachments. An unrelated fallback backlog no longer disables other native entries.
- Home highlights unanswered requests with reversible dismissal. Scheduled Queue work catches up after Windows sign-in and Bridge startup, opening VS Code when needed.
- Scheduling offers Now, Usage Reset and custom dates, with signed edits and a one-month limit for new or edited schedules.

### Safety and upgrade notes

- Receipt compaction retains every latest delivery identity and outcome. Signed, verified backups restore only to a new guarded destination and require delivery reconciliation before activation.
- Backups contain credentials and signing keys and are not encrypted at rest. Keep the runtime and backups private; see [Operations](OPERATIONS.md#supported-state-maintenance).
- Codex private native interfaces can still change. Source companion versions are independently packaged; active editors retain their loaded code until normal reconnection. Read [Compatibility](COMPATIBILITY.md) before upgrading.
- There is no clean-machine installer acceptance, exhaustive upstream matrix, long-duration guarantee or Windows code-signing claim for this prerelease.

See [Releases](RELEASE.md) for versioning and verification, and [Operations](OPERATIONS.md#upgrading-an-installation) for upgrade precautions.

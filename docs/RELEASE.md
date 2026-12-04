# Source revision and release checklist

The project currently maintains the default branch and distributes source. The root package is private; its version is not a promise of a published npm package or a stable public API. Companion packages have their own integration versions. There are no implied historical releases or support guarantees.

Use this checklist from a source Git checkout for a candidate source revision or a deliberate future tagged release. The managed installation is not a development checkout; it does not include the Git history, test tree, or full development dependencies. Record the exact commit and evidence in the pull request/release notes; avoid adding static test-count claims to the README.

## Prepare a candidate

- [ ] Use a clean source checkout and an identifiable commit; never copy a running installation into a distributable archive.
- [ ] Run `npm ci` and `npm run check`.
- [ ] With Python 3 available as `python` on PATH, run `npm run check:package` to build and inspect both companion VSIX packages in isolation. This does not install extensions or access an account.
- [ ] Run `npm audit --audit-level=moderate`; triage findings without broad suppressions.
- [ ] Rebuild both browser bundles and require `git diff --exit-code -- public/wire.js public/channel-crypto.js` to pass against the candidate commit.
- [ ] Run all four WebKit fixtures described in [Contributing](../CONTRIBUTING.md).
- [ ] Review the Windows/Node and Linux/Node CI results on the actual candidate, including browser, dependency, generated-bundle, and secret checks.
- [ ] Run the pinned/checksummed Gitleaks version configured in [CI](../.github/workflows/ci.yml) over the source and complete Git history with redacted output. Resolve findings before distribution.
- [ ] Review configuration examples, native capability gates, limitations, and operations instructions against the shipped behavior.
- [ ] For installer or companion changes, separately record whether a safe Windows installation/native compatibility check was performed. Fixture success does not establish a live installation result.
- [ ] Update the [Unreleased change history](CHANGELOG.md#unreleased) with user-facing changes and any upgrade implications.
- [ ] Update affected [maturity checklist](PROJECT-MATURITY.md) evidence and leave unverified items explicit.

## Inspect the distributed tree

- [ ] Inspect tracked and nonignored new files. Exclude runtime directories, credentials, personal paths/device names, account exports, logs, private screenshots, generated VSIX packages, and upstream engine/editor binaries.
- [ ] Check that documented source/runtime dependencies and required documentation/notices are included in the applicable distribution path.
- [ ] If producing local companion packages, verify manifest identity/version and intended installation path. These packages contain machine-specific installation configuration and are not generic public artifacts.
- [ ] Confirm license and bundled-code notices still match included material.
- [ ] Verify a separate clone of the candidate revision and its documented account-free checks. Inspect the remote tree, not just the working directory.

The repository is already public. The initial publication procedure of staging a new repository privately applies only to a separate future publication/visibility change; ordinary maintenance does not require changing this repository's visibility.

## Repository controls

- [ ] Confirm the required CI contexts are still enforced for the target branch. A workflow file alone does not establish that a merge rule exists.
- [ ] Review workflow permissions and immutable Action dependencies; preserve credential isolation for pull requests.
- [ ] Confirm private vulnerability reporting and available dependency/secret protections, and record anything inaccessible or unavailable.
- [ ] Use the current maintainer policy in [SECURITY.md](../SECURITY.md); do not promise an unstaffed response deadline.

## If creating a tagged release

- [ ] Choose a new version/tag intentionally and make the relationship among source revision, root package, companion versions, and any artifacts explicit.
- [ ] Prepare user-facing notes from the [change history](CHANGELOG.md), describing changes, fixes, known issues, compatibility, and required migration actions. Keep unpublished work under Unreleased until a release is actually made.
- [ ] Identify the exact source commit and verified artifact origin. Add checksums or stronger provenance/signatures if distributing binaries that need them.
- [ ] Document any breaking configuration, protocol, or native-storage assumptions and the practical upgrade path.
- [ ] Leave an existing published version immutable; distribute corrections under a new identifier.
- [ ] Check the actual published links/artifacts and installation instructions. Do not create a release solely to fill a maturity checkbox.

Do not upload local verification artifacts containing account, device, conversation, or credential data. Public evidence can summarize sanitized results and link to synthetic tests and CI. A release must not claim certification, exhaustive upstream compatibility, tested rollback, or long-duration reliability without the corresponding evidence.

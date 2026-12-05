# Versions and releases

Download named versions from [GitHub Releases](https://github.com/fortnite-bot/codex-local-bridge/releases). Version `0.5.0-alpha.1` adds the experimental Windows installer; earlier releases contain source only. Follow [Getting started](GETTING-STARTED.md). No upstream editor/Codex executables, local credentials, runtime data or machine-configured VSIX files belong in a public release.

## Version policy

Application tags match `package.json` and `package-lock.json`: `v<version>`. A prerelease suffix such as `-alpha.1` identifies experimental behavior. While the application is below 1.0, minor versions may introduce incompatible behavior; patch versions fix compatible behavior. Release notes must describe changed configuration/storage contracts and upgrade steps. The latest published prerelease and current default branch receive fixes without an older-version backport or response-time promise.

The two companions have separate package versions because they load inside VS Code independently. Every release manifest identifies their source versions. A running editor retains its loaded companion until normal reconnection; publishing a release does not reload it. Browser build IDs identify static content, not a separate product version.

## What the download proves

- `codex-local-bridge-<version>-source.zip` is built from the tagged Git commit with a stable archive prefix.
- `release-manifest.json` records the source commit/date, application and companion versions, declared compatibility scope, archive size and digest.
- `SHA256SUMS` covers the source ZIP and manifest. On Windows, compare `Get-FileHash -Algorithm SHA256 <download>` with its entry. Checksums detect changed bytes; they do not establish trust in an unrelated download site.
- The [release workflow](../.github/workflows/release.yml) reruns the [CI workflow](../.github/workflows/ci.yml), including Windows/Linux Node 22/24, extracted-archive checks, WebKit fixtures, package checks, secret/history scanning and exact upstream protocol checks. Reports belong to that tag/commit, not an earlier green branch.

An upstream protocol report is not certification of native inspector compatibility, a physical phone, fresh Windows installation, rollback, security audit or months of uptime. See the [versioned compatibility evidence](COMPATIBILITY.md#versioned-evidence).

## Prepare a release

1. Update the application/lockfile version together, write a matching version section in [Changelog](CHANGELOG.md), and update configuration, security, operations and compatibility guidance where behavior changed.
2. Review exact dependency pins, upstream npm integrity and native evidence scope. Never silently broaden a compatibility target.
3. Run `npm ci`, `npm run check`, `npm run check:package`, all documented WebKit fixtures and the declared upstream checks. Rebuild browser bundles and require no generated diff. Scan source and full Git history with the pinned Gitleaks version in CI.
4. Commit the candidate. From a clean checkout, run `npm run check:distribution` and `npm run build:release -- --tag v<version> --out <new-directory>`. The distribution check extracts the actual archive, installs its locked dependencies and runs account-free syntax, docs, static, formatting and behavior checks outside the original checkout. Git supplies a temporary file inventory for source checks; no commit history is fabricated. No installation/account/native-editor acceptance is implied.
5. Review the final PR and exact-head CI/CodeQL results. Merge into the default branch and require its verification results before creating the matching version tag at that exact commit.
6. Push the tag. The release workflow accepts only a default-branch commit with the matching package version. It creates a draft, uploads all source assets and checksums, then publishes. Prerelease versions are marked as such. Existing assets are not overwritten on rerun; resolve a failed draft deliberately or use a new version for corrections.
7. Verify published assets against the manifest and checksums, the tag's source commit and workflow result. Where GitHub immutable releases are enabled, check the release's Immutable indicator and use `gh release verify <tag>` / `gh release verify-asset <tag> <file>` as supported by your GitHub CLI. See [GitHub's integrity guidance](https://docs.github.com/en/code-security/concepts/supply-chain-security/immutable-releases).

Do not republish a version with different contents. A correction gets a new identifier. Keep private test logs, pairing links, device/workspace names and operational backups out of notes and artifacts. Preserve native ownership, permissions, uncertain deliveries and Stop intent during any local upgrade; see [Operations](OPERATIONS.md#upgrading-an-installation).

## Windows application assets

The [Windows application workflow](../.github/workflows/windows-application.yml) runs for proposed changes and releases. It fetches an exact Node 24 runtime archive with a pinned digest and license, builds a self-extracting GUI and generic companions, and verifies the packaged lifecycle and rendered setup views. Git, npm, Python and compilation are build-runner requirements; target users need .NET Framework 4.8, Microsoft VS Code with official Codex, and Tailscale.

A release includes `CodexBridge-<version>-win-x64-Setup.exe` and `windows-release.json` alongside the source assets. The collector refuses validation builds, foreign source revisions, version mismatches or changed executable bytes before extending `SHA256SUMS`. The release job creates [GitHub artifact attestations](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations) for the published bytes. Verify them with `gh attestation verify <file> --repo fortnite-bot/codex-local-bridge`; attestations establish workflow provenance and do not replace an independent code audit.

Executables are **unsigned**: no Windows publisher certificate is available. Checksums and GitHub attestations are separate from Authenticode signing. Experimental releases must disclose missing clean-machine, interactive/reboot and physical-phone evidence; do not call the application stable on the basis of synthetic CI. Legacy managed installations are not adopted by graphical setup. See [installation lifecycle](INSTALLATION-LIFECYCLE.md) before upgrading an existing deployment.

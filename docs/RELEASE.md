# Release checklist

- [ ] Use a clean source checkout; do not copy a running installation.
- [ ] Run `npm ci`, `npm test`, `npm audit`, both bundle builds, and `npm run check:release`.
- [ ] Review source and docs for personal paths, device/tailnet names, chat IDs, transcripts, screenshots and secrets. Automated scanning is only one part of review.
- [ ] Run a current Gitleaks directory scan and full Git history scan with redacted output. Resolve findings without broad suppressions.
- [ ] Check the staged Git tree and package file list. Exclude runtime, engine/editor binaries, credentials, logs, private screenshots and generated VSIX packages.
- [ ] Push to a private repository first. Clone it independently and repeat tests/scans against the remote commit.
- [ ] Enable private vulnerability reporting, dependency alerts, and available secret-scanning/push-protection features. Document unavailable controls.
- [ ] Require passing CI, review workflow token permissions, and pin third-party Actions to reviewed commit hashes.
- [ ] Confirm limitations and setup instructions match the shipped code. Do not claim certification or untested long-duration reliability.
- [ ] Make public only after the above checks pass. Confirm anonymous access to the intended commit and no unexpected remote files.

Do not upload local verification artifacts. A release notes summary may describe aggregate test results without personal examples or raw logs.

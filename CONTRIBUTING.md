# Contributing

Keep changes focused and explain the observable behavior, relevant tradeoffs, and validation in pull requests. Add regression tests for security boundaries and delivery ordering; avoid tests that simply repeat implementation details.

Use Node.js 22 or later and run `npm ci`, `npm test`, `npm audit`, and `npm run check:release`. Rebuild browser bundles when their source changes. The workflow tests Windows and Linux; the application and installer are supported on Windows only.

Use synthetic chat IDs, reserved example domains, and temporary directories in tests. Never commit your runtime directory, account exports, local configuration, screenshots containing conversations, personal device names, or tokens. Do not include production evidence in fixtures.

Do not reload editors, stop backends, change permissions, or submit prompts as a side effect of a read-only operation. Native VS Code remains the primary interface. Capability detection must fail with an actionable error when an upstream feature is missing.

Report security issues privately as described in SECURITY.md.

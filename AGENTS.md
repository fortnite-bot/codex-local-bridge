# Working on Codex Local Bridge

Read `README.md` for scope, `docs/ARCHITECTURE.md` for the component map, and `docs/COMPATIBILITY.md` for native contracts. `docs/PROJECT-MATURITY.md` retains the full project audit; update affected evidence and remaining work when resolving an item. Keep the matching checkbox dispositions in `todo.md` synchronized; checked means the documented scope is addressed or justified as not applicable, not an unrestricted integration guarantee.

## Development

- Work from a source Git checkout; the managed installation is not a development checkout and omits the Git history, tests, and full development dependencies.
- Use Node.js 22.13 or later and install with `npm ci`.
- Run `npm run check` for source/privacy checks, JavaScript syntax, local documentation targets, and automated tests.
- Run relevant browser fixtures from `CONTRIBUTING.md` for UI/transport changes.
- Run `npm run check:package` with Python 3 for companion/package changes; it builds isolated VSIX artifacts without installing them. `npm run check` stays Node-only.
- Rebuild `public/wire.js` and `public/channel-crypto.js` through their `build:*` commands when their source changes; do not hand-edit generated bundles.
- Keep changes focused and preserve local style. Add useful regression coverage for behavior changes; documentation-only edits do not need artificial runtime tests.
- Verify exact APIs and dependency behavior instead of assuming generated code is correct. Report checks actually run and any limits.

## Boundaries

- The supported deployment is one trusted Windows user behind private Tailscale HTTPS. Linux CI is not a deployment-support claim.
- Native editor ownership, permissions, and work must survive observation. Reading a chat must not resume an unloaded thread or acquire its writer lock.
- Never replay an uncertain agent action. Preserve durable request identities, queue revisions, source-group boundaries, and acknowledged Stop intent.
- Keep experimental native queue features disabled unless the task specifically changes their opt-in behavior. Unsupported or ambiguous native state should disable the affected control.
- Treat `runtime/`, credentials, schedules, uploads, transcripts, device identifiers, and personal screenshots as private local data. Use synthetic fixtures; do not put production evidence in the repo.
- Setup/install scripts, editor reloads, real backend operations, and `npm run smoke` affect a live installation or account. They are separate from routine source verification; do not run them incidentally.

## Documentation and claims

Keep configuration, architecture, examples, and compatibility notes aligned with implementation. Mark historical live reports as historical; do not turn fixture coverage into a live compatibility, security-audit, performance, or long-duration guarantee. Releases and remote settings need observed evidence. Use the existing current-main maintenance policy instead of inventing support commitments or release history.

The sole public screenshot is synthetic and documented in `docs/PREVIEW.md`. Replacements require full visual/privacy review and an explicit digest update in the release checker; never allow arbitrary image files through the source gate.

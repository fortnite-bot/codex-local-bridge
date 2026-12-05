# Working on Codex Phone Control

Read `README.md` for scope, `docs/ARCHITECTURE.md` for the component map, and `docs/COMPATIBILITY.md` for native contracts. Update the relevant user or contributor guide when behavior changes.

## Development

- Work from a source Git checkout; the managed installation is not a development checkout and omits the Git history, tests, and full development dependencies.
- Use Node.js 22.13 or later and install with `npm ci`.
- Run `npm run check` for source/privacy checks, JavaScript syntax, local documentation targets, and automated tests.
- Queue and request lifecycle components use checked JSDoc; `npm run check:types` is included in `check`. Keep their ports explicit. The service's compatibility accessors delegate existing callers; do not add new state owners there.
- Run `npm run check:format`; format only the listed critical boundaries when changing them. Add exact upstream targets/evidence through `docs/compatibility-targets.json`, not broad version promises.
- Release archives must come from clean committed source and pass `npm run check:distribution`. Never publish machine-configured VSIX files or a runtime snapshot.
- Run relevant browser fixtures from `CONTRIBUTING.md` for UI/transport changes.
- Run `npm run check:package` with Python 3 for companion/package changes; it builds isolated VSIX artifacts without installing them. `npm run check` stays Node-only.
- Rebuild `public/wire.js` and `public/channel-crypto.js` through their `build:*` commands when their source changes; do not hand-edit generated bundles.
- Keep changes focused and preserve local style. Add useful regression coverage for behavior changes; documentation-only edits do not need artificial runtime tests.
- Verify exact APIs and dependency behavior instead of assuming generated code is correct. Report checks actually run and any limits.

## Boundaries

When the user explicitly requests Bridge supervisor mode, use the [Bridge supervisor skill](docs/agent-skills/bridge-supervisor/SKILL.md). It coordinates real chats and is distinct from native Codex agents; ordinary requests for agents must not activate it. The prepared-input CLI keeps delegated prompts encrypted and preserves original request identities.

- The supported deployment is one trusted Windows user behind private Tailscale HTTPS. Linux CI is not a deployment-support claim.
- Native editor ownership, permissions, and work must survive observation. Reading a chat must not resume an unloaded thread or acquire its writer lock.
- Child-output projections must admit a public item identity before streaming its deltas. Preserve rejected-identity tombstones and never infer visibility from an unlabelled delta or completion. Draft writers must have an acknowledged live revision; persisted SQLite state alone does not authorize replacing a buffered native composer edit.
- Never replay an uncertain agent action. Preserve durable request identities, queue revisions, source-group boundaries, and acknowledged Stop intent.
- Keep experimental native queue features disabled unless the task specifically changes their opt-in behavior. Unsupported or ambiguous native state should disable the affected control.
- Treat `runtime/`, credentials, schedules, uploads, transcripts, device identifiers, and personal screenshots as private local data. Use synthetic fixtures; do not put production evidence in the repo.
- Persist new Bridge-owned prompt content only through protected storage. Keep keys/decryption server-side; never trust browser encryption flags, paths, key IDs or capability claims. Diagnostic exports containing real user data must be encrypted locally, not saved as plaintext run reports. Do not alter native Codex/VS Code storage formats.
- Setup/install scripts, editor reloads, real backend operations, and `npm run smoke` affect a live installation or account. They are separate from routine source verification; do not run them incidentally.

## Documentation and claims

Keep configuration, architecture, examples, and compatibility notes aligned with implementation. Public documentation should explain current use, behavior and limits. Keep agent run reports, completion checklists and one-off test results in PRs or CI, not permanent guides. Do not turn fixture coverage into a physical-device, security-audit or future-compatibility guarantee.

The public screenshot uses synthetic data; regeneration instructions are in `CONTRIBUTING.md`. Replacements require full visual/privacy review and an explicit digest update in the release checker; never allow arbitrary image files through the source gate.

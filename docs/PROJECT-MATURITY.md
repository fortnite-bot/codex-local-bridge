# Project maturity checklist

This is the maintained audit of the full professional-repository checklist requested on 2026-12-04. It preserves every criterion, the project-type checks, the suggested file inventory, the warning signs, and the implementation order. It contains **160 criteria, 16 artifact mappings, 14 warning-sign checks, and 9 priority steps** with stable IDs. It is an evidence register, not a certification or a numerical maturity score.

## Scope and evidence rules

- Baseline inspected: [`9684819`](https://github.com/fortnite-bot/codex-local-bridge/commit/9684819e4d89611a2480c9400338e3e12913d359). Proposed improvements are tracked on `improve/project-maturity` in [PR #36](https://github.com/fortnite-bot/codex-local-bridge/pull/36).
- Product: an experimental Windows application that provides a private phone browser interface to a local Codex installation, with VS Code remaining the primary editor. It is not a public hosting service, reusable library, research model, or official OpenAI product.
- A source inspection establishes what the source implements or documents. It does not establish that a Windows installation, a personal account, an upstream extension version, or a phone was tested in this audit.
- Existing descriptions of earlier live checks retain their original scope; they are not new test results from this audit.
- Do not create fictitious users, release history, reviews, guarantees, or screenshots to satisfy a row. Do not weaken existing permission, delivery, privacy, or release controls for presentation.
- Update the relevant IDs whenever behavior, support expectations, documentation, or repository controls change. Keep open items explicit; combine documents when that makes maintenance easier.

| Status | Meaning |
| --- | --- |
| **Verified** | The cited inspected source, repository metadata, or recorded validation supports this criterion within the stated scope. |
| **Addressed** | This change adds or repairs the cited implementation or documentation; validation scope is recorded separately. |
| **Partial** | Some evidence exists, but the stated limitation or follow-up remains. |
| **Open** | The evidence or improvement is absent or not yet verified. |
| **Excluded** | Removed from the executable audit at the user request because it requires human evaluation or an unsupported promise; no passing result is claimed. |
| **Not applicable** | The criterion does not fit the current product or distribution model; the reason is recorded. |

## Verification record

The register distinguishes baseline results from verification of the proposed changes. Add results only after they are actually obtained. Commands that invoke real Codex work, installers, access changes, or a user's running editor are not part of an account-free source audit.

| Evidence | Result and boundary |
| --- | --- |
| Source checkout | Baseline commit above inspected, including the implementation, tests, current documentation, workflow, and package metadata. |
| Baseline dependency install and unit suite | `npm ci` and `npm test` succeeded on Linux with Node v24.22.3: 229 tests passed, zero failed or skipped. This is the unchanged baseline, not the final changed-tree result. |
| Added regression coverage | Thirteen Node tests were added: seven configuration tests, four repository-gate tests, and two setup CLI tests. The original 229 tests remain. Companion package inspection is a separate command. |
| Local combined gate | `npm run check` passed on Linux Node v24.22.3: **242 tests passed, zero failed or skipped**, 158 source/privacy files and 106 JavaScript syntax files. The latest local documentation pass checked 396 target paths in 14 Markdown files. |
| Local browser checks | Launch attempted, but no browser assertions executed: WebKit lacks required system libraries and the installed Chromium launcher has no browser binary. The remote WebKit results below do not turn this environment limitation into a local pass. |
| Browser bundle regeneration | Both `npm run build:wire` and `npm run build:crypto` rebuilt byte-identically to committed bundles. |
| Companion artifact inspection | `npm run check:package` passed for owner 1.0.0 and controls 1.3.1, with 11 expected members each. The actual packager ran in temporary synthetic snapshots; ZIP integrity, manifest identity/engine, entrypoint, required local modules, exact source bytes and explicit installation path were checked. No extension was installed or executed. |
| Dependency audit | `npm audit --json` reported zero advisories at the time of this audit. CI additionally applies its moderate-severity gate. This does not certify the application or future dependency state. |
| Source/privacy and history checks | The local source/privacy gate passed for 158 files and `git diff --check` passed. The [source/full-history Gitleaks job](https://github.com/fortnite-bot/codex-local-bridge/actions/runs/47324940547/job/145013568175) passed for corrected implementation `344a5c3`; this is distinct from the narrower local source-pattern check. |
| Initial implementation CI | [Run 47323907638](https://github.com/fortnite-bot/codex-local-bridge/actions/runs/47323907638) for `49e5566` failed only at the Windows companion package check: all four Node 22/24 Windows/Linux jobs passed the 242-test combined gate, and both Linux jobs completed. All four WebKit fixtures, Gitleaks and [CodeQL](https://github.com/fortnite-bot/codex-local-bridge/actions/runs/47323904040) passed. The literal temporary-path comparison failure was reproduced locally with an aliased temporary directory; the checker now verifies file identity, and ordinary/aliased local package checks pass. |
| Corrected implementation GitHub CI | [CI run 47324940547](https://github.com/fortnite-bot/codex-local-bridge/actions/runs/47324940547) completed successfully for PR head [`344a5c3`](https://github.com/fortnite-bot/codex-local-bridge/commit/344a5c33997a70d02766ccf9c18cfcbb23a1ffd8). All four Windows/Linux Node 22/24 jobs passed the combined gate, both companion artifact checks, dependency audit and bundle parity. The WebKit job passed all four synthetic draft, approval, history and queue fixtures; the source/full-history secret scan and [CodeQL](https://github.com/fortnite-bot/codex-local-bridge/actions/runs/47324932066) also passed. |
| Subsequent revisions | The immutable run links above verify the recorded implementation. This evidence record is updated afterward; consult [PR #36 checks](https://github.com/fortnite-bot/codex-local-bridge/pull/36/checks) for the latest head. Later executable changes require their own passing checks. |
| Windows installation and real Codex | Later Windows follow-up below exercises isolated source setup, not the managed installer or a live Codex/phone account workflow. Preserve upstream limits. |
| Baseline CI | [Main CI](https://github.com/fortnite-bot/codex-local-bridge/actions/runs/47311950998) and [CodeQL](https://github.com/fortnite-bot/codex-local-bridge/actions/runs/47311950826) completed successfully for `9684819`. These do not validate later changes. |
| Earlier branch configuration observation | Initial Linux connector observation established only required non-admin checks. The Windows REST follow-up below supersedes this incomplete observation with exact settings and readback. |
| Other remote observations | No releases and no open issues at baseline; About description is accurate, while homepage and topics were empty. Private-reporting availability and security-alert settings were not inferred from documentation. |

## Execution closeout — 2026-12-04

The user requested completing the executable tasks, excluding requirements that genuinely need human decisions/evaluation, then deleting the temporary checkbox file. The remaining items were reviewed individually; their current evidence/disposition is recorded below. This closes a bounded repository audit, not every possible product test.

Completed work includes shared editor formatting defaults, source/dependency/duplicate review, versioned security mapping, three repeatability runs, and a real journal/scheduler consistent-snapshot restoration regression. A discovered receipt-corruption bug was fixed: malformed or invalid receipt records now stop recovery instead of silently losing prior delivery identities. The installed journal accepted the new reader read-only. No running service/editor was restarted or upgraded.

Excluded from this execution: human accessibility and independent review, a maintainer's release/version decision, physical-phone interaction, disrupting the user's live native installation for a fresh-machine experiment, universal native-account restore, and future/long-duration guarantees. Prior observed physical-phone results remain historical evidence, not a new clean-install claim. Ongoing boundaries stay in operator/compatibility/security docs; they are not hidden by checklist deletion.

Current closeout code must pass exact-head required CI before merge. The temporary checklist is removed only after its actionable dispositions are recorded. The permanent release checklist still applies to future changes.

## Reader-facing documentation follow-up

The README now focuses on the phone workflow, one-time setup, everyday controls and essential privacy information. Prerequisites, commands and installation effects are in [Getting started](GETTING-STARTED.md). Architecture, native contracts and test evidence remain in the existing technical guides. This updates P01.01–P01.05, P01.09 and P09.01–P09.02 without claiming an easier installer than the project currently provides.

## Windows follow-up — 2026-12-04

The continuation fetched the actual PR36 head `5d1e03c` rather than treating the earlier prose as executable evidence. A new public branch clone on Windows ran `npm ci` and `npm run check`: 242 discovered, 241 passed, one file-symlink privilege skip, zero failures. Isolated Windows setup then applied its ACL, generated private credentials/configuration, compiled the launcher, and retained byte-identical config/tokens on a second setup run. No backend, editor or managed-install startup task was started or changed by this drill. This does not close real-account phone pairing or whole-installation restoration.

The continuation's changed local tree passed the combined gate: 243 discovered, 242 passed, one file-symlink privilege skip, zero failures. Both actual companion artifacts passed isolated package inspection. All four WebKit fixtures passed locally. The queue check additionally covers keyboard traversal, menu Escape, edit-dialog focus and restoration to a keyboard invoker. An initial pointer-invoker focus assertion was corrected to exercise keyboard invocation; it is not reported as an application fix. Manual screen-reader, contrast and zoom evaluation remain outstanding.

Remote REST observations confirm private reporting, Dependabot security updates, secret scanning and push protection enabled. About topics/homepage are now populated. Main protection was changed from non-admin checks plus an unmet one-review requirement to strict required six CI checks **including administrators**, retaining PRs while requiring zero independent approvals for this solo project. No independent reviewer is asserted. Settings were queried again after updating; these are observed settings, not merely workflow files.

The full register below remains authoritative. The temporary checkbox execution file was retired at the user request after the bounded closeout below. Later remote exact-head checks must be recorded before merging this continuation. The new configuration validator also accepted the existing managed configuration read-only, with no private values printed or changed. Source/full-history Gitleaks and dependency audit passed locally; browser bundles rebuilt identically. No live user's runtime files, screenshots, credentials or fixture transcripts were published.

## 1. Repository page and README

| ID | Criterion | Status | Evidence and remaining action |
| --- | --- | --- | --- |
| P01.01 | Describe the actual problem and intended user specifically. | Verified | [README](../README.md) identifies private phone access to local Codex with VS Code as the primary editor. |
| P01.02 | Explain why the project exists near the opening. | Verified | [README](../README.md) explains the PC/browser relationship and supported interaction. |
| P01.03 | State an honest overall development and maintenance status. | Addressed | [README](../README.md) now prominently states experimental, Windows-only status and maintained-main scope, linked to bounded [compatibility notes](COMPATIBILITY.md). |
| P01.04 | Identify supported platforms, formats, integrations, and limits. | Verified | [README](../README.md) specifies Windows, Node, Python, VS Code, Tailscale, native formats, and unsupported cases. Revalidate upstream compatibility when upgrading. |
| P01.05 | Put a working example and its expected result near the top. | Addressed | [README quickstart](../README.md#quickstart) begins with a fresh clone and account-free `npm run check`, then describes the expected Windows browser/backend result and real-action boundary. |
| P01.06 | Show current, readable, privacy-safe screenshots or recordings when useful. | Addressed | [Synthetic WebKit preview](PREVIEW.md) renders the actual current UI without account data. The committed screenshot was visually reviewed and is protected by an exact-digest release allowlist; other images remain blocked. It is not proof of native delivery. |
| P01.07 | Provide an accessible demonstration or reproducible example. | Addressed | [README](../README.md) links the account-free development route; existing [synthetic browser fixtures](../scripts/draft-browser-check.mjs) provide reproducible UI examples. Current browser execution remains separately recorded. |
| P01.08 | Keep About metadata, topics, and project/documentation URLs accurate. | Verified | GitHub REST observations on 2026-12-04 confirm the accurate description, README homepage and six relevant topics. Package repository/homepage/issue URLs agree. These settings are observed separately from source checks. |
| P01.09 | Make setup, usage, docs, releases, contributions, and support easy to navigate. | Addressed | [README documentation table](../README.md#development-and-documentation) links configuration, architecture, operations, compatibility, contributions, security, release guidance and this audit. |
| P01.10 | Use only a few meaningful badges linked to current evidence. | Addressed | [README](../README.md) now has one CI badge linked to the actual workflow. Use the exact run evidence above for an audited revision; a moving badge is not final-change validation. |
| P01.11 | Support performance, security, and compatibility claims with bounded evidence. | Verified | [Security model](SECURITY-MODEL.md) and [README](../README.md) distinguish observed paths, fixture checks, unaudited crypto, and future upstream uncertainty. |
| P01.12 | Keep repository, package, application, and release identity consistent. | Addressed | [Server](../src/server.mjs) derives the application status version from [package.json](../package.json). Package description/repository metadata now match the project; companion packages retain their distinct versions. |

## 2. A fresh checkout works

| ID | Criterion | Status | Evidence and remaining action |
| --- | --- | --- | --- |
| P02.01 | Verify the quickstart in a clean environment. | Verified | Fresh public PR checkout, isolated Windows setup/ACL/launcher and idempotent rerun passed, as recorded above; four actual rendered WebKit fixtures passed. This closes the account-free quickstart scope. Physical-phone pairing and disruption of a live managed installation are excluded from this execution, not claimed tested. |
| P02.02 | Declare runtime and toolchain requirements. | Addressed | [README](../README.md), [CONTRIBUTING](../CONTRIBUTING.md), [AGENTS](../AGENTS.md), and [package metadata](../package.json) now agree on Node 22.13 or later; Windows/.NET/Python and browser prerequisites are explicit. |
| P02.03 | Document every external prerequisite, account, and service. | Verified | [README](../README.md) names Windows, official Codex sign-in, VS Code, Python, and Tailscale. Real Codex work can consume account usage. |
| P02.04 | Provide clear install, run, test, and build commands. | Verified | [Package scripts](../package.json) and [README](../README.md) cover these operations; maintain one documented local verification sequence. |
| P02.05 | Use ecosystem-appropriate dependency manifests, locking, and constraints. | Verified | [package.json](../package.json), [package-lock.json](../package-lock.json), and [CI](../.github/workflows/ci.yml) use pinned app dependencies and `npm ci`. This is a private application package, not a library dependency policy. |
| P02.06 | Supply complete, safe configuration guidance. | Addressed | [Configuration reference](CONFIGURATION.md) records generated fields, defaults, feature gates, reload behavior and separate token files; [config validation](../src/config.mjs) rejects malformed settings without printing private values. |
| P02.07 | Provide sample data that does not require production access. | Verified | [Test fixtures](../test/bridge.test.mjs) and [browser checks](../scripts/approval-browser-check.mjs) use synthetic threads, inputs, and temporary storage. |
| P02.08 | Avoid undocumented machine-specific assumptions. | Addressed | [README requirements](../README.md#requirements) identify PowerShell, .NET compiler, Python and Windows/native dependencies. [Configuration](CONFIGURATION.md) explains instance paths and IPv4 launcher limits; browser requirements belong in contribution guidance. |
| P02.09 | Explain common setup failures and remedies. | Addressed | [Operations troubleshooting](OPERATIONS.md#troubleshooting) maps missing executables, invalid config, port conflicts, backend reconnects, private routes, origins, native capabilities and uncertain sends to safe next steps. |
| P02.10 | Explain setup side effects and make examples predictable. | Verified | [README](../README.md) describes background installation, keep-awake behavior, extension override, private Serve route, and the live smoke test's usage. Preserve these warnings during reorganization. |

## 3. Intentional repository structure

| ID | Criterion | Status | Evidence and remaining action |
| --- | --- | --- | --- |
| P03.01 | Use a recognizable source/test/docs/configuration layout. | Verified | [src](../src), [public](../public), [test](../test), [scripts](../scripts), [editor-owner](../editor-owner), and [docs](.) have distinct roles. |
| P03.02 | Keep the root understandable. | Verified | Root files are launch/install entry points and project metadata; [release allowlist](../scripts/check-release.mjs) makes this explicit. |
| P03.03 | Keep runtime, credentials, caches, and local files out of version control. | Verified | [.gitignore](../.gitignore) and [release privacy check](../scripts/check-release.mjs) cover these classes; a current history scan still belongs in the verification record. |
| P03.04 | Remove abandoned duplicate working copies. | Verified | Inspected tracked inventory contains no `final_v3`-style backups or alternate abandoned source trees. |
| P03.05 | Identify experiments and separate them from supported behavior. | Verified | Native adapter gates are documented in [README](../README.md) and [security model](SECURITY-MODEL.md); experimental features are disabled by default where stated. |
| P03.06 | Explain committed generated files and regeneration. | Verified | [Package build scripts](../package.json) generate browser wire/crypto bundles; [CI](../.github/workflows/ci.yml) compares rebuilt outputs to committed files. [Architecture](ARCHITECTURE.md) maps their purpose. |
| P03.07 | Manage large files and clone size deliberately. | Verified | The tracked source inventory excludes account datasets, binaries, videos, runtime databases, and generated VSIX packages via [release policy](RELEASE.md). |
| P03.08 | Give maintained scripts discoverable purposes and inputs. | Addressed | The [README documentation map](../README.md#development-and-documentation), [architecture source map](ARCHITECTURE.md), and named [package commands](../package.json) make maintained entry points discoverable. |
| P03.09 | Curate internal working material. | Verified | Source inventory contains maintained docs and synthetic tests, not raw chats or personal verification artifacts; [CONTRIBUTING](../CONTRIBUTING.md) states that boundary. |
| P03.10 | Apply shared naming and formatting conventions. | Addressed | [EditorConfig](../.editorconfig) supplies UTF-8, final newline and two-space defaults, four-space Python, and CRLF Windows scripts consistent with [.gitattributes](../.gitattributes). Existing local style is preserved; no unrelated mass reformat is needed. |

## 4. Understandable, proportionate code

| ID | Criterion | Status | Evidence and remaining action |
| --- | --- | --- | --- |
| P04.01 | Organize modules by actual responsibilities. | Verified | [Journal](../src/journal.mjs), [scheduler](../src/scheduler.mjs), [RPC](../src/rpc.mjs), [uploads](../src/uploads.mjs), and owner/queue modules have distinct responsibilities. |
| P04.02 | Keep important control flow readable. | Verified | Reviewed send/admission/fallback, queue mutation serialization, journal and scheduler recovery against [Architecture](ARCHITECTURE.md). Responsibilities are named and consequential branches retain explicit preconditions. No concrete behavior-preserving extraction was needed; module size alone is not a defect. |
| P04.03 | Use consistent validation, configuration, logging, and error patterns. | Addressed | [Config validation](../src/config.mjs), [configuration reference](CONFIGURATION.md), shared [HttpError](../src/journal.mjs), and [input validation](../src/input-security.mjs) define the principal contracts. New config tests cover value-safe errors. |
| P04.04 | Require abstractions to solve a real problem. | Verified | Owner routing, durable receipts, and native queue adapters correspond to different concrete processes and ownership boundaries. [Ownership tests](../test/owner-hub.test.mjs) exercise that distinction. |
| P04.05 | Limit duplicated business rules. | Verified | Bounded Acorn token audit covered 55 handwritten runtime/browser/companion files and 1216 functions, finding no exact function duplicate of at least 120 tokens. Queue source adapters intentionally differ; shared permission/transport/validation rules were reviewed. This is not semantic-equivalence or whole-program proof. |
| P04.06 | Make important data types, schemas, and validation rules explicit. | Addressed | [bridge.proto](../src/bridge.proto), [wire codec](../src/wire.mjs), [input validation](../src/input-security.mjs), [config validation tests](../test/config.test.mjs), and [configuration/architecture references](ARCHITECTURE.md) make the important boundaries explicit. |
| P04.07 | Use names that express domain purpose. | Verified | Inspected module and test names identify queue admission, native ownership, pending questions, delivery receipts, and history projection. |
| P04.08 | Explain non-obvious intent and constraints in comments. | Verified | [Journal](../src/journal.mjs) explains uncertain delivery; [history projection](../src/projected-message-ids.mjs) and [server](../src/server.mjs) document identity/revision constraints. |
| P04.09 | Remove dead code, unused dependencies, and unfinished scaffolding. | Verified | All seven declared runtime/development dependencies have actual imports or build/browser commands. Runtime source has no TODO/FIXME/unimplemented scaffolding markers; no abandoned alternate tree was found. Bounded source review found no justified removal; dynamic native entrypoints were preserved. |
| P04.10 | Give configuration a coherent home. | Verified | [config.mjs](../src/config.mjs) centralizes root/runtime loading; sensitive instance configuration is generated into ignored runtime storage. |
| P04.11 | Keep suppressions and workarounds local and explained. | Verified | Known upstream fallbacks are capability-gated and covered by [item history](../test/item-history.test.mjs) and [native queue](../test/native-queue-service.test.mjs) tests; no blanket test-failure suppression is present in baseline CI. |
| P04.12 | Justify dependency and integration costs. | Verified | The small declared set covers time-zone rules, parsing, QR generation, WebSockets, protobuf, bundling, and browser testing in [package.json](../package.json). Reassess new dependencies individually. |

## 5. Failure and edge-case behavior

| ID | Criterion | Status | Evidence and remaining action |
| --- | --- | --- | --- |
| P05.01 | Validate invalid inputs and domain constraints. | Addressed | Existing input, image and schedule checks are supplemented by [configuration regressions](../test/config.test.mjs) for JSON shape, flags, paths, listen settings, host allowlists and exact HTTPS origins before service startup. |
| P05.02 | Preserve errors rather than returning misleading success. | Verified | [Journal](../src/journal.mjs) preserves uncertainty; [question tests](../test/questions.test.mjs) reject unconfirmed replies; [recovery tests](../test/queue-recovery.test.mjs) keep unreadable queues paused. |
| P05.03 | Distinguish missing data, empty results, and retrieval failure. | Verified | [Usage tests](../test/usage.test.mjs), [history tests](../test/item-history.test.mjs), and backend readiness errors establish these distinctions for inspected paths. |
| P05.04 | Keep partial and truncated results visible where consequential. | Verified | [Pending callback bounds](../test/pending-native-requests.test.mjs) do not claim complete recovery on overflow; [history projections](../test/projected-tools.test.mjs) require exact matching before restoration. |
| P05.05 | Apply appropriate external-call timeouts. | Verified | [RPC](../src/rpc.mjs), [live channel](../src/live-socket.mjs), and [supervisor](../src/supervisor.mjs) have request, handshake, and health deadlines. |
| P05.06 | Define retry limits and duplicate-delivery behavior. | Verified | [Receipt tests](../test/bridge.test.mjs), [scheduler tests](../test/scheduler.test.mjs), and [native admission tests](../test/native-admission.test.mjs) distinguish known refusal from uncertain delivery. |
| P05.07 | Clean up resources. | Verified | [Queue recovery tests](../test/queue-recovery.test.mjs), [native channel tests](../test/editor-host-channel.test.mjs), and [browser fixture cleanup](../scripts/draft-browser-check.mjs) cover listener/timer/channel/storage cleanup. |
| P05.08 | Make cancellation and interruption predictable. | Verified | [Stop/recovery tests](../test/queue-recovery.test.mjs) and [scheduler cancellation tests](../test/scheduler.test.mjs) preserve explicit pause and in-flight boundaries. |
| P05.09 | Preserve correctness under concurrent operations. | Verified | [Native queue locks](../test/native-queue-service.test.mjs), [admission timeout tests](../test/native-admission.test.mjs), and [receipt deduplication](../test/bridge.test.mjs) inspect races and serialization. |
| P05.10 | Provide useful diagnostics without exposing secrets. | Addressed | [Operations](OPERATIONS.md#troubleshooting) explains local diagnosis and safe sharing; [configuration errors](../src/config.mjs) omit private values. Runtime logs remain sensitive as documented; source checks emit filenames only. |

## 6. Architecture reflects the implementation

| ID | Criterion | Status | Evidence and remaining action |
| --- | --- | --- | --- |
| P06.01 | Map real components to source locations. | Addressed | [Architecture](ARCHITECTURE.md) now maps actual processes/modules to source files and representative regression tests. |
| P06.02 | Trace input, transformation, storage, and output. | Addressed | [A phone action](ARCHITECTURE.md#a-phone-action) traces authentication, input validation, durable receipt, owner routing and event reconciliation; the state section identifies storage. |
| P06.03 | Identify external services and dependencies. | Verified | [README](../README.md) identifies Codex, VS Code, Tailscale and the browser; runtime storage and local channels are described in [security model](SECURITY-MODEL.md). |
| P06.04 | Explain trust boundaries and privileged operations. | Verified | [Security model](SECURITY-MODEL.md) distinguishes phone/browser, private proxy, web service, local relay, native host and filesystem trust. |
| P06.05 | Describe important interfaces, errors, and state ownership. | Addressed | [Architecture](ARCHITECTURE.md) explains owner routing, durable identities, errors and internal/non-stable API boundaries; [configuration](CONFIGURATION.md) records operator-facing fields. |
| P06.06 | Record consequential decisions and tradeoffs. | Addressed | [Design decisions](ARCHITECTURE.md#design-decisions-to-preserve) consolidate ownership, no-replay, privacy, capability gates and asset consistency with consequences. They are current rationale, not invented retrospective ADR dates. |
| P06.07 | Update architectural explanations with code changes. | Addressed | [CONTRIBUTING](../CONTRIBUTING.md), [AGENTS](../AGENTS.md), and the [PR template](../.github/pull_request_template.md) require affected documentation/evidence to follow behavior changes; local targets are checked automatically. |
| P06.08 | Keep complexity proportionate to the product. | Verified | One local service plus required native/VS Code adapters; no unnecessary cloud service, microservice deployment, or orchestration platform was added. |

## 7. Credible tests

| ID | Criterion | Status | Evidence and remaining action |
| --- | --- | --- | --- |
| P07.01 | Verify central advertised behavior. | Verified | [Bridge tests](../test/bridge.test.mjs), [queue tests](../test/queue.test.mjs), [questions](../test/questions.test.mjs), and synthetic browser checks cover core promises. Current execution is recorded separately. |
| P07.02 | Use independent expected results. | Verified | Tests assert original IDs, exact bytes, specific permission grants and explicit call order rather than regenerating all expectations from the implementation. See [native admission](../test/native-admission.test.mjs). |
| P07.03 | Assert consequential outcomes. | Verified | [Receipt tests](../test/bridge.test.mjs) count deliveries across restart; [native image tests](../test/native-images.test.mjs) verify exact bytes and path rejection. |
| P07.04 | Include failure cases. | Verified | [Input security](../test/input-security.test.mjs), [questions](../test/questions.test.mjs), and [editor channel](../test/editor-host-channel.test.mjs) include invalid input, lost connections, stale requests and malformed receipts. |
| P07.05 | Exercise relevant boundaries. | Verified | [Schedules](../test/scheduler.test.mjs) cover ambiguous Amsterdam times; [saved questions](../test/saved-questions.test.mjs) cover partial UTF-8/large records; upload and wire tests cover size/format limits. |
| P07.06 | Test real integration boundaries where mocks would hide defects. | Verified | [Relay process tests](../test/owner-replay-process.test.mjs), [WebSocket boundary tests](../test/input-security.test.mjs), and browser fixtures exercise real processes, storage, channels or UI assets. |
| P07.07 | Keep mocks realistic and bounded. | Verified | Existing native-format, capability downgrade, disconnect, unknown receipt and exact-photo fixtures preserve the relevant contracts. Historical installed-native results remain separately labeled. No mock can prove a future private upstream API; that is a support boundary rather than a missing fixture assertion. |
| P07.08 | Connect regression tests to significant failures. | Verified | Recent fixes and [queue recovery](../test/queue-recovery.test.mjs), [admission](../test/native-admission.test.mjs), and [identity tests](../test/message-identities.test.mjs) encode the observed invariants. Baseline-failure demonstrations are not claimed for every historical test. |
| P07.09 | Make tests repeatable. | Verified | Three consecutive local full-suite runs each discovered 245 tests: 244 passed, zero failed, one documented Windows symlink-privilege skip. Tests use isolated fixtures and controlled clocks for scheduling. This is bounded repeatability evidence, not a long-term flake-rate guarantee. |
| P07.10 | Track skipped or flaky tests with reasons and resolution. | Verified | The final local suite completed with zero skipped tests; [contribution guidance](../CONTRIBUTING.md) requires investigating failures and stating omitted checks. No known flake is hidden through broad retry/skip policy in the inspected workflow. |
| P07.11 | Check the artifact users actually install or run. | Addressed | [check-package.py](../scripts/check-package.py) invokes the real packager in isolated snapshots and verifies both VSIX member sets, metadata, entrypoints, local imports and exact bytes. Browser bundles are rebuilt identically. Real Windows extension installation/execution remains separate. |
| P07.12 | Apply additional verification in proportion to risk; use coverage to locate gaps. | Verified | Added [consistent storage restoration and damaged receipt regressions](../test/storage-restore.test.mjs), complementing existing encryption, input-boundary, concurrent queue and delivery-uncertainty coverage. Additional fuzzing/coverage tooling without a concrete missing invariant is not required for this source utility. |

## 8. CI and enforced checks

| ID | Criterion | Status | Evidence and remaining action |
| --- | --- | --- | --- |
| P08.01 | Run checks on relevant proposed changes. | Verified | [CI](../.github/workflows/ci.yml) runs for pull requests and main pushes without path exclusions. |
| P08.02 | Start CI from a clean checkout and controlled dependencies. | Verified | [CI](../.github/workflows/ci.yml) uses checkout without retained credentials, setup-node, and `npm ci`. |
| P08.03 | Exercise the actual project and appropriate static/build checks. | Addressed | [CI](../.github/workflows/ci.yml) runs `npm run check` (source/privacy, JavaScript syntax, local Markdown paths, tests), the separate Python companion artifact check, and existing audit/browser/bundle checks. |
| P08.04 | Test supported operating systems and runtimes. | Verified | [CI matrix](../.github/workflows/ci.yml) covers Windows/Linux with Node 22/24; product installation remains Windows-only. No claim is made that every supported minor is exercised. |
| P08.05 | Preserve failing exit statuses. | Verified | Essential baseline checks have no `continue-on-error`; bundle drift uses `git diff --exit-code` and the secret scan uses `set -euo pipefail`. |
| P08.06 | Detect missing intended test discovery. | Verified | The explicit [test command](../package.json) discovered 242 tests in the final local run, all reported with zero failed/skipped. [CI](../.github/workflows/ci.yml) executes that command through the shared gate; empty output would not be evidence. |
| P08.07 | Verify the code revision being proposed for merge. | Verified | The recorded CI and CodeQL runs passed for corrected PR head `344a5c3`, including all four matrix jobs, browser fixtures and source/history scanning. The exact commit and immutable run links are above; require passing [current PR checks](https://github.com/fortnite-bot/codex-local-bridge/pull/36/checks) after any subsequent change. |
| P08.08 | Keep local and CI commands aligned. | Addressed | [Package scripts](../package.json), [CI](../.github/workflows/ci.yml), and [CONTRIBUTING](../CONTRIBUTING.md) share `npm run check` plus the Python `check:package`; browser, dependency and reproducible-bundle gates are separately identified. |
| P08.09 | Produce actionable failure evidence. | Verified | Node/browser assertions fail with named scenarios; GitHub records per-job steps. Keep logs free of sensitive fixtures; upload artifacts only if reviewed and needed. |
| P08.10 | Act on broken checks. | Verified | The initial Windows package check failed on literal temporary-path comparison. An aliased-directory reproduction failed before the file-identity fix and passed afterward; both corrected Windows CI jobs passed. The failed run and successful follow-up remain recorded above. Local browser-launch limitations remain explicit. |
| P08.11 | Enforce appropriate merge checks and accurately represent review. | Verified | GitHub REST now confirms strict required checks for Windows/Linux Node22/24, browser and secrets, with administrator enforcement enabled. Pull requests remain required; required independent approvals are zero for the actual solo-maintainer workflow. No independent review is invented. |

## 9. Useful, maintained documentation

| ID | Criterion | Status | Evidence and remaining action |
| --- | --- | --- | --- |
| P09.01 | Use README for orientation and link deeper material. | Addressed | [README](../README.md) is now the front door; detailed prior native queue/history evidence moved to [Compatibility](COMPATIBILITY.md) with its historical verification boundaries preserved. |
| P09.02 | Explain complete user tasks. | Verified | [README](../README.md) covers setup, phone connection, sending, queueing, steering, stopping, and removal. |
| P09.03 | Provide precise configuration defaults, types, limits, and interactions. | Addressed | [Configuration](CONFIGURATION.md) documents types, defaults, options, interactions and reload behavior against [setup](../scripts/setup.mjs), [validation](../src/config.mjs) and consumers. |
| P09.04 | Document maintained public interfaces and compatibility boundaries. | Addressed | [Architecture](ARCHITECTURE.md) describes the operation path and error/ownership contracts and explicitly says the internal HTTP/WebSocket interfaces are not a stable third-party SDK. |
| P09.05 | Keep examples aligned with real commands, paths, and APIs. | Addressed | [README](../README.md) uses existing entry scripts and shared package commands. [Local documentation-path check](../scripts/check-docs.mjs) catches missing file targets; external URLs and anchors require separate review. |
| P09.06 | Give symptom-based troubleshooting. | Addressed | [Operations troubleshooting](OPERATIONS.md#troubleshooting) supplies symptom-based checks, diagnostic locations, safe recovery boundaries and relevant references. |
| P09.07 | Explain the practical effect of limitations. | Verified | [README](../README.md) and [security model](SECURITY-MODEL.md) explain read-only fallbacks, unknown delivery, off-by-default experiments, and lack of long-term upstream guarantees. |
| P09.08 | Identify which version documentation describes. | Addressed | [README](../README.md), [Compatibility evidence boundary](COMPATIBILITY.md#evidence-boundary), and [RELEASE](RELEASE.md) identify maintained-main docs, historical live reports and the absence of an implied released support line. |
| P09.09 | Maintain one authoritative explanation per topic. | Addressed | [Compatibility](COMPATIBILITY.md) holds detailed functional/native evidence; [README](../README.md) links concise limits and the security model retains threat-specific guarantees. |
| P09.10 | Update docs with behavior changes. | Addressed | Existing behavior-linked history is reinforced by explicit requirements in [CONTRIBUTING](../CONTRIBUTING.md), [AGENTS](../AGENTS.md), and the [PR template](../.github/pull_request_template.md). |
| P09.11 | Maintain links and executable examples. | Addressed | [check-docs.mjs](../scripts/check-docs.mjs) validates local Markdown target paths and has [regression tests](../test/repository-checks.test.mjs). It deliberately does not validate remote availability, heading anchors or arbitrary example semantics. |
| P09.12 | Cite consequential external claims. | Addressed | This audit links primary frameworks; [notices](THIRD-PARTY-NOTICES.md) cite upstream bundled sources. Compatibility claims retain scope and do not imply certification. |

## 10. Security and dependency management

| ID | Criterion | Status | Evidence and remaining action |
| --- | --- | --- | --- |
| P10.01 | Exclude credentials and sensitive material, including history and fixtures. | Verified | [Ignore rules](../.gitignore), strengthened [release checker](../scripts/check-release.mjs), and synthetic fixtures are present; the 158-file local source/privacy pass and corrected implementation's source/full-history Gitleaks job passed. Results apply to inspected revisions; scanners are not proof that no secret could exist. |
| P10.02 | Assign dependency update and vulnerability triage work. | Verified | [Dependabot](../.github/dependabot.yml) checks npm and Actions weekly; [CI](../.github/workflows/ci.yml) audits moderate-or-higher findings. A bot configuration does not guarantee future triage. |
| P10.03 | Give known findings explicit dispositions. | Verified | The dependency audit reported zero advisories at query time. [Security model](SECURITY-MODEL.md) records accepted limits; future findings still require explicit triage, not broad suppressions. |
| P10.04 | Constrain runtime permissions to the intended trust model. | Verified | [Setup](../scripts/setup.mjs) restricts runtime ACLs; [security model](SECURITY-MODEL.md) explains single-user privileges and private access. Preserve native sandbox/approval choices. |
| P10.05 | Review untrusted input boundaries. | Verified | [Input-security](../test/input-security.test.mjs), [native-image](../test/native-images.test.mjs), and [editor-channel](../test/editor-host-channel.test.mjs) tests exercise hostile shapes, paths, origins, authentication and ciphertext. |
| P10.06 | Address both identity and permitted actions. | Verified | [Server](../src/server.mjs) authenticates access; [permission tests](../test/questions.test.mjs) restrict grants to exact native requests. All paired browsers have broad single-user Bridge privileges, not tenant isolation. |
| P10.07 | Keep development shortcuts out of production defaults. | Addressed | [Config validation](../src/config.mjs) requires genuine JSON booleans for LAN and native opt-ins. [Regressions](../test/config.test.mjs) demonstrate that textual false cannot enable these features; private defaults remain unchanged. |
| P10.08 | Provide a practical private reporting route. | Verified | GitHub REST confirms private vulnerability reporting enabled on 2026-12-04. [SECURITY](../SECURITY.md) gives that private route and a minimal fallback; the maintainer offers no response-time guarantee or evidence of prior incident handling. |
| P10.09 | Model actual assets, trust boundaries, and consequential failures. | Verified | [Security model](SECURITY-MODEL.md) covers broad account control, sensitive runtime data, replay, owner identity, native compatibility, and channel limits. |
| P10.10 | Qualify security claims and scanner results. | Verified | [README](../README.md) and [security model](SECURITY-MODEL.md) expressly avoid formal audit/certification guarantees and describe custom-channel limits. |
| P10.11 | Map relevant web-security requirements to evidence when useful. | Addressed | [Security model](SECURITY-MODEL.md#framework-mapping) now maps selected versioned ASVS5.0.0 validation, concurrency and WebSocket requirements to source/tests. Explicitly identifies internal loopback WS as outside an all-WSS claim. No formal certification or complete assessment is implied. |
| P10.12 | Control CI permissions, secrets, untrusted PRs, and action dependencies. | Verified | [CI](../.github/workflows/ci.yml) uses read-only contents, immutable Action SHAs, no privileged pull-request trigger, and a checksum-verified scanner download. |

## 11. Releases, distribution, and compatibility

| ID | Criterion | Status | Evidence and remaining action |
| --- | --- | --- | --- |
| P11.01 | Make the running application and source version identifiable. | Addressed | [Status endpoint](../src/server.mjs) now reads the application version from [package metadata](../package.json); the distinct [asset build ID](../src/assets.mjs) remains content-derived. |
| P11.02 | Keep tags, package versions, notes, and artifacts consistent. | Not applicable | Distribution is current source plus separately versioned locally generated companions. No tagged artifact set exists to synchronize; choosing and publishing a new release is a maintainer decision excluded from this execution. Existing version relationships and future release checks are documented. |
| P11.03 | Explain versioning and pre-stable compatibility. | Addressed | [Release guidance](RELEASE.md) now distinguishes maintained source revisions, the private root package, separate companion versions, and intentional future releases without implying a stable upstream API. |
| P11.04 | Describe user-visible changes and required actions. | Addressed | [CHANGELOG](CHANGELOG.md) now records this actual work under Unreleased and links authentic earlier commits; it does not invent old versions or released artifacts. |
| P11.05 | Build releases from the verified source revision. | Verified | CI checks out the proposed revision, builds both real companion packages, checks exact contents and regenerates committed browser bundles. No public binary release or verified origin beyond this source pipeline is claimed. |
| P11.06 | Verify installation of what users actually receive. | Verified | Fresh public source installation through npm ci and isolated Windows setup passed. Both actual generated companion archives passed metadata/entrypoint/dependency checks. Installing into the active native editor or a physical phone remains outside this non-disruptive audit; those results are not inferred. |
| P11.07 | Explain breaking changes and migrations. | Addressed | [Operations upgrade procedure](OPERATIONS.md#upgrading-an-installation) documents revision identification, validation, active-work reconciliation, installer effects, companion reload boundaries and post-update checks. |
| P11.08 | Provide replacements and timing for deprecations. | Not applicable | No declared deprecated public API or released support line currently exists. Document a migration path when an interface users depend on is retired. |
| P11.09 | Identify maintained versions. | Verified | [SECURITY](../SECURITY.md) states only the current default branch is maintained, with no guaranteed response time. |
| P11.10 | Plan for upgrade failure and persistent state. | Addressed | [Restore regression](../test/storage-restore.test.mjs) verifies settled receipt/schedule/upload recovery, completed/uncertain no-replay and unchanged image bytes. Corrupt receipts now fail closed. [Operations](OPERATIONS.md) explicitly excludes universal native-account/whole-installation downgrade and stale snapshot automatic replay. |
| P11.11 | Keep released version contents immutable and use version semantics honestly. | Addressed | [Tagged-release checklist](RELEASE.md#if-creating-a-tagged-release) requires immutable existing release identifiers and honest source/artifact/version relationships; no fictitious release or compatibility guarantee was created. |
| P11.12 | Add authenticated provenance/signing when artifact risk warrants it. | Not applicable | This repository currently distributes source and locally generated companions, not a signed binary release channel. Reassess when publishing installable artifacts. |

## 12. Honest maintenance history

| ID | Criterion | Status | Evidence and remaining action |
| --- | --- | --- | --- |
| P12.01 | Make commits explain actual changes. | Verified | [Commit history](https://github.com/fortnite-bot/codex-local-bridge/commits/main) identifies concrete queue, history, ownership, approval and documentation fixes. |
| P12.02 | Keep changes reasonably scoped. | Verified | This change keeps focused config/version/repository-gate repairs separate from documentation, with targeted tests and no broad runtime rewrite. [CONTRIBUTING](../CONTRIBUTING.md) records that review expectation. |
| P12.03 | Explain problem, behavior, validation, and limits in PRs. | Addressed | [PR template](../.github/pull_request_template.md) requests the actual problem/result, compatibility impact, checks performed and omissions; [CONTRIBUTING](../CONTRIBUTING.md) explains the standard. [PR #36](https://github.com/fortnite-bot/codex-local-bridge/pull/36) records this change's rationale, checks and limits. |
| P12.04 | Review correctness, compatibility, security, usability, and tradeoffs. | Verified | Source, security, compatibility, rendered UI and recovery reviews are recorded with actual tests and limitations. This is agent-assisted maintainer work, not independent human approval. A human-review requirement is excluded at the user request and is not manufactured. |
| P12.05 | Collect actionable issue information. | Addressed | [Bug form](../.github/ISSUE_TEMPLATE/bug_report.yml) asks for expected/actual behavior, safe reproduction, versions, impact and uncertainty without requesting private runtime data. |
| P12.06 | Keep issue status and closure explanations truthful. | Not applicable | No issue closure was performed in this audit. Project-specific issue/PR guidance requires an actual resolution and validation for future closures. Fabricating an issue history to demonstrate this criterion would be misleading. |
| P12.07 | Connect bug fixes to their verification. | Verified | [Regression tests](../test) and focused commit subjects identify concrete cases; include exact verification evidence in the current change. |
| P12.08 | Triage known problems explicitly. | Addressed | This file records open/partial criteria and their next actions without labeling them all complete. Keep it aligned with future issue decisions. |
| P12.09 | Keep the roadmap achievable and distinguish ideas from promises. | Not applicable | No separate promised roadmap is necessary. The prioritized work below records actionable gaps without announcing speculative features. |
| P12.10 | Communicate maintenance status honestly. | Verified | [SECURITY](../SECURITY.md) limits support to main and avoids an SLA; preserve experimental compatibility limits in the front-door documentation. |
| P12.11 | Preserve authentic dates, contributors, reviews, and adoption evidence. | Verified | This audit preserves existing history and adds no invented users, endorsements, maturity age, or review claims. |

## 13. Ownership and contribution expectations

| ID | Criterion | Status | Evidence and remaining action |
| --- | --- | --- | --- |
| P13.01 | Identify responsibility for maintenance decisions. | Addressed | [CONTRIBUTING](../CONTRIBUTING.md) explicitly identifies the repository owner as maintainer of main, with issues and PRs as the decision/contribution route. |
| P13.02 | Offer a realistic support channel. | Addressed | [CONTRIBUTING](../CONTRIBUTING.md), package bugs metadata, and [issue forms](../.github/ISSUE_TEMPLATE) provide non-security support; [SECURITY](../SECURITY.md) keeps sensitive reports separate. |
| P13.03 | Make contribution instructions project-specific. | Addressed | [CONTRIBUTING](../CONTRIBUTING.md) now gives consistent runtime/commands, browser/build verification, native ownership, account-free fixtures, side-effect limits, evidence and AI contribution expectations. |
| P13.04 | Use concise issue templates relevant to actual problems. | Addressed | [Bug](../.github/ISSUE_TEMPLATE/bug_report.yml) and [feature](../.github/ISSUE_TEMPLATE/feature_request.yml) forms are concise and project-specific; [security link](../.github/ISSUE_TEMPLATE/config.yml) directs sensitive reports to the policy. |
| P13.05 | Make PR templates request meaningful rationale and evidence. | Addressed | [PR template](../.github/pull_request_template.md) now requests rationale, operational/compatibility impact and only checks actually run, with explicit account/privacy boundaries and documentation updates. |
| P13.06 | Use ownership routing only when it reflects real responsibility. | Not applicable | A single-owner project does not need decorative `CODEOWNERS`. Add it when multiple maintainers have distinct ownership. |
| P13.07 | Give community policies a credible implementation. | Not applicable | No separate community moderation organization or reporting commitment is asserted. Add a code of conduct with a real reporting process when community participation warrants it. |
| P13.08 | Explain decision-making in proportion to team size. | Addressed | The owner/main/issue/PR policy in [CONTRIBUTING](../CONTRIBUTING.md) explains the actual small-project decision process without inventing committees or independent approvers. |
| P13.09 | Match support promises to capacity. | Verified | [SECURITY](../SECURITY.md) makes no guaranteed response-time or certification claim. |

## 14. Project-type applicability

These rows preserve every project-type branch from the original checklist. Applicable rows do not turn this application into a different kind of product.

| ID | Project type and required evidence | Status | Evidence and remaining action |
| --- | --- | --- | --- |
| P14.01 | Reusable library: stable public API, package examples, runtime compatibility, deprecation policy. | Not applicable | [package.json](../package.json) is private and the repo is a Windows application. Internal transport modules are not advertised as a stable published library. |
| P14.02 | CLI: useful help, exit codes, stdout/stderr, configuration precedence, scripting, destructive-operation safety. | Addressed | [Setup](../scripts/setup.mjs) now provides side-effect-free help and exit code 2 for unknown/incomplete/duplicate/empty arguments before runtime writes. [CLI regressions](../test/setup-cli.test.mjs) exercise help and invalid invocations; real setup remains Windows-only. |
| P14.03 | Web/desktop app: complete journeys, loading/empty/error states, validation, working controls, keyboard access, rendered UI checks. | Addressed | Four real application WebKit fixtures cover draft, approval, history and queue journeys, including loading, refusal, reconnect, control visibility, keyboard menu/dialog focus and rendered photos. Full human screen-reader/contrast review is excluded, not asserted by automation. |
| P14.04 | API: contracts, authentication/authorization, errors, pagination/limits, idempotency/retry behavior. | Addressed | [Architecture](ARCHITECTURE.md) documents internal API scope, error/receipt/ownership behavior; [configuration](CONFIGURATION.md) records options, and history/input tests cover paging and bounds. No stable external SDK is promised. |
| P14.05 | Deployed service: deployment, health, diagnostics, user-impact monitoring, recovery, resource needs. | Addressed | [Operations](OPERATIONS.md) documents the local deployment, health endpoint, supervisor behavior, diagnostic locations and controlled recovery; no public-service uptime or fleet-monitoring promise applies. |
| P14.06 | Stored important data: migrations, backup/restore, access, retention/deletion, integrity. | Addressed | [Operations](OPERATIONS.md#local-data-and-retention) inventories private state and explicitly retains receipts/schedules/uploads rather than deleting delivery knowledge automatically. The new real journal/scheduler restore regression verifies a consistent synthetic snapshot and refuses damaged receipts. Native-account backup and an operator-chosen shorter retention policy are excluded decisions. |
| P14.07 | Data processing: dataset provenance/version, schema, units, quality, completeness, transformations, reproducible outputs. | Not applicable | The app transports local user conversations and native state; it does not publish an analytical dataset. Relevant completeness, schema and privacy obligations are already covered by P05, P09 and P10. |
| P14.08 | Research/ML: reproduction, model/data versions, evaluation, baselines, uncertainty, leakage controls. | Not applicable | The repository connects to installed Codex; it does not train a model or claim research/evaluation results. Upstream version compatibility remains applicable elsewhere. |
| P14.09 | Evaluate interface accessibility with human checks as well as automation. | Excluded | Full human screen-reader, perceptual contrast and accessibility judgment require a human evaluation and were removed from the executable task at the user request. Automated keyboard/rendering evidence remains documented; no WCAG certification is claimed. |

## 15. Provenance and AI-assisted development

| ID | Criterion | Status | Evidence and remaining action |
| --- | --- | --- | --- |
| P15.01 | Make reuse terms explicit and consistent with distribution. | Verified | [LICENSE](../LICENSE), [package metadata](../package.json), and [notices](THIRD-PARTY-NOTICES.md) identify MIT and third-party terms. |
| P15.02 | Attribute upstream code, assets, examples, datasets, models, and substantial research used. | Verified | [Third-party notices](THIRD-PARTY-NOTICES.md) identify bundled protobuf/varint sources and retained notices; no upstream editor or engine binary is distributed. Review additions individually. |
| P15.03 | Respect different terms for different materials. | Verified | [Notices](THIRD-PARTY-NOTICES.md) explicitly preserve Apache/BSD dependency terms instead of applying the root MIT license to everything. |
| P15.04 | Apply normal engineering review to generated contributions. | Addressed | [CONTRIBUTING](../CONTRIBUTING.md#changes-and-evidence) applies the same review, dependency/API verification, behavior tests and truthful evidence requirements to AI-assisted work. |
| P15.05 | Verify generated dependency and API suggestions. | Verified | Locked dependencies and capability probes are present; [item-history tests](../test/item-history.test.mjs) reject unsupported interfaces safely. Require the same scrutiny for new suggestions. |
| P15.06 | Judge tests against intended behavior, not merely a new implementation. | Verified | [CONTRIBUTING](../CONTRIBUTING.md) rejects tests that repeat implementation details; existing delivery/permission tests assert externally meaningful invariants. |
| P15.07 | Keep a human maintainer accountable for consequential decisions. | Addressed | [CONTRIBUTING](../CONTRIBUTING.md) identifies maintainer responsibility and requires authors to read changes and verify intended behavior. A file does not certify every future reviewer's understanding. |
| P15.08 | Keep agent instructions concise, accurate, and compatible with the human workflow. | Addressed | [AGENTS.md](../AGENTS.md) gives concise commands, architecture links, scope, delivery/permission/ownership constraints and evidence expectations without duplicating this audit. |
| P15.09 | State relevant AI contribution/disclosure expectations. | Addressed | [CONTRIBUTING](../CONTRIBUTING.md) states practical AI-assisted contribution expectations and links [AGENTS](../AGENTS.md); no invented tool history or blanket disclosure mandate was added. |
| P15.10 | Prohibit invented benchmarks, testimonials, audits, approvals, contributors, or production usage. | Verified | This audit records evidence boundaries, genuine source history, pending checks and unverified live paths; none of those claims are manufactured. |

## File inventory from the original checklist

Presence alone does not close a criterion. This mapping preserves every suggested artifact without requiring a separate file for every topic.

| ID | Artifact | Status | Repository application |
| --- | --- | --- | --- |
| F01 | README | Addressed | [README.md](../README.md) now provides concise orientation, expected setup behavior, an honest status, and a documentation map. |
| F02 | License and notices | Verified | [LICENSE](../LICENSE), [notices](THIRD-PARTY-NOTICES.md), and [license texts](licenses). |
| F03 | Dependency manifest and locking | Verified | [package.json](../package.json) and [package-lock.json](../package-lock.json). |
| F04 | Ignore rules | Verified | [.gitignore](../.gitignore), backed by the release-source check. |
| F05 | Safe configuration example/reference | Addressed | [CONFIGURATION.md](CONFIGURATION.md) documents generated private configuration and safe example structure; an unused `.env.example` would misrepresent this application. |
| F06 | Organized implementation | Verified | [src](../src), [public](../public), and [editor-owner](../editor-owner). |
| F07 | Meaningful tests | Verified | [test](../test) and synthetic [browser checks](../scripts/draft-browser-check.mjs); execution results remain separate. |
| F08 | Verification/release workflows | Verified | [.github/workflows/ci.yml](../.github/workflows/ci.yml); publishing automation is not required for an unreleased source project. |
| F09 | Contribution instructions | Addressed | [CONTRIBUTING.md](../CONTRIBUTING.md) now aligns versions/commands and explains review, fixture, live-operation and AI expectations. |
| F10 | Security reporting | Verified | [SECURITY.md](../SECURITY.md), with honest availability fallback and support boundaries. |
| F11 | Changelog or maintained release notes | Addressed | [CHANGELOG.md](CHANGELOG.md) records actual Unreleased changes and links genuine earlier history; [RELEASE](RELEASE.md) defines future release notes and immutable versions. |
| F12 | Architecture map | Addressed | [ARCHITECTURE.md](ARCHITECTURE.md) maps actual modules, owners, flows, state and representative tests. |
| F13 | Consequential decision records | Addressed | [Architecture decisions](ARCHITECTURE.md#design-decisions-to-preserve) capture consequential current rationale without a boilerplate ADR collection. |
| F14 | Examples and safe fixtures | Verified | Synthetic unit/browser fixtures under [test](../test) and [scripts](../scripts). |
| F15 | Operator documentation | Addressed | [OPERATIONS.md](OPERATIONS.md) consolidates health, troubleshooting, upgrades, state/retention, restoration limits and access removal. Revocation covers startup entries, the still-running PowerShell guardian, supervisor and web process, with installation-specific identity checks. |
| F16 | Agent instructions | Addressed | [AGENTS.md](../AGENTS.md) is a concise project-specific agent entry point. |

## Warning-sign audit

These checks assess quality problems; they do not infer AI authorship from style. A resolved warning needs the same evidence as its linked criteria. Logos, emojis, stars, contributor counts, repository age, and commit volume do not replace working onboarding, meaningful tests, and accountable maintenance.

| ID | Warning sign from the original checklist | Status | Finding or disposition |
| --- | --- | --- | --- |
| W01 | Huge README filled with grand claims. | Addressed | The entry README is now shorter and purpose-oriented; detailed historical integration evidence remains in [Compatibility](COMPATIBILITY.md). |
| W02 | Many badges with little explanation. | Addressed | One [CI badge](../README.md) links to the real workflow; the audit records exact baseline runs separately. |
| W03 | Very high coverage supported by trivial tests. | Not applicable | No coverage percentage is advertised; tests assert meaningful delivery/security outcomes. |
| W04 | Elaborate architecture for a small feature. | Verified | Additional local processes map to actual VS Code/native boundaries; no new deployment framework is needed. |
| W05 | Many near-identical generated modules. | Verified | The bounded 55-file/1216-function token audit found no exact function duplicate of at least 120 tokens. Shared rules and adapter boundaries were inspected without inventing generic abstractions or removing intentional transport differences. |
| W06 | Comments repeat every obvious statement. | Verified | Inspected comments mainly explain ordering, ownership, uncertainty and privacy constraints. |
| W07 | Polished screenshots hide broken installation. | Verified | The preview is actual rendered UI labeled synthetic; fresh public checkout/setup results are separately recorded. It does not conceal or claim physical-device, native-owner installation or universal compatibility evidence. |
| W08 | Generic policy files with broken contacts. | Verified | Issue forms and policies are project-specific; GitHub REST confirms private reporting enabled. This establishes route availability, not guaranteed monitoring or a fabricated incident history. |
| W09 | Features marked complete with stubs underneath. | Verified | Inspected core paths have implementations/tests; gated native features and unverified paths are labeled. This is not a claim that every future upstream combination works. |
| W10 | Catch-all failures become empty successful results. | Verified | Important delivery/permission paths expose uncertainty or fail closed; receipts and recovery tests enforce that behavior. Continue reviewing new catches by their actual semantics. |
| W11 | Conflicting build/configuration systems. | Verified | npm scripts, one lockfile and central runtime config are used; local VSIX Python packaging has a distinct purpose. |
| W12 | Docs reference nonexistent files or APIs. | Addressed | [Local-link checks](../scripts/check-docs.mjs) detect missing repository targets; [native API fallback tests](../test/item-history.test.mjs) preserve unsupported-interface behavior. External links and future upstream APIs remain separate concerns. |
| W13 | Constant large rewrites obscure compatibility. | Verified | Inspected recent history is feature/fix-specific. This change should preserve runtime behavior except clearly justified fixes. |
| W14 | Production-ready claims lack operational evidence. | Addressed | [README](../README.md) now prominently states experimental Windows-only scope and links bounded compatibility/security evidence; no production reliability claim was introduced. |

## Prioritized work order

Every step from the original plan remains here. The next action is concrete; a documentation file cannot complete an unperformed installation or human review.

| ID | Priority | Status | Next action or completion evidence |
| --- | --- | --- | --- |
| R01 | Verify the central workflow from a fresh checkout. | Verified | Fresh public source install/check, isolated Windows setup/idempotency and rendered WebKit journeys passed. Real-account phone pairing is explicitly excluded from this execution and is not inferred from fixtures. |
| R02 | Make README accurately explain and demonstrate it. | Addressed | README now starts with the verified-source workflow, describes the expected application result, and links preserved detailed compatibility evidence. |
| R03 | Fix misleading behavior, especially silent or incomplete results. | Addressed | Status version now comes from package metadata; [configuration validation](../src/config.mjs) and [regressions](../test/config.test.mjs) prevent misleading malformed settings and accidental textual opt-ins. |
| R04 | Add meaningful verification of important promises and risks. | Addressed | [Config](../test/config.test.mjs), [setup CLI](../test/setup-cli.test.mjs), [repository-gate](../test/repository-checks.test.mjs), and [actual VSIX artifact checks](../scripts/check-package.py) address concrete gaps while preserving the original suite; execution scope is recorded above. |
| R05 | Run checks reliably in CI and enforce intended merge rules. | Addressed | Existing shared local/CI gates retain all six required names. GitHub REST verifies strict checks also enforced for administrators, with no fictitious independent approval required. Current-head CI must pass after these additional changes. |
| R06 | Remove contradictions, abandoned scaffolding and unsupported claims. | Addressed | Node minimum, package/status identity, public-repository release guidance and documentation roles now agree; prior live reports remain explicitly historical. |
| R07 | Make configuration, architecture, limits and maintenance understandable. | Addressed | [Configuration](CONFIGURATION.md), [Architecture](ARCHITECTURE.md), [Operations](OPERATIONS.md), [Compatibility](COMPATIBILITY.md) and revised contribution/agent guidance provide the maintained reference set. |
| R08 | Improve releases, security and contributions according to real exposure. | Addressed | Actual enforced repository checks/private reporting, project-specific contribution/release policies, versioned security mapping and bounded storage recovery are complete. Human release selection, native-account restore and long-duration guarantees are excluded rather than simulated. |
| R09 | Refine visuals after evidence is dependable. | Addressed | Reviewed synthetic UI preview, concise user README, clear setup guide and bounded keyboard checks are complete. Human accessibility judgment remains explicitly excluded. |

## Reference frameworks

These references informed the original checklist. They are guidance, not certifications that this repository has received.

- [GitHub README guidance](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-readmes)
- [Google engineering code-review guidance](https://google.github.io/eng-practices/review/reviewer/looking-for.html)
- [Google guidance on code coverage](https://testing.googleblog.com/2020/08/code-coverage-best-practices.html)
- [GitHub community profiles](https://docs.github.com/en/communities/setting-up-your-project-for-healthy-contributions/about-community-profiles-for-public-repositories)
- [GitHub status checks](https://docs.github.com/en/pull-requests/reference/status-checks)
- [GitHub protected branches](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches)
- [GitHub Actions secure-use guidance](https://docs.github.com/en/actions/reference/security/secure-use)
- [Diataxis documentation framework](https://diataxis.fr/)
- [OWASP ASVS](https://asvs.owasp.org/)
- [Semantic Versioning](https://semver.org/) and [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)
- [SLSA provenance](https://slsa.dev/spec/v1.2/provenance)
- [W3C accessibility introduction](https://www.w3.org/WAI/fundamentals/accessibility-intro/)
- [GitHub review of AI-generated code](https://docs.github.com/en/copilot/tutorials/review-ai-generated-code)

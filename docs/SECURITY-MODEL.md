# Security model

## Scope and trust

Single Windows user, trusted local filesystem, trusted VS Code/Codex installation, and a private tailnet. This is not a multi-user service or an Internet-facing deployment. All paired browsers have the local account's Bridge privileges; there is no per-chat access-control boundary.

The Bridge is an agent-control surface. Prompt injection in repository content or model output is not solved by stripping input characters. Codex sandbox and approval policy remain the execution boundary. Browser display uses DOM text nodes, and the server applies a restrictive Content Security Policy.

## Controls and verification

| Boundary | Control | Evidence / limit |
| --- | --- | --- |
| Network | Loopback by default; private Tailscale Serve HTTPS; configured Host and exact Origin checks | Origin rejection exercised at the actual WebSocket upgrade boundary. Correct tailnet policy and proxy configuration remain operator responsibilities. |
| Authentication | Random local access code; timing-safe comparison; signed HttpOnly, SameSite=Strict cookie; Secure on HTTPS; login attempt limit | Pairing grants broad control. Cookies last up to a year with renewal; logout clears the current browser cookie, while access-token rotation revokes all cookies. |
| WebSocket | Encrypted protocol required by default; authenticated upgrade and per-message session checks; payload and connection caps; pending-request bound; burst budget; handshake timeout; output backpressure | Legacy protocol opt-in exists only for transport consumers; the shipped server does not enable it. Per-connection limits are not a distributed denial-of-service defense. |
| Extra encryption | Ephemeral P-256 ECDH, HKDF-SHA-256, directional AES-256-GCM keys and sequence checks | Tests cover tampering, replay, reflection, cross-session records, and concurrent ordering. The custom record construction has not received independent cryptographic review. Peer authenticity relies on WSS and the pairing session. |
| Input | Object shape, byte size, nesting/node limits, dangerous-key rejection, restricted API paths, route-specific IDs/enums/booleans and workspace allowlist | Preserve user prose literally; do not strip commands or HTML-like text from prompts. No arbitrary browser JSON-RPC endpoint. |
| Uploads | 16 MiB limit, JPEG/PNG/WebP signature checks, random server filenames, attachment ID allowlist, no client-chosen paths | Signatures do not prove an image is well-formed or benign; uploads are not transcoded, scanned for malware, or automatically expired. Local disk quota remains an operational limit. |
| Browser | CSP, no framing, nosniff, no-referrer, permissions policy and HSTS on HTTPS | No chat API caching; versioned static asset caching. Browser and OS compromise are outside scope. |
| Agent permissions | New web chats use workspace-write and approvals on request; native permission/Plan/image fields pass through intact. Additional permission grants copy the reviewed native request with turn scope; browser-supplied grants are refused. Command choices are limited to decisions offered by Codex. | Native protocol/service/browser fixtures verify exact grants, declines, request identities and unknown-format handling. No promise that an already trusted full-access session is sandboxed by the Bridge. Approval cards can grant real execution rights. |
| Local owner relay | Separate random backend token; loopback-only bearer-authenticated channel; browser Origin rejected | Local processes running as the same user are trusted. A compromised local account can read tokens and chats. |
| Delivery | Durable request IDs and fingerprints; uncertain actions are not automatically resent | Protects against duplicate delivery; does not make unrelated native commands transactional. |
| Pending callbacks | Relay snapshot held only in memory, bounded to 512 requests / 16 MiB; exact native identities preserved across reconnect. Complete snapshots reconcile offline answers; overflow never claims complete recovery. | Real relay-process tests use a fixture backend to exercise channel loss and web-service replacement without restarting that backend or duplicating a response. Browser checks preserve typed answers while sending is disabled offline. Existing running relays need their next normal connector start to load relay changes. |
| Storage | Ignored runtime; restrictive Windows ACLs during setup/install; no runtime in releases | Schedules and native queue records contain prompts/photos. Logs and receipts may include private backend messages. Treat the entire runtime directory as sensitive. Data at rest is not separately encrypted by the app. |

## Framework mapping

Review criteria come from [OWASP ASVS 5.0](https://asvs.owasp.org/), the [WebSocket Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html), [Input Validation](https://cheatsheetseries.owasp.org/cheatsheets/Input_Validation_Cheat_Sheet.html), and [File Upload](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html). These inform the controls above; this project does **not** claim ASVS certification, a completed penetration test, or exhaustive coverage of the standard.

## Native queue control channel (integration in progress)

The new editor-host channel is a separate loopback-only component. Source integration connects revision-aware browser queue edits, removal and source-specific priority through the existing durable action journal; production activation is still being verified. It rejects browser Origins and authenticates a fresh upgrade nonce with an HMAC instead of transmitting the backend token. After ephemeral key exchange, both peers must prove knowledge of that token over the exact client and server key records, with separate client/server roles. Application messages use the existing directional AES-GCM binary channel. Network access from a phone continues to require private HTTPS/WSS; this local component does not implement TLS.

Only named snapshot and queue-mutation requests are supported. Profile paths must match the server allowlist, and multiple hosts for one profile disable writes. Native operation parameters are validated as data, and no inspector endpoint or arbitrary native-method proxy is exposed. The adapter performs capability discovery once inside its own extension host. A temporary local callback obtains references to the unique matching native store/provider/manager; the callback, inspector groups and session are removed before controls run. Subsequent operations call that bound native interface directly, checking its profile, exact object/method identities and retirement state each time. A later unrelated store cannot redirect an established binding; fresh ambiguous discovery fails closed. Refresh, disconnect, stop or native capability failure release the binding. This private native interface can become unsupported after an upstream change.

Queue mutations compare the target revision again inside the native manager's serialized callback, preserve other chats and attachment/permission metadata, and use native send locks and execution deferrals. Disconnects, malformed mutation acknowledgements and uncertain outcomes do not trigger replay. Tests exercise a fake local server, proof/role/transcript changes, wrong profiles, unsupported capabilities, ambiguous hosts, connection-generation races and dropped acknowledgements. Actual isolated-editor checks additionally exercise the real native updater through this encrypted channel; those do not prove the Main editor's rendered queue or production activation.

## Compatibility boundaries

The companion discovers the installed official extension and matching native binary through VS Code's extension metadata. The CLI override and app-server protocol are upstream dependencies. The native queue mirror reads a private on-disk format; the draft text adapter reads the native VS Code state database in read-only mode and discovers profiles and versioned draft keys. Both preserve native files on errors. Only the matching thread's draft text is exposed to its authenticated view. Unsupported upstream changes can disable features and require maintenance; there is no three-month compatibility warranty.

## Release privacy

Build releases from an explicit source allowlist, scan both files and Git history with Gitleaks, inspect the remote tree while private, and test the exact commit before changing visibility. Generated runtime, personal test evidence, machine-specific paths, access codes, and bundled upstream binaries must never be published.

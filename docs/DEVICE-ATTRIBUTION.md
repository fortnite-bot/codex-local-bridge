# Browser attribution and action evidence

Each approved browser signs Bridge controls with its own key. This gives evidence that an enrolled key requested a particular action, even when browsers share an account. It does not prove a named person was present or identify a unique physical phone. Names and browser fingerprints are claims, not authentication factors.

## Pair a browser

1. Sign in through the usual private Bridge link. Reading remains available under the shared account.
2. Open **Pair browser**. Compare its key identifier with the browser you are approving.
3. In an already approved browser, open **Devices**, choose the pending browser and approve it with a recognizable label.

The first approval requires the local PC operator. From a source checkout, select the active runtime explicitly:

```powershell
node scripts/device-control.mjs list --runtime "$env:LOCALAPPDATA\CodexBridge\runtime"
node scripts/device-control.mjs approve --runtime "$env:LOCALAPPDATA\CodexBridge\runtime" --device <pending-device-id> --label "My PC browser"
```

Only approve a key you recognize. A familiar name or matching fingerprint is insufficient. New keys remain pending; knowing the shared access code does not approve them. A revoked key cannot restore its controls by reenrolling with the same name or fingerprint. If all approved browser keys are lost, the local operator can approve a replacement through the same command.

The browser retains a nonextractable P-256 signing key in IndexedDB. Reloads and ordinary reconnects retain that identity. Clearing site data, private browsing and profile resets can remove it and require pairing again. Different origins, such as a loopback URL and the private HTTPS address, have separate browser storage; use the same private link for normal work.

## What is verified

The server checks possession during enrollment, assigns immutable device/key identifiers, and requires approval before controls. For each action it supplies a short-lived, single-use nonce bound to the authenticated session, installation, server boot and exact origin. The browser signs the HTTP method, normalized path/query, durable request ID, canonical JSON body hash and exact attachment hash. Both HTTP and the existing encrypted WebSocket use this check; loopback or bearer authentication is not an exemption.

An invalid proof fails before the backend operation. Queue's alternate transport obtains a fresh proof while retaining the original durable request ID and body. Existing receipt and uncertainty rules still decide whether the action can run. A repeated completed request returns its receipt; a signature is not permission to resend an uncertain action.

Actor metadata comes from the verified server registry, independently for each concurrent request. Client-supplied actor fields cannot replace it. Schedule revision evidence retains the authorizing browser context. Later scheduled delivery is a system action, not proof the person was present at delivery. Native VS Code actions outside Bridge's control surface do not acquire a browser signature merely because Bridge displays them.

Local maintenance commands use an encrypted local signing identity and the intended operator approval route. They are identified as a local maintenance tool, not as a verified human. The Windows account that can decrypt the installation's keys remains trusted.

## Evidence and revocation

**Devices → Export audit** exports the server-signed hash chain, browser enrollment history, approval and revocation records, and client action proofs. Browser public keys are included for verification. It contains hashes and metadata rather than prompt bodies, but device labels and identifiers can still be private. Keep sanitized exports and trusted public-key/checkpoint copies separately when independent verification or rollback detection matters. `verifyDeviceAudit()` in [device-attribution.mjs](../src/device-attribution.mjs) verifies the evidence against a separately trusted installation public key, including the browser signatures.

Signed outcomes distinguish rejected or uncertain requests. A completed outcome describes the returned request result; `idempotent_replay` identifies a request that returned an existing completed receipt. It is not evidence that the underlying agent action ran a second time.

The registry, local signing identity and audit are protected by [server-side encrypted storage](PROTECTED-STORAGE.md), included in backups and preserved during installation. A guarded restore still requires reconciliation, including approvals and revocations that happened after the snapshot.

**Revoke controls** disables future actions by that key and closes its known paired socket. It does not revoke the shared account's read access or undo an already accepted action. Rotate the shared access code to revoke account access; use Stop separately when needed. A server restart invalidates old nonce pools without resetting device identities or replaying requests.

The audit currently has a 64 MiB/100,000-entry bound, with capacity metadata and a warning at 80%. It refuses new evidence before exceeding that bound; it does not silently delete proofs. Preserve existing receipts and arrange deliberate archival/reconciliation when capacity is reached. This is not an indefinite-retention or automatic archival promise. An outcome-storage failure after acceptance remains uncertain and must be reconciled against the original receipt.

## Fingerprinting and assurance limits

Pairing records bounded, explicitly untrusted browser/environment claims. The optional **Test fingerprint** action additionally hashes canvas and WebGL results locally. It does not scan fonts, microphones, WebRTC interfaces or networks, and calls no third-party fingerprint service. Matching claims never approve a key, restore a revoked key or merge users. Changes never silently create authority.

Our own-device research found equal fingerprints with different browser keys and changed fingerprints with the same retained key. Those observations demonstrate why the key and its enrollment history carry the attribution. They do not measure population uniqueness or guarantee stability across future updates.

This layer uses WebCrypto signing, not WebAuthn or a biometric ceremony. Nonextractability restricts the WebCrypto export API; same-origin code can still ask the browser to sign. A compromised server, browser, Windows account or cloned profile can undermine attribution. Shared authenticators, unattended sessions and unverified labels do not establish a natural person's intent. Independent enrollment verification and external evidence retention remain necessary for stronger non-repudiation claims.

The shipped client creates a nonextractable key, but the server cannot infer that property or hardware custody from a submitted public key. A modified client can enroll a copyable key. Verification establishes possession of an approved credential, not exclusivity to one browser or physical device.

For stronger assurance, WebAuthn with verified origin/RP binding and required user verification can be evaluated separately. Synced passkeys still do not identify one physical phone. See [W3C WebAuthn](https://www.w3.org/TR/webauthn-3/), [W3C fingerprinting guidance](https://www.w3.org/TR/fingerprinting-guidance/), [NIST session guidance](https://pages.nist.gov/800-63-4/sp800-63b/session/) and [WebCrypto key extractability](https://developer.mozilla.org/en-US/docs/Web/API/CryptoKey/extractable). The Bridge proof envelope is purpose-specific; it does not claim FIDO, DPoP or legal non-repudiation certification.

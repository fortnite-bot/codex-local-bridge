# Private data on this PC

Bridge encrypts its saved schedules, delivery receipts, uploaded images, signing key, private server diagnostics and state backups. Opening chats, sending messages and using schedules work as before. Encryption and decryption happen in the local server; browsers never receive the storage key or choose whether a record is encrypted.

## Protection and limits

Each value is encrypted with AES-256-GCM using a fresh random nonce. A binary Protocol Buffers envelope contains the ciphertext, authentication tag and versioned metadata; no base64 copy is stored. File purpose and key identity are authenticated. Receipts additionally bind each record to its position and previous encrypted digest. Schedule signatures still provide the existing signed revision history.

The random 256-bit key is wrapped with Windows DPAPI for the current Windows user. It is stored as `runtime/storage-key.dpapi`, never as a plaintext key. Missing keys, altered ciphertext and plaintext downgrades stop access or delivery rather than creating replacement keys or resetting history. The format is documented in [protected-storage.proto](../src/protected-storage.proto).

This protects copied runtime data from casual inspection. It does **not** prevent a process running as the same Windows user from using DPAPI, calling an authenticated Bridge API, or reading server memory. An authorized browser still receives readable messages. Native Codex and VS Code histories, drafts, queues and logs keep their upstream formats; Bridge cannot encrypt those databases without changing how those applications work. Configuration, access/backend token files, process-control records, public keys and non-content backup manifests retain the formats required by their consumers. Protect the entire installation with Windows permissions and private network access.

These choices follow [OWASP storage guidance](https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html) and the [DPAPI current-user boundary](https://learn.microsoft.com/en-us/dotnet/api/system.security.cryptography.protecteddata). The custom envelope has not received an independent security audit. Authentication does not independently detect rollback to a complete earlier valid snapshot; keep external schedule checkpoints where that matters.

## Upgrading existing data

Before opening the web interface or starting delivery, the server verifies and converts existing Bridge records. It preserves schedule identities, due times, signed revision history, delivery outcomes and uncertainty. Existing signed backup generations keep their IDs and original signed manifest evidence inside their encrypted replacement. Interrupted migrations can resume. Old diagnostic reports and screenshots directly in the runtime root are protected too; upstream application directories are not traversed.

Keep the key with the data. Copying an encrypted file without its original key does not make a recoverable backup. Earlier Bridge versions cannot read this format; do not downgrade against an encrypted runtime or replace receipt files to make an older version start.

## Recovery on another Windows profile

Normal backups are usable under the original Windows profile. Before losing access to that profile, export a password-protected recovery key with the local operator tool:

```text
node scripts/protected-storage.mjs export-key <runtime-directory> <new-recovery-file>
```

Provide a strong passphrase of 16–1024 UTF-8 bytes through redirected standard input from a password manager or a program that prompts without echo. Do not put the passphrase in command arguments, a shell command history, a checked-in file or an environment variable. The tool refuses an interactive echoing terminal. Keep the resulting binary recovery file and passphrase separately. Its fixed scrypt parameters derive an encryption key; the exported record contains no plaintext storage key.

To verify or restore on another profile, use the normal [state-maintenance commands](OPERATIONS.md#supported-state-maintenance) with the additional `--recovery-key <recovery-file>` argument and passphrase on standard input. Verification does not rewrite the signed backup. Restoration wraps the recovered key for the destination Windows user and leaves delivery guarded for reconciliation. Never remove the restore guard merely because decryption succeeded.

The local `import-key <runtime-directory> <recovery-file>` action can repair a missing/unusable DPAPI wrapper after the web service is stopped. It authenticates existing key identity and content before replacing the wrapper. There is no browser recovery or arbitrary decryption endpoint.

## Reading diagnostics

To inspect an encrypted diagnostic deliberately, run:

```text
node scripts/protected-storage.mjs read <runtime-directory> <full-path-to-diagnostic>
```

This prints plaintext to the operator's terminal. Share only sanitized excerpts, and do not redirect private output into the repository. New server diagnostics use `server-private.cblog`; former web logs are retained as encrypted `.cbe` archives. Native backend logs remain upstream-owned.

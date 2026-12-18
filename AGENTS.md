# Fleet contributor guide

Fleet runs on Stellar testnet only. Keep public artifacts reproducible without a wallet.

## Map

- `contracts/manager` owns the executable reference, factory, timelock and history. Its `tests/fleet.rs` loads both release Wasm files.
- `contracts/vault-v1` and `contracts/vault-v2` share the same storage keys and lifetimes. V2 adds `sweep`.
- `scripts/lib.ts` contains the RPC helpers and strict receipt schemas. Build, deploy, demo and verify each have a matching entry point. `scripts/fleet.test.ts` checks the public fixtures and failure cases.
- `evidence/` holds public testnet receipts. `var/` is private local state. The static site uses `index.html`, `web/main.ts`, `web/style.css` and a bundled snapshot.
- See [SECURITY.md](SECURITY.md) before touching authorization or storage.

## Changes and checks

Use Rust 2021, Soroban SDK 30.1.0, Bun and strict TypeScript. Parse external data with Zod. Avoid `any` and unchecked type assertions. Keep amounts in stroops and use bigint for arithmetic.

Run `bun install --frozen-lockfile`, `bun run build`, `bun run typecheck`, `bun test` and `cargo test --workspace` in that order. Rebuild both vaults before running integration tests. Keep the manager's only reference writes in `publish_initial` and `execute`. Test failed calls for unchanged storage, token balances and pending state.

Use `bun run verify` for read-only network checks. It refreshes the local verification snapshot. After a contract change, use `bun run demo --fresh` on testnet and verify the new run before publishing. This replaces local demo keys. Store seeds only in ignored `var/keys.json` with mode 0600. Never publish keys, signed envelopes or logs from private state.

Refresh the public snapshot and generate `web/app.js` using the README commands. Check ledger numbers, timestamps, transaction links, and both mobile and desktop layouts. Keep generated files in sync with their sources.

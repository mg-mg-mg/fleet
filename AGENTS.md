# Fleet contributor guide

Fleet runs on Stellar testnet only. Keep public artifacts reproducible without a wallet.

## Map

- `contracts/manager` owns the executable reference, factory, timelock and history. Its `tests/fleet.rs` loads both release Wasm files.
- `contracts/vault-v1` and `contracts/vault-v2` share the same storage keys and lifetimes. V2 adds `sweep`.
- `scripts/lib.ts` contains the RPC helpers and strict receipt schemas. Build, deploy, demo and verify each have a matching entry point. `scripts/fleet.test.ts` checks the public fixtures and failure cases.
- `contracts/compare-vault` adds a direct upgrade for the separate comparison in `scripts/compare.ts`.
- `scripts/readme.ts` regenerates the marked README section. `scripts/sync-web.ts` reads and validates the four evidence files and writes the web snapshot.
- `evidence/` holds public testnet receipts. `var/` is private local state. The static site uses `index.html`, `web/main.ts`, `web/style.css` and a bundled snapshot.
- See [SECURITY.md](SECURITY.md) before touching authorization or storage.

## Changes and checks

Use Rust 2021, Soroban SDK 30.1.0, Bun and strict TypeScript. Parse external data with Zod. Avoid `any` and unchecked type assertions. Keep amounts in stroops and use bigint for arithmetic.

Run `bun install --frozen-lockfile`, `bun run build`, `bun run typecheck`, `bun test` and `cargo test --workspace` in that order. Rebuild both vaults before running integration tests. Keep the manager's only reference writes in `publish_initial` and `execute`. Test failed calls for unchanged storage, token balances and pending state.

Use `bun run verify` for read-only network checks. It reads deployment, demo and comparison receipts and rewrites `evidence/verify.json`. Follow it with `bun run readme && bun run sync && bun test`. Skipping sync leaves the web snapshot stale. Sync also bundles `web/app.js`. Check ledger numbers, timestamps, explorer links and mobile and desktop layouts.

After rebuilding changed contracts, `bun run refresh` runs `demo --fresh`, `compare`, `verify`, `readme` and `sync` in order. It creates testnet transactions and replaces disposable keys. Store seeds only in ignored `var/keys.json` for the demo and `var/compare-keys.json` for the comparison run only, both mode 0600. Never publish keys, signed envelopes or private logs.

## Factory calls

Use the [README example](README.md#adopt-fleet-in-your-factory). In `scripts/lib.ts`, `create(adminPublicKey, managerHash, salt(), ctorArgs)` and `call(contract, fn, args)` build operations. Pass a Keypair and one operation to `send`. Read the returned manager or vault address from `result` after checking `scvAddress`. Use the constant `tag` (`scvString('vault')`), `bytes(hash)` for 64-character hex hashes and `bytes(salt())` for fresh deployment salts. Use `readCall` to inspect the proposal and wait for the ledger deadline before a neutral signer executes.

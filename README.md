# Fleet — One Upgrade. Every Vault. Your Right to Exit.

Three independent Soroban vaults switched from V1 to V2 in [one testnet transaction](https://stellar.expert/explorer/testnet/tx/45dee4dd73737b414e302ef9e0fe7949a198a2ca13bb3db23a87db598b6fa2ca). Before the switch, the user in C withdrew 100 test XLM. A and B kept their balances and used a function that only exists in V2.

Fleet is for contract factory operators and smart wallet developers who need to change code across many instances. A sequential rollout can leave some instances running old code. A shared [CAP-85 executable reference](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0085.md) changes the whole group together, giving its owner substantial power. Fleet puts a fixed delay and a public proposal in front of that power.

## See it in 30 seconds

Open the hosted replay at **https://mg-mg-mg.github.io/fleet/** (same files as [index.html](index.html)). The page opens on the single upgrade transaction. Select **Replay 30s** or step through the timeline.

| Replay time | What to look for |
| --- | --- |
| 0–5 s | A, B and C each hold 100 XLM under V1. |
| 5–10 s | The admin announces the V2 hash. Early execution fails with #6. |
| 10–17 s | C withdraws without admin approval. |
| 17–25 s | A neutral account executes once. The same three addresses now run V2. |
| 25–30 s | A and B sweep 200 XLM in total. Inspect the receipts or verify them yourself. |

## How to run

**Check the published run** with Bun 1.4.5 and an internet connection. No environment variables, keys, wallet, Rust, Stellar CLI or local Wasm files are needed for verification.

```sh
bun install --frozen-lockfile
bun run verify
```

The verifier uses [public Stellar testnet RPC](https://soroban-testnet.stellar.org). It reads `evidence/deploy.json` and `evidence/demo.json` and writes `evidence/verify.json` on success. It never signs or submits a transaction. Missing or expired records cause a failing exit.

**Build and test** with Rust 1.100.1, a native linker and the Wasm target. The SDK requires Rust 1.91 or newer. Use Stellar CLI 30.0.1 or `STELLAR_CLI_VERSION=30.0.1`. The build script supplies that default for Cargo. Integration tests load the compiled vaults.

```sh
rustup target add wasm32v1-none
bun run build
bun run typecheck
bun test
cargo test --workspace
```

**Run a new demo** after building. This uses [Friendbot](https://friendbot.stellar.org) and the public testnet. Allow several minutes. The delay follows ledger close time.

```sh
bun run demo --fresh
bun run verify
```

A fresh run replaces the six disposable keys in ignored `var/keys.json` (0600) and updates the public receipts. Use a separate checkout to preserve a previous run. For a staged run, use `bun run deploy` followed by `bun run demo`. A consumed deployment cannot be replayed with another deposit.

**Refresh the static page** after verifying. Run from the repository root. The browser bundle embeds the public snapshot so the page also opens offline. Explorer links require network access.

```sh
bun -e 'const data = {}; for (const name of ["deploy","demo","verify","compare"]) data[name] = await Bun.file("evidence/"+name+".json").json(); await Bun.write("web/evidence.json", JSON.stringify(data,null,2)+"\n")'
bun run build:web
```

## Architecture

```text
Vault A  ─┐
Vault B  ─┼─► ExternalRef(manager, "vault") ─► shared Wasm hash V1 → V2
Vault C  ─┘                                          ▲
                                            FleetManager (direct Wasm)
                                            admin proposes or cancels
                                            anyone executes after delay
```

Each vault keeps its own token address, balances and contract ID. The factory creates each instance with the same owner and tag. The manager writes the reference only on initial publication and delayed execution. The protocol resolves the new hash on the next call. Execution never iterates through the registry. The manager records the old and new hashes, ledger and timestamp. The vault constructor never runs again during the switch.

## Testnet evidence

[Deployment](evidence/deploy.json) · [Demo](evidence/demo.json) · [Comparison](evidence/compare.json) · [Verification](evidence/verify.json)

The verification snapshot passed at **2026-12-18T20:11:12.964Z**, ledger **6320203**. The manager owns tag `vault`. The persistent reference contained the V2 hash.

| Contract | Stellar testnet ID |
| --- | --- |
| FleetManager | `CBIDXZWZ6CEEOZZ5DLR33ALWAARHMGE7YC7J4TIC7TAUHROIZX7WOG5O` |
| Vault A | `CBQ6VXEEER2SPQGJK7IKOXVMTVHG37FNPDUHXXOG4QJJAIBES2PD532O` |
| Vault B | `CDWQDIZYMRRAYGJWF5H5SE7QJJBXY633TIJK27L5YSGZBF4BJGIEMRP5` |
| Vault C | `CDITO3YC6DYCYT25ODB3SQNX5C2CAHIOWBXI7LZXO2IE7ELMNJVRH6AP` |
| Native XLM SAC | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |

| Wasm | SHA-256 |
| --- | --- |
| manager | `a7302181e7eaa3cb2bf9a641883d5c8f8c1f0df840d03eaffbb6fb446b859ad2` |
| v1 | `e5ada4773aac17535750c3e996049d2bad4e22c438ae980386a1389376ee36eb` |
| v2 | `f69fe1cc3fe811e6eb407671d8f738a90b1c39a073a57ba6bfc20cf644019e5e` |

### Confirmed transactions

Each row below returned `SUCCESS`. Only the execute row changed the existing shared reference. Uploads, setup, user actions and the proposal were separate transactions.

| Action | Ledger | Transaction hash |
| --- | ---: | --- |
| Upload manager | 6319857 | [`2d6a1ba987b896284726d389975cd412c77518479818b80b27c23a41c03e32db`](https://stellar.expert/explorer/testnet/tx/2d6a1ba987b896284726d389975cd412c77518479818b80b27c23a41c03e32db) |
| Upload V1 | 6319858 | [`833826790a70399a3d1e4f2e56e044f0a5e6bca545a2d2c1ee825c18e9fe30ab`](https://stellar.expert/explorer/testnet/tx/833826790a70399a3d1e4f2e56e044f0a5e6bca545a2d2c1ee825c18e9fe30ab) |
| Upload V2 | 6319859 | [`4b9ae9006cddc3f757be6aba6bdd78c91771982fe1fdaac108baf7927801670e`](https://stellar.expert/explorer/testnet/tx/4b9ae9006cddc3f757be6aba6bdd78c91771982fe1fdaac108baf7927801670e) |
| Create manager | 6319860 | [`89c1e303c2a264910459060805bb756209837e7885cca05322a001198223e1be`](https://stellar.expert/explorer/testnet/tx/89c1e303c2a264910459060805bb756209837e7885cca05322a001198223e1be) |
| Publish V1 | 6319861 | [`fa38f9471cec9034ba495284f40fd724cfe1e0a171d39fe2feee5914476869b1`](https://stellar.expert/explorer/testnet/tx/fa38f9471cec9034ba495284f40fd724cfe1e0a171d39fe2feee5914476869b1) |
| Deploy A | 6319862 | [`6dc87d749561e957967b58b5b897d2ae3f3779ca8e778a5841a6deb90a1082ef`](https://stellar.expert/explorer/testnet/tx/6dc87d749561e957967b58b5b897d2ae3f3779ca8e778a5841a6deb90a1082ef) |
| Deploy B | 6319863 | [`40566efe820a6d40ed77cf4a4bdaaa3f1a69e888c0298350c795fdda905469d0`](https://stellar.expert/explorer/testnet/tx/40566efe820a6d40ed77cf4a4bdaaa3f1a69e888c0298350c795fdda905469d0) |
| Deploy C | 6319864 | [`72f8b2cf54f457164d7d153108ef02af928ac6e55fec581f3dea9eb1bd88d47c`](https://stellar.expert/explorer/testnet/tx/72f8b2cf54f457164d7d153108ef02af928ac6e55fec581f3dea9eb1bd88d47c) |
| Deposit A | 6319865 | [`4921c19d8dcdbd0d75db9085194035721e9cb2100489336337247139b655fd38`](https://stellar.expert/explorer/testnet/tx/4921c19d8dcdbd0d75db9085194035721e9cb2100489336337247139b655fd38) |
| Deposit B | 6319866 | [`f9cc1a0b8c3a9eecca66ccc71e2c5643d8ab9715c380ee473424f9b8c2c0af0f`](https://stellar.expert/explorer/testnet/tx/f9cc1a0b8c3a9eecca66ccc71e2c5643d8ab9715c380ee473424f9b8c2c0af0f) |
| Deposit C | 6319867 | [`b65e3cfe7424d5c03e94d013aeb09d44507f87c8e634143287d840b4e390f8cc`](https://stellar.expert/explorer/testnet/tx/b65e3cfe7424d5c03e94d013aeb09d44507f87c8e634143287d840b4e390f8cc) |
| Propose V2 | 6319868 | [`e32b9782eed80113c1a72baa150af73e1781c664ce7513668a3fbbd1768b6cbd`](https://stellar.expert/explorer/testnet/tx/e32b9782eed80113c1a72baa150af73e1781c664ce7513668a3fbbd1768b6cbd) |
| Withdraw C | 6319869 | [`10b444fabcfcc38bfbab8008ac531692a119ae4839436fe2abe9baa8b398ab9e`](https://stellar.expert/explorer/testnet/tx/10b444fabcfcc38bfbab8008ac531692a119ae4839436fe2abe9baa8b398ab9e) |
| Execute V2 | 6319887 | [`45dee4dd73737b414e302ef9e0fe7949a198a2ca13bb3db23a87db598b6fa2ca`](https://stellar.expert/explorer/testnet/tx/45dee4dd73737b414e302ef9e0fe7949a198a2ca13bb3db23a87db598b6fa2ca) |
| Sweep A | 6319888 | [`631f3ec2043b1276b1fb1398a8ebe153f5dbc086a02add89116437bea307134f`](https://stellar.expert/explorer/testnet/tx/631f3ec2043b1276b1fb1398a8ebe153f5dbc086a02add89116437bea307134f) |
| Sweep B | 6319889 | [`430b4b75787027ee1f67e1d4eaea72e8371f842dce1e1279e126bfb484053be3`](https://stellar.expert/explorer/testnet/tx/430b4b75787027ee1f67e1d4eaea72e8371f842dce1e1279e126bfb484053be3) |

The proposal at 19:43:15 UTC on 2026-12-18 pinned V2 until at least 19:44:45 UTC. C exited at 19:43:20. A neutral executor (`GAYQWLA4FR5MCJ45TM77VKU4CEQCDXEQJQCMEGCOQA3NBY5CCLJHS5F2`) switched the reference at 19:44:50, **95 seconds after proposal**. The minimum was 90 seconds.

| Recorded state | Ledger | Versions A/B/C | Vault balances A/B/C (XLM) |
| --- | ---: | --- | --- |
| before | 6319867 | 1 / 1 / 1 | 100 / 100 / 100 |
| exited | 6319869 | 1 / 1 / 1 | 100 / 100 / 0 |
| upgraded | 6319887 | 2 / 2 / 2 | 100 / 100 / 0 |
| final | 6319889 | 2 / 2 / 2 | 0 / 0 / 0 |

The internal claims matched the native SAC balances. C's net increase was 99.9991488 XLM after an 8,512 stroop fee. The recipient gained 200 XLM. C was empty at execution and still switched to V2. The Rust suite separately exercises a funded sweep on all three vaults.

### Recorded rejection simulations

| Attempt | Ledger | Observed error |
| --- | ---: | --- |
| Execute too early | 6319868 | `HostError: Error(Contract, #6)` |
| Propose as a non-admin | 6319867 | `HostError: Error(Contract, #1)` |
| Replace pending hash | 6319868 | `HostError: Error(Contract, #4)` |
| Call sweep on V1 | 6319867 | `HostError: Error(WasmVm, MissingValue)` |

### What the evidence establishes

The verifier fetches all 35 receipts (16 demo + 19 comparison) and checks sources, order, call arguments, return values, events and fees. It checks the reference change in transaction metadata and reads the current manager executable, vault owner/tag entries, persistent reference, history, code versions and balances. The four simulations and intermediate snapshots are saved observations. Their consistency and diagnostics can be checked, but a current RPC call cannot reproduce historical simulation state. The static page replays this record without querying the network.

## Why Fleet — measured side by side (5 vs 5)

[Comparison receipts](evidence/compare.json) — measured on Stellar testnet on 2026-12-19. Both sides carry the same V2 Wasm hash (`f69fe1cc…9e5e`) on five vaults.

| | Fleet (shared reference) | Direct Wasm (per-vault `upgrade`) |
| --- | --- | --- |
| Upgrade transactions | **1** (`execute`, 124,129 stroops) | **5** (`upgrade` × 5, 4,446 stroops each = 22,230 total) |
| Ledgers with mixed V1/V2 code | **0** — one ledger switches every vault | **4** — ledgers 6320169 → 6320173; versions after each tx: `[2,1,1,1,1]`, `[2,2,1,1,1]`, `[2,2,2,1,1]`, `[2,2,2,2,1]`, `[2,2,2,2,2]` |
| Entry point | manager `execute(tag)` after the announced delay, callable by anyone | each vault's own admin-only `upgrade(admin, hash)` |

**Read the cost honestly:** the single Fleet `execute` costs more than the five direct upgrades combined — 124,129 stroops (0.0124 XLM, about $0.0002) against 22,230 stroops (0.0022 XLM). Fleet does **not** claim fee savings. It buys atomicity: at any fleet size the code switches in one ledger, with no window where part of the fleet runs old code — the exact problem CAP-85 was written for. A direct rollout cannot be atomic once the fleet outgrows one transaction's budget.

The comparison used its own disposable manager (`CAAJHXSOWCBND3TKZPPDHEEUCWKF5YPCDFXBGQ7TSE5M4QNYS5HUN323`, min timelock 30 s for this side study only), five fleet vaults and five direct-Wasm comparison vaults. The comparison vault (`contracts/compare-vault`) adds the per-vault `upgrade` entry that the side study needs; it is not part of the P0 vaults. Its 19 transactions are listed below and re-checked by `bun run verify`.

| Action | Ledger | Transaction hash |
| --- | ---: | --- |
| Compare: create manager | 6320149 | [`79c83d76b630f8541753e6b3f5413232cf336d1e65ffde2df3b4f5f0a9d07117`](https://stellar.expert/explorer/testnet/tx/79c83d76b630f8541753e6b3f5413232cf336d1e65ffde2df3b4f5f0a9d07117) |
| Compare: publish V1 | 6320150 | [`bc65f0a34220bc68f5833642cd2e752632e3903dcfb03cc8407a6ad895ca6902`](https://stellar.expert/explorer/testnet/tx/bc65f0a34220bc68f5833642cd2e752632e3903dcfb03cc8407a6ad895ca6902) |
| Compare: deploy fleet vault 1 | 6320151 | [`1fd6d1821bb90e54bfd5a046527c6673937b7401d27b17d5637d2be0411ac518`](https://stellar.expert/explorer/testnet/tx/1fd6d1821bb90e54bfd5a046527c6673937b7401d27b17d5637d2be0411ac518) |
| Compare: deploy fleet vault 2 | 6320152 | [`dd32560148b1e6c45262ac46e055346d0684eecdaea7a7fb0e81ef56b445a077`](https://stellar.expert/explorer/testnet/tx/dd32560148b1e6c45262ac46e055346d0684eecdaea7a7fb0e81ef56b445a077) |
| Compare: deploy fleet vault 3 | 6320153 | [`00a51420deff7f475c059a23733db7e4ba55782eb14915793f63408b4c0891d1`](https://stellar.expert/explorer/testnet/tx/00a51420deff7f475c059a23733db7e4ba55782eb14915793f63408b4c0891d1) |
| Compare: deploy fleet vault 4 | 6320154 | [`8278ea07f95b072ad211929320ccec3a6b75582e50bae664eb11f2134b1893e1`](https://stellar.expert/explorer/testnet/tx/8278ea07f95b072ad211929320ccec3a6b75582e50bae664eb11f2134b1893e1) |
| Compare: deploy fleet vault 5 | 6320155 | [`f350c60ba2277b09b3df899aa4706aa31e3df9cb910376415fafbc5606549578`](https://stellar.expert/explorer/testnet/tx/f350c60ba2277b09b3df899aa4706aa31e3df9cb910376415fafbc5606549578) |
| Compare: create direct vault 1 | 6320156 | [`53a41d7a1c9319628e38060945dace6add6c12c50fc8a9e9b6c729a695a2a16d`](https://stellar.expert/explorer/testnet/tx/53a41d7a1c9319628e38060945dace6add6c12c50fc8a9e9b6c729a695a2a16d) |
| Compare: create direct vault 2 | 6320157 | [`c3701abbe71dc5a732ff1906790f6a07889eea6e311ae8f26e60fbfc0f9e7f66`](https://stellar.expert/explorer/testnet/tx/c3701abbe71dc5a732ff1906790f6a07889eea6e311ae8f26e60fbfc0f9e7f66) |
| Compare: create direct vault 3 | 6320158 | [`ed8e62774c083665ba3ca387b74b45ed348a14cd3db86eddc0e1a27caddd9a64`](https://stellar.expert/explorer/testnet/tx/ed8e62774c083665ba3ca387b74b45ed348a14cd3db86eddc0e1a27caddd9a64) |
| Compare: create direct vault 4 | 6320159 | [`f56525898bc2051efbf5fca45d9d01219237a4f240c7a1850fb8698ed0e4c96e`](https://stellar.expert/explorer/testnet/tx/f56525898bc2051efbf5fca45d9d01219237a4f240c7a1850fb8698ed0e4c96e) |
| Compare: create direct vault 5 | 6320160 | [`37d9383d3463d840a14f2ce62a488ed11715918d3b541e9fcb9b5c7a1b257aa5`](https://stellar.expert/explorer/testnet/tx/37d9383d3463d840a14f2ce62a488ed11715918d3b541e9fcb9b5c7a1b257aa5) |
| Compare: propose V2 | 6320161 | [`6b8e4815a71ed7e95978a2d04e9ae41b357ddfc5477c192669f26a12ad75e80c`](https://stellar.expert/explorer/testnet/tx/6b8e4815a71ed7e95978a2d04e9ae41b357ddfc5477c192669f26a12ad75e80c) |
| Compare: **Fleet execute — 1 tx switches 5 vaults** | 6320168 | [`888c34be19bd0a75bd2f4eb44e0a869a92cb906564829f2a4947cf2f67e7c312`](https://stellar.expert/explorer/testnet/tx/888c34be19bd0a75bd2f4eb44e0a869a92cb906564829f2a4947cf2f67e7c312) |
| Compare: direct vault 1 upgrade | 6320169 | [`f4376ee261f8e4a1372ffd27c0d50268c35258169853735d0c74440fcdc64c04`](https://stellar.expert/explorer/testnet/tx/f4376ee261f8e4a1372ffd27c0d50268c35258169853735d0c74440fcdc64c04) |
| Compare: direct vault 2 upgrade | 6320170 | [`21a36f772feb5f8cb91fb3a764248b9541a3fba0e57e193c00520e2c0855f69e`](https://stellar.expert/explorer/testnet/tx/21a36f772feb5f8cb91fb3a764248b9541a3fba0e57e193c00520e2c0855f69e) |
| Compare: direct vault 3 upgrade | 6320171 | [`b6cf26fdcabe22a81460f1370cca4ca06b38b1390e11c81e2deec4ae7838d2be`](https://stellar.expert/explorer/testnet/tx/b6cf26fdcabe22a81460f1370cca4ca06b38b1390e11c81e2deec4ae7838d2be) |
| Compare: direct vault 4 upgrade | 6320172 | [`c6977f1087d861d21cbf29432b1450888d229ba7d082c97777adc2e87ea8d62c`](https://stellar.expert/explorer/testnet/tx/c6977f1087d861d21cbf29432b1450888d229ba7d082c97777adc2e87ea8d62c) |
| Compare: direct vault 5 upgrade | 6320173 | [`aa099a3f2ce1e7841f8afd26e3a0ce5edd94b98dc914f5f2f6d21f20f65ef885`](https://stellar.expert/explorer/testnet/tx/aa099a3f2ce1e7841f8afd26e3a0ce5edd94b98dc914f5f2f6d21f20f65ef885) |

## CAP-85 risk → Fleet rule → where to check it

| CAP-85 risk (CAP text) | Fleet rule | Evidence |
| --- | --- | --- |
| "The owner … can update the executable reference entry at any time and get arbitrary access to the contract." | `executable_refs().set` exists in exactly two code paths: `publish_initial` (once per tag) and `execute` (only when `now ≥ execute_after = proposed_at + min_timelock`). No admin bypass, no self-upgrade, no second setter. | `contracts/manager/src/lib.rs`; `scripts/fleet.test.ts` ("only two manager reference writes"); Rust tests `early`, `admin_auth`, `pinned`, `restart_clock`, `no_republish` |
| "creates a window during the rollout where some instances may run the old Wasm and some run the new" | one reference write switches every instance in the same ledger; `execute` never iterates instances | the 5-vs-5 table above (0 mixed ledgers vs 4) and `evidence/compare.json` |
| Users cannot stop an upgrade they disagree with | withdrawals stay open during the delay and need no admin approval; cancel + new proposal restarts the full delay; anyone can execute after the deadline | `exitC` in `evidence/demo.json`; Rust tests `exit`, `theft`, `restart_clock` |

## Adopt Fleet in your factory

A factory operator's sequence (TypeScript, `@stellar/stellar-sdk 17.5.0`; see `scripts/deploy.ts` and `scripts/demo.ts` for the exact calls):

```ts
// once: upload the manager Wasm and create it with (admin, minTimelockSecs)
// publish the first implementation for a tag
await invoke(admin, manager, 'publish_initial', [addr(admin), tag('vault'), bytes(v1Hash)])
// create one instance per customer or order; the returned address is its contract ID
await invoke(admin, manager, 'deploy', [tag('vault'), bytes(randomBytes(32)), addr(token)])
// later: announce the next implementation and wait for the public delay
await invoke(admin, manager, 'propose', [addr(admin), tag('vault'), bytes(v2Hash)])
// anyone (no admin key) may execute once ledger time >= execute_after
await invoke(anyone, manager, 'execute', [tag('vault')])
```

**Wallet modules.** One manager can own several tags (for example `guard`, `recovery`, `limits`). Each wallet points its module at `ExternalRef(manager, tag)`, so a module fix is one delayed write for every wallet that opted in — the pattern raised at the Stellar developers meeting on 2026-07-09 ("A smart wallet could use a manager contract to update all of its modules atomically").

**Limits you must accept:** the manager is a single trust point; its admin can propose bad or incompatible code (the delay buys review and exit time, it does not make code safe); the 90 s delay is a demo setting and should become hours in production; instance and history vectors grow without pagination; testnet only, unaudited.

## Limits and security assumptions

**Testnet only. No independent security audit.** Users trust the manager and must assess proposed code. The admin can propose malicious code. Cancellation and re-proposal restart the full delay. The immutable manager gives users time to withdraw under the current code, provided they notice and confirm in time. The 90-second demo setting is too short for production. See [SECURITY.md](SECURITY.md).

Testnet resets, storage expiry, unrelated transfers and RPC retention can invalidate a later check. No production scaling or fee savings is claimed; the 5-vs-5 comparison is the only benchmark.

## License

[MIT](LICENSE) © 2026 Mingyun Chae. Dependencies include soroban-sdk 30.1.0 and @stellar/stellar-sdk 17.5.0 (Apache-2.0), and Zod 4.6.7 (MIT).

## Judging guide

| Criterion | Points | Where to look |
| --- | ---: | --- |
| Working product | 30 | Run `bun run verify` and inspect ledger 6319887 (demo) and 6320168 (comparison), and all vaults. |
| Innovation | 25 | Follow the pinned proposal, rejected early execution and C's exit before the shared switch. |
| Market fit | 25 | The 5-vs-5 comparison and the factory adoption sequence above; wallet module use case from the 2026-07-09 developers meeting. |
| Code quality | 20 | Review [integration tests](contracts/manager/tests/fleet.rs), [tamper tests](scripts/fleet.test.ts), the [verifier](scripts/verify.ts) and [threat model](SECURITY.md). |

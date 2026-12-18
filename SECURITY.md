# Fleet security model

**Unaudited. Stellar testnet only.** Use disposable Friendbot accounts and test XLM. Never supply a production key or real assets.

## Who can do what

- The manager is deployed with direct Wasm. Its constructor fixes the admin and minimum delay. It has no self-upgrade entry point. Each managed vault trusts this manager as the owner of its CAP-85 executable reference.
- The admin can publish each unused tag once. For an existing tag the admin's privileged actions are `propose` and `cancel`. The stored address must authorize the call. A pending proposal pins the tag, target hash and deadline. Replacing it requires cancellation and a full new delay.
- Anyone can deploy another instance or execute a pending proposal at or after the ledger deadline. Execution takes only the tag. Cancellation and execution can race once the deadline passes. A successful execution clears the proposal.
- Under the supplied vault code, the depositor authorizes token movement. Withdrawals remain open during the delay. V2 binds the sweep destination to the user's authorization. An exit recovers assets and leaves the vault in the fleet.

## Threats and limits

A compromised admin can announce harmful or incompatible code, cancel legitimate proposals, or repeatedly propose upgrades. The manager enforces timing without assessing code safety. All vaults on a tag share the risk. Inspect the published bytes, hash, owner, tag, token and storage layout. If you disagree, get the withdrawal confirmed before the deadline. Network congestion, unavailable RPCs, archived entries and missed notices can prevent a timely exit.

The **90-second** delay exists for this demo. A production design would need a substantially longer review period, such as 24–48 hours, monitoring, independent review and a tested recovery policy. A rollback requires another delayed proposal and cannot undo prior transfers or repair corrupted state.

Public deployments may use arbitrary tokens. Registration conveys no endorsement. The conservation check assumes native testnet SAC transfers, known participants and no unrelated transfers. Instance and history vectors grow without pagination. Storage TTL, code availability, RPC retention and testnet resets limit reproducibility. The verifier fails on missing transactions and sends no restoration transactions.

## Reporting

Report defects privately to the repository maintainer. Include public contract IDs, ledger numbers and the smallest reproducible test. Omit seeds, credentials and signed transactions.

import assert from 'node:assert/strict'
import { renameSync } from 'node:fs'
import { link, xlm, type Receipt } from './lib'
import { deploy as d, demo as r, compare as c, verify as v } from './sync-web'
import { transactions, comparisonTransactions } from './verify'

const demo = transactions(d, r)
const comparison = comparisonTransactions(c)
const { fleet, direct, summary } = c
const code = (value: string) => '`' + value + '`'
const iso = (time: string) => new Date(Number(time) * 1000).toISOString()
const clock = (time: string) => iso(time).slice(11, 19) + ' UTC'
const date = (time: string) => iso(time).slice(0, 10)
const stroops = (value: string) => BigInt(value).toLocaleString('en-US')
const amount = (value: string) => xlm(value).replace(/\.?0+ XLM$/, ' XLM')
const cost = (value: string) => `${stroops(value)} stroops (${amount(value)})`
const gain = (after: string, before: string) => amount(String(BigInt(after) - BigInt(before)))
const letters = ['A', 'B', 'C']
const count = c.fleetVaults.length
const mixedFleet = [fleet.versionsBefore, fleet.versionsAfter].filter((row) => new Set(row).size > 1).length
const feeRelation =
  BigInt(fleet.fee) > BigInt(direct.feeTotal)
    ? 'more than'
    : BigInt(fleet.fee) < BigInt(direct.feeTotal)
      ? 'less than'
      : 'the same as'

function table(txs: Receipt[], names: string[]) {
  assert.equal(names.length, txs.length)
  return [
    '| Action | Ledger | Transaction hash |',
    '| --- | ---: | --- |',
    ...txs.map((t, i) => `| ${names[i]} | ${t.ledger} | [${code(t.hash)}](${link(t.hash)}) |`),
  ].join('\n')
}

const attempts = [
  ['Execute too early', r.rejected.early],
  ['Propose as a non-admin', r.rejected.nonAdmin],
  ['Replace pending hash', r.rejected.swap],
  ['Call sweep on V1', r.rejected.missingSweep],
] as const
const snapshots = ['before', 'exited', 'upgraded', 'final'] as const
const block = `## Testnet evidence

[Deployment](evidence/deploy.json) · [Demo](evidence/demo.json) · [Comparison](evidence/compare.json) · [Verification](evidence/verify.json)

The verification snapshot passed at **${v.checkedAt}**, ledger **${v.ledger}**. The manager owns tag ${code(d.tag)}. The persistent reference contained the V2 hash.

| Contract | Stellar testnet ID |
| --- | --- |
| FleetManager | ${code(d.manager)} |
${d.vaults.map((vault, i) => `| Vault ${letters[i]} | ${code(vault.id)} |`).join('\n')}
| Native XLM SAC | ${code(d.token)} |

| Wasm | SHA-256 |
| --- | --- |
${Object.entries(d.wasm)
  .map(([name, hash]) => `| ${name} | ${code(hash)} |`)
  .join('\n')}
| compare vault | ${code(c.wasm.compareVault)} |

### Confirmed transactions

Each row below returned ${code('SUCCESS')}. Only the execute row changed the existing shared reference. Uploads, setup, user actions and the proposal were separate transactions.

${table(demo, [
  'Upload manager',
  'Upload V1',
  'Upload V2',
  'Create manager',
  'Publish V1',
  ...letters.map((l) => 'Deploy ' + l),
  ...letters.map((l) => 'Deposit ' + l),
  'Propose V2',
  'Withdraw C',
  'Execute V2',
  'Sweep A',
  'Sweep B',
])}

The proposal at ${clock(r.propose.time)} on ${date(r.propose.time)} pinned V2 until at least ${clock(r.pending.execute_after)}. C exited at ${clock(r.exitC.time)}. A neutral executor (${code(r.execute.source)}) switched the reference at ${clock(r.execute.time)}, **${BigInt(r.execute.time) - BigInt(r.propose.time)} seconds after proposal**. The minimum was ${d.minTimelock} seconds.

| Recorded state | Ledger | Versions A/B/C | Vault balances A/B/C (XLM) |
| --- | ---: | --- | --- |
${snapshots
  .map((name) => {
    const s = r[name]
    return `| ${name} | ${s.firstLedger} | ${s.versions.join(' / ')} | ${s.balances.map((b) => amount(b).replace(' XLM', '')).join(' / ')} |`
  })
  .join('\n')}

The internal claims matched the native SAC balances. C's net increase was ${gain(r.exited.userSac[2], r.before.userSac[2])} after a fee of ${stroops(r.exitC.fee)} stroops. The recipient gained ${gain(r.final.recipientSac, r.before.recipientSac)}. C was empty at execution and still switched to V2. The Rust suite separately exercises a funded sweep on all three vaults.

### Recorded rejection simulations

| Attempt | Ledger | Observed error |
| --- | ---: | --- |
${attempts.map(([name, s]) => `| ${name} | ${s.ledger} | ${code(s.error)} |`).join('\n')}

### What the evidence establishes

The verifier fetches all ${v.txHashes.length} receipts (${demo.length} demo + ${comparison.length} comparison) and checks sources, order, call arguments, return values, events and fees. The ${code('txHashes')} list in ${code('verify.json')} contains exactly ${demo.length} + ${comparison.length} = ${v.txHashes.length} entries in table order. The verifier checks the reference change in transaction metadata and reads the current manager executable, vault owner/tag entries, persistent reference, history, code versions and balances. The four simulations and intermediate snapshots are saved observations. Their consistency and diagnostics can be checked, but a current RPC call cannot reproduce historical simulation state. The static page replays this record without querying the network.

## Why Fleet — measured side by side (${count} vs ${c.directVaults.length})

[Comparison receipts](evidence/compare.json) · Stellar testnet · ${date(c.timestamps.proposedAt)} UTC. Both groups switched to the same V2 Wasm hash (${code(c.wasm.v2.slice(0, 8) + '…' + c.wasm.v2.slice(-4))}).

| Measure | Fleet (shared reference) | Direct Wasm (per-vault ${code('upgrade')}) |
| --- | --- | --- |
| Upgrade transactions | **${summary.upgradeTxsFleet}** (${code('execute')}, ${stroops(fleet.fee)} stroops) | **${summary.upgradeTxsDirect}** (${direct.fees.map(stroops).join(' + ')} = ${stroops(direct.feeTotal)} stroops) |
| Ledgers with mixed V1/V2 code | **${mixedFleet}** — one ledger switches every vault | **${summary.mixedLedgers}** — ledgers ${direct.firstLedger} → ${direct.lastLedger}. Versions after each transaction were ${direct.versionsAfterEach.map((row) => code(JSON.stringify(row))).join(', ')}. |
| Entry point | Anyone can call ${code('execute(tag)')} after the delay | Each vault requires admin authorization for ${code('upgrade(admin, hash)')} |

The single Fleet ${code('execute')} cost ${feeRelation} the direct upgrades combined. Fleet cost ${cost(fleet.fee)} and the direct upgrades cost ${cost(direct.feeTotal)}. These totals exclude setup and proposal fees. Fleet makes no fee savings claim. It buys atomicity by switching the shared reference in one transaction, leaving no mixed-version window.

The comparison used a separate manager (${code(c.manager)}) with a ${c.minTimelock}-second minimum delay for this comparison only. Only the direct vaults in ${code('contracts/compare-vault')} expose an admin-only upgrade entry point. The experiment used separate testnet accounts. Its ${comparison.length} transactions are listed below and re-checked by ${code('bun run verify')}.

${table(comparison, [
  ...c.uploads.map((u) => 'Compare: upload ' + Object.entries(c.wasm).find(([, hash]) => hash === u.hash)?.[0]),
  'Compare: create manager',
  'Compare: publish V1',
  ...c.deployFleet.map((_, i) => 'Compare: deploy fleet vault ' + (i + 1)),
  ...c.createDirect.map((_, i) => 'Compare: create direct vault ' + (i + 1)),
  'Compare: propose V2',
  `Compare: **Fleet execute — ${summary.upgradeTxsFleet} tx switches ${count} vaults**`,
  ...direct.upgrades.map((_, i) => `Compare: direct vault ${i + 1} upgrade`),
])}`

export function updateReadme(text: string) {
  const start = '<!-- fleet:evidence:start -->'
  const end = '<!-- fleet:evidence:end -->'
  const markers = text.split(/\r?\n/).filter((line) => line.includes('<!-- fleet:evidence:'))
  assert.deepEqual(markers, [start, end], 'Expected exactly one ordered pair of Fleet evidence markers')
  return text.slice(0, text.indexOf(start) + start.length) + '\n\n' + block + '\n\n' + text.slice(text.indexOf(end))
}

if (import.meta.main) {
  const updated = updateReadme(await Bun.file('README.md').text())
  await Bun.write('README.md.tmp', updated)
  renameSync('README.md.tmp', 'README.md')
  console.log('Updated README evidence for', v.txHashes.length, 'transactions')
}

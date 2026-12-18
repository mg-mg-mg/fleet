import assert from 'node:assert/strict'
import { Compare, Demo, Deploy, Verify, save } from './lib'
import { comparisonTransactions, validate } from './verify'

export const deploy = Deploy.parse(await Bun.file('evidence/deploy.json').json())
export const demo = Demo.parse(await Bun.file('evidence/demo.json').json())
export const verify = Verify.parse(await Bun.file('evidence/verify.json').json())
export const compare = Compare.parse(await Bun.file('evidence/compare.json').json())

// Refuse to publish a verification badge from a different run.
assert.equal(verify.manager, deploy.manager)
assert.equal(verify.reference, deploy.wasm.v2)
assert.deepEqual(
  verify.txHashes,
  validate(deploy, demo, compare).map((t) => t.hash),
)
assert.deepEqual(verify.compare, {
  manager: compare.manager,
  fleetVaults: compare.fleetVaults,
  directVaults: compare.directVaults,
  txHashes: comparisonTransactions(compare).map((t) => t.hash),
  passed: true,
})

if (import.meta.main) {
  save('web/evidence.json', { deploy, demo, verify, compare })
  console.log('Synced web/evidence.json at ledger', verify.ledger)
}

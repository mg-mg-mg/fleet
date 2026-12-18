import assert from 'node:assert/strict'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { Address, Keypair, xdr } from '@stellar/stellar-sdk'
import { z } from 'zod'
import { fundWithFriendbot, upload } from './deploy'
import {
  Compare,
  addr,
  bytes,
  call,
  checkFleet,
  create,
  hex,
  network,
  readCall,
  salt,
  save,
  send,
  server,
  sha,
  tag,
  token,
  type Receipt,
} from './lib'

await network()
const owner = Keypair.random()
const neutral = Keypair.random()
const admin = owner.publicKey()
const executor = neutral.publicKey()
mkdirSync('var', { recursive: true, mode: 0o700 })
const path = 'var/compare-keys.json'
rmSync(path, { force: true })
writeFileSync(path, JSON.stringify({ admin: owner.secret(), executor: neutral.secret() }), { mode: 0o600, flag: 'wx' })
await fundWithFriendbot(admin)
await fundWithFriendbot(executor)

const uploads: { hash: string; tx: Receipt }[] = []
async function ensureCode(name: string) {
  const wasm = await Bun.file('target/wasm32v1-none/release/fleet_' + name + '.wasm').bytes()
  const hash = sha(wasm)
  const key = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: Buffer.from(hash, 'hex') }))
  const { entries } = await server.getLedgerEntries(key)
  if (!entries.length) {
    const result = await upload(owner, name)
    assert.equal(result.hash, hash)
    uploads.push(result)
  } else console.log('reusing', name, hash)
  return hash
}
const wasm = {
  manager: await ensureCode('manager'),
  v1: await ensureCode('vault_v1'),
  v2: await ensureCode('vault_v2'),
  compareVault: await ensureCode('compare_vault'),
}
async function deploy(op: xdr.Operation) {
  const { tx, result } = await send(owner, op)
  assert(result?.type === 'scvAddress')
  const id = Address.fromScVal(result).toString()
  console.log('created', id)
  return { tx, id }
}
const managerSalt = salt()
const { id: manager, tx: createManager } = await deploy(
  create(admin, wasm.manager, managerSalt, [addr(admin), xdr.ScVal.scvU64(30n)]),
)
const publish = (await send(owner, call(manager, 'publish_initial', [addr(admin), tag, bytes(wasm.v1)]))).tx
const fleetSalts = Array.from({ length: 5 }, salt)
const directSalts = Array.from({ length: 5 }, salt)
const fleetVaults: string[] = [],
  directVaults: string[] = []
const deployFleet: Receipt[] = [],
  createDirect: Receipt[] = []
for (const s of fleetSalts) {
  const { tx, id } = await deploy(call(manager, 'deploy', [tag, bytes(s), addr(token)]))
  fleetVaults.push(id)
  deployFleet.push(tx)
}
for (const s of directSalts) {
  const { tx, id } = await deploy(create(admin, wasm.compareVault, s, [addr(token), addr(admin)]))
  directVaults.push(id)
  createDirect.push(tx)
}
const setup = {
  schema: 1,
  network: 'testnet',
  tag: 'vault',
  minTimelock: '30',
  token,
  admin,
  executor,
  manager,
  managerSalt,
  wasm,
  uploads,
  createManager,
  publish,
  fleetSalts,
  directSalts,
  fleetVaults,
  directVaults,
  deployFleet,
  createDirect,
}
save('var/compare-setup.json', setup)
async function versions(ids: string[], switched: number) {
  const values = await Promise.all(ids.map((id) => readCall(admin, id, 'version')))
  console.log('versions', values)
  assert.deepEqual(
    values,
    ids.map((_, i) => (i < switched ? 2 : 1)),
  )
  return values
}
const fleetBefore = await versions(fleetVaults, 0)
const directBefore = await versions(directVaults, 0)
await checkFleet(server, manager, fleetVaults, wasm.manager, wasm.v1, { ids: directVaults, hash: wasm.compareVault })
const propose = (await send(owner, call(manager, 'propose', [addr(admin), tag, bytes(wasm.v2)]))).tx
const deadline = BigInt(propose.time) + 30n
const timeout = Date.now() + 150000
while (true) {
  assert(Date.now() < timeout, 'timelock timeout')
  const pending = z
    .strictObject({ new_hash: hex, proposed_at: z.bigint(), execute_after: z.bigint() })
    .parse(await readCall(admin, manager, 'proposal', [tag]))
  assert.deepEqual(pending, { new_hash: wasm.v2, proposed_at: BigInt(propose.time), execute_after: deadline })
  const left = deadline - BigInt((await server.getLatestLedger()).closeTime)
  console.log('seconds to deadline', left)
  if (left <= 0n) break
  await Bun.sleep(4000)
}
const execute = (await send(neutral, call(manager, 'execute', [tag]))).tx
assert(BigInt(execute.time) >= deadline)
const fleet = {
  propose,
  execute,
  fee: execute.fee,
  ledger: execute.ledger,
  versionsBefore: fleetBefore,
  versionsAfter: await versions(fleetVaults, 5),
}
await versions(directVaults, 0)
const upgrades: Receipt[] = []
const versionsAfterEach = []
for (const id of directVaults) {
  upgrades.push((await send(owner, call(id, 'upgrade', [addr(admin), bytes(wasm.v2)]))).tx)
  versionsAfterEach.push(await versions(directVaults, upgrades.length))
  save('var/compare-progress.json', { manager, fleet, upgrades, versionsAfterEach })
}
await checkFleet(server, manager, fleetVaults, wasm.manager, wasm.v2, { ids: directVaults, hash: wasm.v2 })
const fees = upgrades.map((t) => t.fee)
const feeTotal = String(fees.reduce((sum, fee) => sum + BigInt(fee), 0n))
const ledgers = upgrades.map((t) => t.ledger)
const firstLedger = Math.min(...ledgers),
  lastLedger = Math.max(...ledgers)
const direct = {
  upgrades,
  fees,
  feeTotal,
  ledgers,
  firstLedger,
  lastLedger,
  versionsBefore: directBefore,
  versionsAfterEach,
}
const timestamps = { proposedAt: propose.time, executeAfter: String(deadline), executedAt: execute.time }
const summary = { upgradeTxsFleet: 1, upgradeTxsDirect: 5, mixedLedgers: lastLedger - firstLedger }
const result = Compare.parse({ ...setup, fleet, direct, timestamps, summary })
save('var/compare.json', result)
save('evidence/compare.json', result)
console.log('PASS', summary, { fleetFee: execute.fee, directFee: feeTotal })

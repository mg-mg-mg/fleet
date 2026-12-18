import assert from 'node:assert/strict'
import { randomBytes, createHash } from 'node:crypto'
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import {
  Address,
  rpc,
  xdr,
  Networks,
  Asset,
  TransactionBuilder,
  BASE_FEE,
  Operation,
  Keypair,
  nativeToScVal,
  scValToNative,
} from '@stellar/stellar-sdk'
import { z } from 'zod'
import { StrKey } from '@stellar/stellar-sdk'

export const H = z.string().regex(/^[0-9a-f]{64}$/)
export const C = z.string().refine((v) => StrKey.isValidContract(v))
export const G = z.string().refine((v) => StrKey.isValidEd25519PublicKey(v))
export const UInt = z.string().regex(/^(0|[1-9][0-9]*)$/)
export const U64 = UInt.refine((v) => BigInt(v) < 1n << 64n)
export const Amount = UInt.refine((v) => BigInt(v) < 1n << 127n)
export const Ledger = z.number().int().positive().max(4294967295)
export const Tx = z.strictObject({
  hash: H,
  ledger: Ledger,
  order: z.number().int().nonnegative(),
  time: U64,
  source: G,
  status: z.literal('SUCCESS'),
  fee: UInt,
})
export const Vault = z.strictObject({ id: C, salt: H, user: G, deploy: Tx })
export const Deploy = z.strictObject({
  schema: z.literal(1),
  network: z.literal('testnet'),
  tag: z.literal('vault'),
  manager: C,
  managerSalt: H,
  token: C,
  admin: G,
  executor: G,
  recipient: G,
  minTimelock: z.literal('90'),
  wasm: z.strictObject({ manager: H, v1: H, v2: H }),
  uploads: z.strictObject({ manager: Tx, v1: Tx, v2: Tx }),
  create: Tx,
  publish: Tx,
  vaults: z.tuple([Vault, Vault, Vault]),
})
export const Triple = z.tuple([Amount, Amount, Amount])
export const Snapshot = z.strictObject({
  firstLedger: Ledger,
  lastLedger: Ledger,
  versions: z.tuple([z.int(), z.int(), z.int()]),
  balances: Triple,
  vaultSac: Triple,
  userSac: Triple,
  recipientSac: Amount,
})
export const Sim = z.strictObject({
  ledger: Ledger,
  error: z.string().min(1),
  source: G,
  contract: C,
  fn: z.enum(['sweep', 'propose', 'execute']),
  argsXdr: z.array(z.string().min(1)),
  diagnosticsXdr: z.array(z.string().min(1)),
})
export const Demo = z.strictObject({
  schema: z.literal(1),
  manager: C,
  amount: z.literal('1000000000'),
  deposits: z.tuple([Tx, Tx, Tx]),
  propose: Tx,
  exitC: Tx,
  execute: Tx,
  sweeps: z.tuple([Tx, Tx]),
  pending: z.strictObject({ new_hash: H, proposed_at: U64, execute_after: U64 }),
  rejected: z.strictObject({ missingSweep: Sim, nonAdmin: Sim, early: Sim, swap: Sim }),
  before: Snapshot,
  exited: Snapshot,
  upgraded: Snapshot,
  final: Snapshot,
})
const five = <T extends z.ZodType>(schema: T) => z.tuple([schema, schema, schema, schema, schema])
const versions = five(z.union([z.literal(1), z.literal(2)]))
const comparisonIds = { manager: C, fleetVaults: five(C), directVaults: five(C) }
export const Compare = z.strictObject({
  ...comparisonIds,
  schema: z.literal(1),
  network: z.literal('testnet'),
  tag: z.literal('vault'),
  token: C,
  admin: G,
  executor: G,
  minTimelock: UInt,
  wasm: z.strictObject({ manager: H, v1: H, v2: H, compareVault: H }),
  uploads: z.array(z.strictObject({ hash: H, tx: Tx })).max(4),
  managerSalt: H,
  fleetSalts: five(H),
  directSalts: five(H),
  createManager: Tx,
  publish: Tx,
  deployFleet: five(Tx),
  createDirect: five(Tx),
  fleet: z.strictObject({
    propose: Tx,
    execute: Tx,
    fee: UInt,
    ledger: Ledger,
    versionsBefore: versions,
    versionsAfter: versions,
  }),
  direct: z.strictObject({
    upgrades: five(Tx),
    fees: five(UInt),
    feeTotal: UInt,
    ledgers: five(Ledger),
    firstLedger: Ledger,
    lastLedger: Ledger,
    versionsBefore: versions,
    versionsAfterEach: five(versions),
  }),
  timestamps: z.strictObject({ proposedAt: U64, executeAfter: U64, executedAt: U64 }),
  summary: z.strictObject({
    upgradeTxsFleet: z.literal(1),
    upgradeTxsDirect: z.literal(5),
    mixedLedgers: z.int().positive(),
  }),
})
export type Comparison = z.infer<typeof Compare>
export const Verify = z.strictObject({
  schema: z.literal(1),
  manager: C,
  network: z.literal('testnet'),
  checkedAt: z.iso.datetime(),
  ledger: Ledger,
  reference: H,
  txHashes: z.array(H).min(35).max(39),
  passed: z.literal(true),
  compare: z.strictObject({ ...comparisonIds, txHashes: z.array(H).min(19).max(23), passed: z.literal(true) }),
})
export async function checkFleet(
  server: Pick<rpc.Server, 'getLedgerEntries'>,
  manager: string,
  vaults: string[],
  managerHash: string,
  v2: string,
  direct?: { ids: string[]; hash: string },
) {
  const ids = direct?.ids ?? []
  if (
    vaults.length !== (direct ? 5 : 3) ||
    (direct && ids.length !== 5) ||
    new Set([manager, ...vaults, ...ids]).size !== 1 + vaults.length + ids.length
  )
    throw new Error('contract IDs')
  const key = (id: string, k: xdr.ScVal) =>
    xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({
        contract: new Address(id).toScAddress(),
        key: k,
        durability: xdr.ContractDataDurability.persistent,
      }),
    )
  const instance = (id: string) => key(id, xdr.ScVal.scvLedgerKeyContractInstance())
  const ref = key(manager, xdr.ScVal.scvExecutableTag('vault'))
  const keys = [instance(manager), ...vaults.map(instance), ref, ...ids.map(instance)]
  const { entries, latestLedger } = await server.getLedgerEntries(...keys)
  if (entries.length !== keys.length) throw new Error('missing ledger entry')
  function read(k: xdr.LedgerKey) {
    const row = entries.find((e) => e.key.equals(k))
    if (!row || row.val.type !== 'contractData') throw new Error('contractData')
    const d = row.val.contractData
    if (
      !key(Address.fromScAddress(d.contract).toString(), d.key).equals(k) ||
      d.durability.value !== xdr.ContractDataDurability.persistent.value
    )
      throw new Error('wrong data key')
    return d.val
  }
  function executable(id: string) {
    const v = read(instance(id))
    if (v.type !== 'scvContractInstance') throw new Error('instance')
    return v.instance.executable
  }
  const m = executable(manager)
  if (m.type !== 'contractExecutableWasm' || Buffer.from(m.wasmHash.value).toString('hex') !== managerHash)
    throw new Error('manager Wasm')
  for (const id of vaults) {
    const e = executable(id)
    if (e.type !== 'contractExecutableExternalRef') throw new Error(id)
    const r = e.externalRef
    if (Address.fromScAddress(r.executableOwner).toString() !== manager || r.tag.toStringStrict() !== 'vault')
      throw new Error(id)
  }
  for (const id of ids) {
    const e = executable(id)
    if (e.type !== 'contractExecutableWasm' || hex.parse(e.wasmHash.value) !== direct?.hash)
      throw Error('direct Wasm ' + id)
  }
  const h = read(ref)
  if (h.type !== 'scvBytes' || h.bytes.value.length !== 32 || Buffer.from(h.bytes.value).toString('hex') !== v2)
    throw new Error('ref hash')
  return {
    latestLedger,
    entries: entries.map((e) => ({
      key: e.key.toXdr('base64'),
      val: e.val.toXdr('base64'),
      ttl: e.liveUntilLedgerSeq,
    })),
  }
}
export type Deployment = z.infer<typeof Deploy>
export type Run = z.infer<typeof Demo>
export type Receipt = z.infer<typeof Tx>
export const server = new rpc.Server('https://soroban-testnet.stellar.org')
export const token = Asset.native().contractId(Networks.TESTNET)
export const addr = (id: string) => new Address(id).toScVal()
export const tag = xdr.ScVal.scvString('vault')
export const amount = nativeToScVal(1000000000n, { type: 'i128' })
export const bytes = (h: string) => xdr.ScVal.scvBytes(Buffer.from(H.parse(h), 'hex'))
export const salt = () => randomBytes(32).toString('hex')
export const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
export const link = (h: string) => 'https://stellar.expert/explorer/testnet/tx/' + H.parse(h)
export function xlm(n: string) {
  const s = UInt.parse(n).padStart(8, '0')
  return s.slice(0, -7) + '.' + s.slice(-7) + ' XLM'
}
export async function network() {
  const n = await server.getNetwork()
  assert.equal(n.passphrase, Networks.TESTNET)
  assert(Number(n.protocolVersion) >= 28)
  console.log(n.passphrase, n.protocolVersion)
}
export function save(path: string, value: unknown) {
  mkdirSync(path.slice(0, path.lastIndexOf('/')), { recursive: true })
  const json = JSON.stringify(value, null, 2) + '\n'
  assert(!/S[A-Z2-7]{55}/.test(json), 'seed')
  writeFileSync(path + '.tmp', json)
  renameSync(path + '.tmp', path)
}
export const call = (contract: string, fn: string, args: xdr.ScVal[] = []) =>
  Operation.invokeContractFunction({ contract, function: fn, args })
export function create(
  admin: string,
  hash: string,
  s: string,
  constructorArgs: xdr.ScVal[] = [addr(admin), xdr.ScVal.scvU64(90n)],
) {
  return Operation.createCustomContract({
    address: new Address(admin),
    wasmHash: Buffer.from(hash, 'hex'),
    salt: Buffer.from(s, 'hex'),
    constructorArgs,
  })
}
async function simulate(source: string, op: xdr.Operation) {
  const account = await server.getAccount(source)
  const raw = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
    .addOperation(op)
    .setTimeout(60)
    .build()
  return { raw, sim: await server.simulateTransaction(raw) }
}
export function receipt(done: rpc.Api.GetSuccessfulTransactionResponse) {
  const e = done.envelopeXdr
  assert(e.type === 'envelopeTypeTx')
  const a = e.v1.tx.sourceAccount
  assert(a.type === 'keyTypeEd25519')
  return Tx.parse({
    source: StrKey.encodeEd25519PublicKey(a.ed25519.value),
    hash: done.txHash,
    status: done.status,
    ledger: done.ledger,
    time: String(done.createdAt),
    order: done.applicationOrder,
    fee: String(done.resultXdr.feeCharged),
  })
}
export async function send(k: Keypair, op: xdr.Operation) {
  const { raw, sim } = await simulate(k.publicKey(), op)
  if (rpc.Api.isSimulationError(sim)) throw Error(sim.error)
  assert(!rpc.Api.isSimulationRestore(sim) && sim.result, 'restore or missing result')
  for (const a of sim.result.auth) assert.equal(a.credentials.type, 'sorobanCredentialsSourceAccount')
  const tx = rpc.assembleTransaction(raw, sim).build()
  tx.sign(k)
  const hash = Buffer.from(tx.hash()).toString('hex')
  console.log('sending', hash)
  const sent = await server.sendTransaction(tx).catch(() => null)
  if (sent?.status === 'ERROR') throw Error(JSON.stringify(sent.errorResult?.toJson()))
  const done = await server.pollTransaction(hash, { attempts: 30 })
  if (done.status !== rpc.Api.GetTransactionStatus.SUCCESS) throw Error(hash + ' ' + done.status)
  const txData = receipt(done)
  assert.equal(txData.hash, hash)
  assert.equal(txData.source, k.publicKey())
  console.log(done.status, done.ledger)
  return { tx: txData, result: done.returnValue }
}
export async function readCall(
  source: string,
  id: string,
  fn: string,
  args: xdr.ScVal[] = [],
  ledgers?: number[],
): Promise<unknown> {
  const { sim } = await simulate(source, call(id, fn, args))
  if (rpc.Api.isSimulationError(sim)) throw Error(sim.error)
  assert(!rpc.Api.isSimulationRestore(sim) && sim.result, 'restore or missing result')
  ledgers?.push(sim.latestLedger)
  return scValToNative(sim.result.retval)
}
export const encode = (a: xdr.ScVal) => a.toXdr('base64')
export async function reject(source: string, contract: string, fn: string, args: xdr.ScVal[], pattern: RegExp) {
  const { sim } = await simulate(source, call(contract, fn, args))
  assert(rpc.Api.isSimulationError(sim))
  console.log(fn, sim.error.slice(0, 240))
  assert.match(sim.error, pattern)
  return Sim.parse({
    source,
    contract,
    fn,
    argsXdr: args.map(encode),
    error: sim.error,
    ledger: sim.latestLedger,
    diagnosticsXdr: sim.events.map((e) => e.toXdr('base64')),
  })
}
export async function snapshot(d: Deployment) {
  const seen: number[] = []
  const read = (id: string, fn: string, args: xdr.ScVal[] = []) => readCall(d.admin, id, fn, args, seen)
  const sac = async (id: string) => String(await read(token, 'balance', [addr(id)]))
  const versions = [],
    balances = [],
    vaultSac = [],
    userSac = []
  for (const { id, user } of d.vaults) {
    const [version, balance, held, owned] = await Promise.all([
      read(id, 'version'),
      read(id, 'balance', [addr(user)]),
      sac(id),
      sac(user),
    ])
    versions.push(version)
    balances.push(String(balance))
    vaultSac.push(held)
    userSac.push(owned)
  }
  const recipientSac = await sac(d.recipient)
  const s = Snapshot.parse({
    versions,
    balances,
    vaultSac,
    userSac,
    recipientSac,
    firstLedger: Math.min(...seen),
    lastLedger: Math.max(...seen),
  })
  console.log(s)
  return s
}
export const hex = z
  .instanceof(Uint8Array)
  .transform((b) => Buffer.from(b).toString('hex'))
  .pipe(H)
export const missing = /Error\(WasmVm, MissingValue\)/
export const code = (n: number) => new RegExp('Error\\(Contract, #' + n + '\\)')
export function referenceChanges(t: rpc.Api.GetSuccessfulTransactionResponse, manager: string) {
  return executableChanges(t, manager, xdr.ScVal.scvExecutableTag('vault'))
}
export function executableChanges(
  t: rpc.Api.GetSuccessfulTransactionResponse,
  id: string,
  key: xdr.ScVal = xdr.ScVal.scvLedgerKeyContractInstance(),
) {
  const meta = t.resultMetaXdr
  assert(meta.type === 'v4', t.txHash)
  const changes = []
  for (const c of meta.v4.operations.flatMap((o) => o.changes)) {
    const entry =
      c.type === 'ledgerEntryState'
        ? c.state
        : c.type === 'ledgerEntryUpdated'
          ? c.updated
          : c.type === 'ledgerEntryCreated'
            ? c.created
            : null
    if (entry?.data.type !== 'contractData') continue
    const d = entry.data.contractData
    if (!d.contract.equals(new Address(id).toScAddress()) || !d.key.equals(key)) continue
    assert.equal(d.durability.value, xdr.ContractDataDurability.persistent.value)
    if (key.type === 'scvLedgerKeyContractInstance') {
      assert(d.val.type === 'scvContractInstance')
      const e = d.val.instance.executable
      assert(e.type === 'contractExecutableWasm')
      changes.push([c.type, hex.parse(e.wasmHash.value)])
    } else {
      assert(d.val.type === 'scvBytes')
      changes.push([c.type, hex.parse(d.val.bytes.value)])
    }
  }
  return changes
}

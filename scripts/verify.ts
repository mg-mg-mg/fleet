import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import { StrKey, xdr, rpc } from '@stellar/stellar-sdk'
import { z } from 'zod'
import {
  Deploy,
  Demo,
  Compare,
  type Comparison,
  Verify,
  addr,
  bytes,
  amount,
  tag,
  create,
  code,
  call,
  encode,
  hex,
  missing,
  executableChanges,
  referenceChanges,
  receipt,
  save,
  server,
  network,
  token,
  checkFleet,
  snapshot,
  readCall,
  sha,
  type Deployment,
  type Run,
  type Receipt,
} from './lib'

export function transactions(d: Deployment, r: Run) {
  return [
    d.uploads.manager,
    d.uploads.v1,
    d.uploads.v2,
    d.create,
    d.publish,
    ...d.vaults.map((v) => v.deploy),
    ...r.deposits,
    r.propose,
    r.exitC,
    r.execute,
    ...r.sweeps,
  ]
}
function simulation(
  s: Run['rejected']['early'],
  source: string,
  contract: string,
  fn: string,
  args: xdr.ScVal[],
  n: number,
  from: number,
  until: number,
) {
  assert.deepEqual([s.source, s.contract, s.fn, s.argsXdr], [source, contract, fn, args.map(encode)])
  assert(s.ledger >= from && s.ledger < until, fn + ' simulation ledger')
  assert.match(s.error, n ? code(n) : missing)
  const diagnostics = s.diagnosticsXdr.map((v) => xdr.DiagnosticEvent.fromXdr(v, 'base64').toJson())
  const symbol = (symbol: string) => ({ symbol })
  const header = { in_successful_contract_call: false }
  const values = args.map((v) => v.toJson())
  const topics = [
    symbol('fn_call'),
    { bytes: Buffer.from(StrKey.decodeContract(contract)).toString('hex') },
    symbol(fn),
  ]
  assert.deepEqual(diagnostics[0], {
    ...header,
    event: {
      ext: 'v0',
      contract_id: null,
      type: 'diagnostic',
      body: { v0: { topics, data: args.length === 1 ? values[0] : { vec: values } } },
    },
  })
  const error = n ? { contract: n } : { wasm_vm: 'missing_value' }
  const data = n
    ? [{ string: 'failing with contract error' }, { u32: n }]
    : [{ string: 'trying to invoke non-existent contract function' }, symbol(fn)]
  assert(
    diagnostics.some((v) =>
      isDeepStrictEqual(v, {
        ...header,
        event: {
          ext: 'v0',
          contract_id: contract,
          type: 'diagnostic',
          body: { v0: { topics: [symbol('error'), { error }], data: { vec: data } } },
        },
      }),
    ),
    fn + ' diagnostic',
  )
}
export function comparisonTransactions(c: Comparison) {
  return [
    ...c.uploads.map((u) => u.tx),
    c.createManager,
    c.publish,
    ...c.deployFleet,
    ...c.createDirect,
    c.fleet.propose,
    c.fleet.execute,
    ...c.direct.upgrades,
  ]
}
function validateComparison(d: Deployment, c: Comparison) {
  const { direct, fleet, wasm, admin, executor, manager, fleetVaults, directVaults } = c
  assert.deepEqual([wasm.manager, wasm.v1, wasm.v2], [d.wasm.manager, d.wasm.v1, d.wasm.v2])
  assert.equal(new Set(Object.values(wasm)).size, 4)
  assert.equal(c.token, token)
  assert.equal(new Set([d.manager, ...d.vaults.map((v) => v.id), manager, ...fleetVaults, ...directVaults]).size, 15)
  assert.equal(new Set([d.admin, d.executor, d.recipient, ...d.vaults.map((v) => v.user), admin, executor]).size, 8)
  assert.equal(new Set([c.managerSalt, ...c.fleetSalts, ...c.directSalts]).size, 11)
  assert.equal(new Set(c.uploads.map((u) => u.hash)).size, c.uploads.length)
  for (const u of c.uploads) assert(Object.values(wasm).includes(u.hash))
  const tx = comparisonTransactions(c)
  for (const [i, t] of tx.entries()) {
    assert.equal(t.source, t.hash === fleet.execute.hash ? executor : admin)
    const prev = tx[i - 1]
    if (prev) assert(t.ledger > prev.ledger && BigInt(t.time) > BigInt(prev.time), t.hash + ' order')
  }
  const deadline = BigInt(fleet.propose.time) + BigInt(c.minTimelock)
  assert.deepEqual(c.timestamps, {
    proposedAt: fleet.propose.time,
    executeAfter: String(deadline),
    executedAt: fleet.execute.time,
  })
  assert(BigInt(fleet.execute.time) >= deadline)
  assert.equal(fleet.fee, fleet.execute.fee)
  assert.equal(fleet.ledger, fleet.execute.ledger)
  assert.deepEqual(
    direct.fees,
    direct.upgrades.map((t) => t.fee),
  )
  assert.equal(direct.feeTotal, String(direct.upgrades.reduce((sum, t) => sum + BigInt(t.fee), 0n)))
  assert.deepEqual(
    direct.ledgers,
    direct.upgrades.map((t) => t.ledger),
  )
  assert.equal(direct.firstLedger, direct.ledgers[0])
  assert.equal(direct.lastLedger, direct.ledgers[4])
  assert.equal(c.summary.mixedLedgers, direct.lastLedger - direct.firstLedger)
  assert.deepEqual(fleet.versionsBefore, [1, 1, 1, 1, 1])
  assert.deepEqual(direct.versionsBefore, fleet.versionsBefore)
  assert.deepEqual(fleet.versionsAfter, [2, 2, 2, 2, 2])
  direct.versionsAfterEach.forEach((step, i) =>
    assert.deepEqual(
      step,
      directVaults.map((_, j) => (j <= i ? 2 : 1)),
    ),
  )
  return tx
}
export function validate(d: Deployment, r: Run, c: Comparison) {
  const all = [...validateDemo(d, r), ...validateComparison(d, c)]
  assert.equal(new Set(all.map((t) => t.hash)).size, all.length)
  return all
}
function validateDemo(d: Deployment, r: Run) {
  assert(!/S[A-Z2-7]{55}/.test(JSON.stringify([d, r])), 'seed in evidence')
  const { manager, admin, executor, recipient, vaults, wasm } = d
  const [a, b, c] = vaults
  assert.equal(manager, r.manager)
  assert.equal(d.token, token)
  assert.equal(new Set([manager, ...vaults.map((v) => v.id)]).size, 4)
  assert.equal(new Set([admin, executor, recipient, ...vaults.map((v) => v.user)]).size, 6)
  assert.equal(new Set(vaults.map((v) => v.salt)).size, 3)
  assert.notEqual(wasm.v1, wasm.v2)
  const tx = transactions(d, r)
  assert.equal(new Set(tx.map((t) => t.hash)).size, 16)
  assert.deepEqual(
    tx.map((t) => t.source),
    [...Array<string>(8).fill(admin), a.user, b.user, c.user, admin, c.user, executor, a.user, b.user],
  )
  tx.forEach((t, i) => {
    const prev = tx[i - 1]
    if (prev)
      assert(
        (t.ledger > prev.ledger || (t.ledger === prev.ledger && t.order > prev.order)) &&
          BigInt(t.time) >= BigInt(prev.time),
        t.hash + ' order',
      )
  })
  const deadline = BigInt(r.propose.time) + 90n
  assert.deepEqual(r.pending, { new_hash: wasm.v2, proposed_at: r.propose.time, execute_after: String(deadline) })
  assert(BigInt(r.exitC.time) < deadline && deadline <= BigInt(r.execute.time), 'deadline')
  const { before, exited, upgraded, final, rejected, amount: D } = r
  function stage(s: Run['before'], version: number, balances: string[], start: number, end = Infinity) {
    assert(start <= s.firstLedger && s.firstLedger <= s.lastLedger && s.lastLedger < end, 'snapshot interval')
    assert.deepEqual(s.versions, [version, version, version])
    assert.deepEqual(s.balances, balances)
    assert.deepEqual(s.vaultSac, balances)
  }
  stage(before, 1, [D, D, D], r.deposits[2].ledger, r.propose.ledger)
  stage(exited, 1, [D, D, '0'], r.exitC.ledger, r.execute.ledger)
  stage(upgraded, 2, [D, D, '0'], r.execute.ledger, r.sweeps[0].ledger)
  stage(final, 2, ['0', '0', '0'], r.sweeps[1].ledger)
  const [ua, ub, uc] = before.userSac.map(BigInt)
  assert(ua !== undefined && ub !== undefined && uc !== undefined)
  const recovered = uc + BigInt(D) - BigInt(r.exitC.fee)
  assert.deepEqual(exited.userSac, [ua, ub, recovered].map(String))
  assert.deepEqual(upgraded.userSac, exited.userSac)
  assert.deepEqual(final.userSac, [ua - BigInt(r.sweeps[0].fee), ub - BigInt(r.sweeps[1].fee), recovered].map(String))
  assert.equal(before.recipientSac, exited.recipientSac)
  assert.equal(exited.recipientSac, upgraded.recipientSac)
  assert.equal(BigInt(final.recipientSac) - BigInt(before.recipientSac), 2n * BigInt(D))
  simulation(
    rejected.missingSweep,
    a.user,
    a.id,
    'sweep',
    [addr(a.user), addr(recipient)],
    0,
    before.lastLedger,
    r.propose.ledger,
  )
  simulation(
    rejected.nonAdmin,
    a.user,
    manager,
    'propose',
    [addr(a.user), tag, bytes(wasm.v2)],
    1,
    before.lastLedger,
    r.propose.ledger,
  )
  simulation(rejected.early, admin, manager, 'execute', [tag], 6, r.propose.ledger, r.exitC.ledger)
  simulation(
    rejected.swap,
    admin,
    manager,
    'propose',
    [addr(admin), tag, bytes(wasm.v1)],
    4,
    r.propose.ledger,
    r.exitC.ledger,
  )
  return tx
}
type Done = rpc.Api.GetSuccessfulTransactionResponse
function host(op: xdr.Operation) {
  assert.equal(op.sourceAccount, null)
  assert(op.body.type === 'invokeHostFunction')
  return op.body.invokeHostFunctionOp.hostFunction
}
export function checkCall(actual: xdr.Operation, expected: xdr.Operation) {
  assert.equal(host(actual).toXdr('base64'), host(expected).toXdr('base64'), 'host function or arguments')
}
function event(t: Done, id: string, topics: unknown[], data: unknown) {
  const expected = { ext: 'v0', type: 'contract', contract_id: id, body: { v0: { topics, data } } }
  const events = t.events.contractEventsXdr.flat().map((e) => e.toJson())
  assert(
    events.some((e) => isDeepStrictEqual(e, expected)),
    JSON.stringify({ hash: t.txHash, expected, events }),
  )
}
function fields(values: Record<string, unknown>) {
  return {
    map: Object.keys(values)
      .sort()
      .map((symbol) => ({ key: { symbol }, val: values[symbol] })),
  }
}
async function confirm(t: Receipt, expected: xdr.Operation | string, result: xdr.ScVal = xdr.ScVal.scvVoid()) {
  console.log(t.ledger, t.hash)
  const done = await server.getTransaction(t.hash)
  assert(done.status === rpc.Api.GetTransactionStatus.SUCCESS, t.hash + ' ' + done.status)
  assert.deepEqual(receipt(done), t)
  const e = done.envelopeXdr
  assert(e.type === 'envelopeTypeTx')
  const ops = e.v1.tx.operations
  assert(ops.length === 1 && ops[0])
  if (typeof expected === 'string') {
    const h = host(ops[0])
    assert(h.type === 'hostFunctionTypeUploadContractWasm')
    assert.equal(sha(h.wasm), expected)
  } else checkCall(ops[0], expected)
  assert(done.returnValue?.equals(result), t.hash + ' return value')
  return done
}
async function proofs(d: Deployment, r: Run) {
  const { manager: m, wasm: w, admin, vaults, recipient } = d
  const [a, b, c] = vaults
  for (const name of ['manager', 'v1', 'v2'] as const) await confirm(d.uploads[name], w[name], bytes(w[name]))
  await confirm(d.create, create(admin, w.manager, d.managerSalt), addr(m))
  const published = await confirm(d.publish, call(m, 'publish_initial', [addr(admin), tag, bytes(w.v1)]))
  function managerEvent(t: Done, symbol: string, values: Record<string, unknown>) {
    event(t, m, [{ symbol }, { string: d.tag }], fields(values))
  }
  managerEvent(published, 'published', { version: { u32: 1 }, wasm_hash: { bytes: w.v1 } })
  assert.deepEqual(referenceChanges(published, m), [['ledgerEntryCreated', w.v1]])
  for (const v of vaults) {
    const t = await confirm(v.deploy, call(m, 'deploy', [tag, bytes(v.salt), addr(token)]), addr(v.id))
    managerEvent(t, 'deployed', { address: { address: v.id }, salt: { bytes: v.salt }, token: { address: token } })
  }
  async function transfer(t: Receipt, v: typeof a, fn: 'deposit' | 'withdraw' | 'sweep') {
    const args = [addr(v.user), fn === 'sweep' ? addr(recipient) : amount]
    const done = await confirm(t, call(v.id, fn, args))
    const from = fn === 'deposit' ? v.user : v.id
    const to = fn === 'deposit' ? v.id : fn === 'withdraw' ? v.user : recipient
    event(done, token, [{ symbol: 'transfer' }, { address: from }, { address: to }, { string: 'native' }], {
      i128: r.amount,
    })
    const symbol = { deposit: 'deposited', withdraw: 'withdrawn', sweep: 'swept' }[fn]
    event(
      done,
      v.id,
      [{ symbol }, { address: v.user }, ...(fn === 'sweep' ? [{ address: to }] : [])],
      fields({ amount: { i128: r.amount } }),
    )
  }
  for (const i of [0, 1, 2] as const) await transfer(r.deposits[i], vaults[i], 'deposit')
  const proposed = await confirm(r.propose, call(m, 'propose', [addr(admin), tag, bytes(w.v2)]))
  managerEvent(proposed, 'proposed', {
    new_hash: { bytes: w.v2 },
    proposed_at: { u64: r.pending.proposed_at },
    execute_after: { u64: r.pending.execute_after },
  })
  await transfer(r.exitC, c, 'withdraw')
  const executed = await confirm(r.execute, call(m, 'execute', [tag]))
  managerEvent(executed, 'executed', {
    from_hash: { bytes: w.v1 },
    to_hash: { bytes: w.v2 },
    ledger: { u32: r.execute.ledger },
    timestamp: { u64: r.execute.time },
    version: { u32: 2 },
  })
  assert.deepEqual(referenceChanges(executed, m), [
    ['ledgerEntryState', w.v1],
    ['ledgerEntryUpdated', w.v2],
  ])
  await transfer(r.sweeps[0], a, 'sweep')
  await transfer(r.sweeps[1], b, 'sweep')
}
async function managerState(d: Deployment | Comparison, execute: Receipt) {
  const { manager: m, admin, wasm: w } = d
  const view = (fn: string) => readCall(admin, m, fn, [tag])
  assert.equal(await readCall(admin, m, 'admin'), admin)
  assert.equal(await readCall(admin, m, 'min_timelock'), 'minTimelock' in d ? BigInt(d.minTimelock) : 90n)
  assert.equal(await view('proposal'), null)
  assert.equal(hex.parse(await view('current_hash')), w.v2)
  assert.deepEqual(z.strictObject({ current_hash: hex, version: z.number() }).parse(await view('tag_state')), {
    current_hash: w.v2,
    version: 2,
  })
  const records = z
    .array(z.strictObject({ from_hash: hex, to_hash: hex, timestamp: z.bigint(), ledger: z.number() }))
    .parse(await view('history'))
  assert.deepEqual(records, [
    { from_hash: '0'.repeat(64), to_hash: w.v1, ledger: d.publish.ledger, timestamp: BigInt(d.publish.time) },
    { from_hash: w.v1, to_hash: w.v2, ledger: execute.ledger, timestamp: BigInt(execute.time) },
  ])
  return z
    .array(z.strictObject({ address: z.string(), tag: z.string(), salt: hex }))
    .parse(await readCall(admin, m, 'instances'))
}
async function verifyComparison(c: Comparison) {
  const { admin, manager: m, wasm: w, fleet, direct, fleetVaults, directVaults } = c
  for (const u of c.uploads) await confirm(u.tx, u.hash, bytes(u.hash))
  await confirm(
    c.createManager,
    create(admin, w.manager, c.managerSalt, [addr(admin), xdr.ScVal.scvU64(BigInt(c.minTimelock))]),
    addr(m),
  )
  const published = await confirm(c.publish, call(m, 'publish_initial', [addr(admin), tag, bytes(w.v1)]))
  assert.deepEqual(referenceChanges(published, m), [['ledgerEntryCreated', w.v1]])
  const indices = [0, 1, 2, 3, 4] as const
  for (const i of indices)
    await confirm(c.deployFleet[i], call(m, 'deploy', [tag, bytes(c.fleetSalts[i]), addr(token)]), addr(fleetVaults[i]))
  for (const i of indices)
    await confirm(
      c.createDirect[i],
      create(admin, w.compareVault, c.directSalts[i], [addr(token), addr(admin)]),
      addr(directVaults[i]),
    )
  const proposed = await confirm(fleet.propose, call(m, 'propose', [addr(admin), tag, bytes(w.v2)]))
  event(
    proposed,
    m,
    [{ symbol: 'proposed' }, { string: c.tag }],
    fields({
      new_hash: { bytes: w.v2 },
      proposed_at: { u64: c.timestamps.proposedAt },
      execute_after: { u64: c.timestamps.executeAfter },
    }),
  )
  const executed = await confirm(fleet.execute, call(m, 'execute', [tag]))
  assert.deepEqual(referenceChanges(executed, m), [
    ['ledgerEntryState', w.v1],
    ['ledgerEntryUpdated', w.v2],
  ])
  for (const i of indices) {
    const id = directVaults[i]
    const done = await confirm(direct.upgrades[i], call(id, 'upgrade', [addr(admin), bytes(w.v2)]))
    assert.deepEqual(executableChanges(done, id), [
      ['ledgerEntryState', w.compareVault],
      ['ledgerEntryUpdated', w.v2],
    ])
    event(done, id, [{ symbol: 'upgraded' }], fields({ new_hash: { bytes: w.v2 } }))
  }
  const rows = await managerState(c, fleet.execute)
  assert.equal(rows.length, 5)
  for (const i of indices)
    assert(rows.some((row) => row.address === fleetVaults[i] && row.tag === c.tag && row.salt === c.fleetSalts[i]))
  for (const id of [...fleetVaults, ...directVaults]) {
    assert.equal(await readCall(admin, id, 'version'), 2, id)
    assert.equal(await readCall(admin, id, 'token'), token, id)
  }
  return checkFleet(server, m, fleetVaults, w.manager, w.v2, { ids: directVaults, hash: w.v2 })
}
export async function verify(d: Deployment, r: Run, c: Comparison) {
  const tx = validate(d, r, c)
  await network()
  await proofs(d, r)
  const { manager: m, admin, vaults, wasm: w } = d
  const fleet = () =>
    checkFleet(
      server,
      m,
      vaults.map((v) => v.id),
      w.manager,
      w.v2,
    )
  await fleet()
  const rows = await managerState(d, r.execute)
  for (const v of vaults) {
    assert(
      rows.some((i) => i.address === v.id && i.tag === d.tag && i.salt === v.salt),
      v.id,
    )
    assert.equal(await readCall(admin, v.id, 'token'), token)
  }
  console.log('extra instances', rows.length - 3)
  const live = await snapshot(d)
  for (const field of ['versions', 'balances', 'vaultSac', 'userSac', 'recipientSac'] as const)
    assert.deepEqual(live[field], r.final[field], field)
  assert(live.firstLedger >= r.final.lastLedger)
  await verifyComparison(c)
  await managerState(d, r.execute)
  const { latestLedger } = await fleet()
  console.table(tx.map(({ hash, ledger, status }) => ({ hash, ledger, status })))
  const compare = {
    manager: c.manager,
    fleetVaults: c.fleetVaults,
    directVaults: c.directVaults,
    txHashes: comparisonTransactions(c).map((t) => t.hash),
    passed: true,
  }
  const result = Verify.parse({
    compare,
    schema: 1,
    network: 'testnet',
    manager: m,
    checkedAt: new Date().toISOString(),
    ledger: latestLedger,
    reference: w.v2,
    txHashes: tx.map((t) => t.hash),
    passed: true,
  })
  console.log(
    'PASS',
    tx.length,
    'transactions (16 demo +',
    compare.txHashes.length,
    'comparison), 4 recorded simulations, Fleet 1 vs direct 5, mixed ledgers',
    c.summary.mixedLedgers,
  )
  return result
}
if (import.meta.main) {
  const d = Deploy.parse(await Bun.file('evidence/deploy.json').json())
  const r = Demo.parse(await Bun.file('evidence/demo.json').json())
  const c = Compare.parse(await Bun.file('evidence/compare.json').json())
  save('evidence/verify.json', await verify(d, r, c))
}

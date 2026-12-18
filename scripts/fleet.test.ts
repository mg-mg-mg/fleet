import { test, expect } from 'bun:test'
import { Address, xdr } from '@stellar/stellar-sdk'
import {
  Deploy,
  Demo,
  Compare,
  type Comparison,
  Verify,
  call,
  tag,
  bytes,
  checkFleet,
  salt,
  H,
  xlm,
  link,
  type Run,
} from './lib'
import { validate, checkCall, comparisonTransactions } from './verify'

const d = Deploy.parse(await Bun.file('evidence/deploy.json').json())
const r = Demo.parse(await Bun.file('evidence/demo.json').json())
const c = Compare.parse(await Bun.file('evidence/compare.json').json())
test('strict public receipts', async () => {
  const tx = validate(d, r, c)
  expect(tx.length).toBe(16 + 19 + c.uploads.length)
  expect(tx.slice(16)).toEqual(comparisonTransactions(c))
  const v = Verify.parse(await Bun.file('evidence/verify.json').json())
  expect(v.txHashes).toEqual(tx.map((t) => t.hash))
  expect(v.manager).toBe(d.manager)
  expect(v.compare).toEqual({
    manager: c.manager,
    fleetVaults: c.fleetVaults,
    directVaults: c.directVaults,
    txHashes: comparisonTransactions(c).map((t) => t.hash),
    passed: true,
  })
  expect(Deploy.safeParse({ ...d, extra: 1 }).success).toBe(false)
  expect(Demo.safeParse({ ...r, amount: 1e9 }).success).toBe(false)
  expect(H.safeParse(d.wasm.v1.slice(1)).success).toBe(false)
})
test('salt, XLM and explorer', () => {
  expect(salt()).toMatch(/^[a-f0-9]{64}$/)
  expect(xlm('1')).toBe('0.0000001 XLM')
  expect(xlm(r.amount)).toBe('100.0000000 XLM')
  expect(link(r.execute.hash)).toBe('https://stellar.expert/explorer/testnet/tx/' + r.execute.hash)
})
function tamper(name: string, change: (x: Run) => void) {
  test(name, () => {
    const x = structuredClone(r)
    change(x)
    expect(() => validate(d, x, c)).toThrow()
  })
}
tamper('duplicate hash', (x) => (x.execute.hash = x.propose.hash))
tamper('early execution', (x) => (x.execute.time = x.exitC.time))
tamper('wrong source', (x) => (x.execute.source = d.admin))
tamper('C fee', (x) => (x.exitC.fee = '0'))
tamper('lost funds', (x) => (x.upgraded.vaultSac[0] = '0'))
tamper('rejection arguments', (x) => (x.rejected.swap.argsXdr = []))
tamper('diagnostics', (x) => (x.rejected.early.diagnosticsXdr = x.rejected.swap.diagnosticsXdr))
tamper('seed', (x) => (x.rejected.early.error += 'S' + 'A'.repeat(55)))
function tamperCompare(name: string, change: (x: Comparison) => void) {
  test('comparison ' + name, () => {
    const x = structuredClone(c)
    change(x)
    expect(() => validate(d, r, x)).toThrow()
  })
}
tamperCompare('duplicate across deployments', (x) => (x.publish.hash = d.publish.hash))
tamperCompare('direct fee total', (x) => (x.direct.feeTotal = '0'))
tamperCompare('shared fee', (x) => (x.fleet.fee = '0'))
tamperCompare('mixed interval', (x) => x.summary.mixedLedgers++)
tamperCompare('wrong order', (x) => (x.direct.versionsAfterEach[0] = [1, 2, 1, 1, 1]))
tamperCompare('missing switch', (x) => (x.fleet.versionsAfter[4] = 1))
tamperCompare('wrong executor', (x) => (x.fleet.execute.source = x.admin))
tamperCompare('deadline', (x) => (x.timestamps.executeAfter = x.timestamps.proposedAt))
tamperCompare('overlapping contracts', (x) => (x.directVaults[0] = x.fleetVaults[0]))
test('unrelated call', () => {
  const op = call(d.manager, 'execute', [tag])
  checkCall(op, op)
  expect(() => checkCall(op, call(d.manager, 'cancel', [tag]))).toThrow()
})
async function ledger(change = '', comparison = false) {
  const { manager, wasm, vaults } = d
  const ref = comparison ? 6 : 4
  const getLedgerEntries = async (...keys: xdr.LedgerKey[]) => {
    const entries = keys.map((key, i) => {
      if (key.type !== 'contractData') throw Error('fixture')
      const data = key.contractData
      const executable =
        i > ref && change !== 'external'
          ? xdr.ContractExecutable.contractExecutableWasm(
              Buffer.from(change === 'directHash' ? wasm.v1 : wasm.v2, 'hex'),
            )
          : i === 0
            ? xdr.ContractExecutable.contractExecutableWasm(Buffer.from(wasm.manager, 'hex'))
            : xdr.ContractExecutable.contractExecutableExternalRef(
                new xdr.ContractExecutableExternalRef({
                  executableOwner: new Address(change === 'owner' ? vaults[0].id : manager).toScAddress(),
                  tag: change === 'tag' ? 'other' : 'vault',
                }),
              )
      const val =
        i === ref
          ? bytes(change === 'hash' ? wasm.v1 : wasm.v2)
          : xdr.ScVal.scvContractInstance(new xdr.ScContractInstance({ executable, storage: null }))
      const slot = i === ref && change === 'key' ? tag : data.key
      return {
        key,
        val: xdr.LedgerEntryData.contractData(
          new xdr.ContractDataEntry({
            ext: xdr.ExtensionPoint.v0(),
            contract: data.contract,
            durability: data.durability,
            key: slot,
            val,
          }),
        ),
      }
    })
    if (change === 'missing') entries.pop()
    return { latestLedger: 1, entries: entries.reverse() }
  }
  return checkFleet(
    { getLedgerEntries },
    manager,
    comparison ? c.fleetVaults : vaults.map((v) => v.id),
    wasm.manager,
    wasm.v2,
    comparison ? { ids: c.directVaults, hash: wasm.v2 } : undefined,
  )
}
test('out of order ledger entries', async () => {
  expect((await ledger()).entries.length).toBe(5)
})
for (const change of ['owner', 'tag', 'key', 'hash', 'missing'])
  test('reject ledger ' + change, async () => {
    await expect(ledger(change)).rejects.toThrow()
  })
test('five shared and five direct instances', async () => {
  expect((await ledger('', true)).entries.length).toBe(12)
  await expect(ledger('external', true)).rejects.toThrow()
  await expect(ledger('directHash', true)).rejects.toThrow()
})
test('only two manager reference writes', async () => {
  const files = Array.from(new Bun.Glob('contracts/manager/src/**/*.rs').scanSync('.'))
  const src = (await Promise.all(files.map((f) => Bun.file(f).text()))).join('').replace(/\s/g, '')
  expect(src.match(/executable_refs\(\)/g)).toHaveLength(3)
  expect(src.match(/executable_refs\(\)\.set/g)).toHaveLength(2)
  const body = (fn: string) => src.split('pubfn' + fn + '(')[1]?.split('pubfn')[0]
  expect(body('publish_initial')).toContain('env.executable_refs().has(&tag)')
  expect(body('publish_initial')).toContain('env.executable_refs().set(&tag,&wasm_hash)')
  expect(body('execute')).toContain('env.executable_refs().set(&tag,&pending.new_hash)')
  expect(src).not.toContain('update_current_contract')
})
test('web snapshot equals public evidence', async () => {
  const web: unknown = await Bun.file('web/evidence.json').json()
  const expected = {
    deploy: await Bun.file('evidence/deploy.json').json(),
    demo: await Bun.file('evidence/demo.json').json(),
    verify: await Bun.file('evidence/verify.json').json(),
    compare: await Bun.file('evidence/compare.json').json(),
  }
  expect(web).toEqual(expected)
})
test('timelocks are enforced in the recorded runs', () => {
  expect(Number(r.execute.time) - Number(r.pending.proposed_at)).toBeGreaterThanOrEqual(90)
  expect(Number(r.exitC.time)).toBeLessThan(Number(r.pending.execute_after))
  expect(Number(c.timestamps.executedAt) - Number(c.timestamps.proposedAt)).toBeGreaterThanOrEqual(30)
  expect(c.summary.mixedLedgers).toBeGreaterThan(0)
})
test('no public seeds', async () => {
  expect((await Bun.file('.gitignore').text()).split('\n')).toContain('var/')
  for (const file of new Bun.Glob('**/*').scanSync({ dot: true, onlyFiles: true })) {
    if (/^(var|target|node_modules|\.git)\//.test(file) || file.includes('/test_snapshots/')) continue
    expect((await Bun.file(file).text()).match(/S[A-Z2-7]{55}/) ? file : null).toBeNull()
  }
})

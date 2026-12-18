import assert from 'node:assert/strict'
import {z} from 'zod'
import {deploy,keys} from './deploy'
import {addr,amount,bytes,call,checkFleet,code,Demo,Deploy,hex,missing,network,readCall,reject,save,send,server,snapshot,tag,token} from './lib'

await network()
const file=Bun.file('var/deploy.json')
const d=process.argv.includes('--fresh')||!await file.exists()?await deploy():Deploy.parse(await file.json())
const k=await keys(false)
const {admin,manager,wasm,recipient,vaults}=d
const [a,b,c]=vaults
assert.deepEqual(Object.values(k).map(x=>x.publicKey()),[admin,a.user,b.user,c.user,d.executor,recipient])
assert.equal(d.token,token)
const fleet=(h:string)=>checkFleet(server,manager,vaults.map(v=>v.id),wasm.manager,h)
const view=(fn:string)=>readCall(admin,manager,fn,[tag])
assert.equal(hex.parse(await view('current_hash')),wasm.v1,'consumed; use --fresh')
assert.equal(await view('proposal'),null)
assert.equal(z.array(z.unknown()).parse(await view('history')).length,1)
await fleet(wasm.v1)
const initial=await snapshot(d)
assert.deepEqual(initial.versions,[1,1,1])
assert.deepEqual(initial.balances,['0','0','0'],'use --fresh')
assert.deepEqual(initial.vaultSac,initial.balances)
const deposits=[]
for(const [v,key] of [[a,k.a],[b,k.b],[c,k.c]] as const){
 deposits.push((await send(key,call(v.id,'deposit',[addr(v.user),amount]))).tx)
 save('var/deposits.json',deposits)
}
const before=await snapshot(d)
const D='1000000000'
assert.deepEqual(before.versions,[1,1,1])
assert.deepEqual(before.balances,[D,D,D])
assert.deepEqual(before.vaultSac,before.balances)
const missingSweep=await reject(a.user,a.id,'sweep',[addr(a.user),addr(recipient)],missing)
const nonAdmin=await reject(a.user,manager,'propose',[addr(a.user),tag,bytes(wasm.v2)],code(1))
const propose=(await send(k.admin,call(manager,'propose',[addr(admin),tag,bytes(wasm.v2)]))).tx
const early=await reject(admin,manager,'execute',[tag],code(6))
const swap=await reject(admin,manager,'propose',[addr(admin),tag,bytes(wasm.v1)],code(4))
const pending={new_hash:wasm.v2,proposed_at:propose.time,execute_after:String(BigInt(propose.time)+90n)}
const readPending=async()=>z.strictObject({new_hash:hex,proposed_at:z.bigint().transform(String),execute_after:z.bigint().transform(String)}).parse(await view('proposal'))
assert.deepEqual(await readPending(),pending)
save('var/pending.json',await fleet(wasm.v1))
const exitC=(await send(k.c,call(c.id,'withdraw',[addr(c.user),amount]))).tx
const deadline=BigInt(pending.execute_after)
assert(BigInt(exitC.time)<deadline,'exit too late; use --fresh')
const exited=await snapshot(d)
assert.deepEqual(exited.balances,[D,D,'0'])
assert.deepEqual(exited.vaultSac,exited.balances)
assert.equal(BigInt(exited.userSac[2])-BigInt(before.userSac[2]),BigInt(D)-BigInt(exitC.fee))
const partial={schema:1,manager,amount:D,deposits,propose,pending,exitC,before,exited,rejected:{missingSweep,nonAdmin,early,swap}}
save('var/exit.json',partial)
const timeout=Date.now()+150000
while(true){
assert(Date.now()<timeout,'ledger timeout')
assert.deepEqual(await readPending(),pending)
const left=deadline-BigInt((await server.getLatestLedger()).closeTime)
console.log('seconds to deadline',left)
if(left<=0n)break
await Bun.sleep(4000)
}
const execute=(await send(k.executor,call(manager,'execute',[tag]))).tx
assert(BigInt(execute.time)>=deadline)
save('var/v2.json',await fleet(wasm.v2))
const upgraded=await snapshot(d)
assert.deepEqual(upgraded.versions,[2,2,2])
assert.deepEqual(upgraded.balances,exited.balances)
assert.deepEqual(upgraded.vaultSac,exited.vaultSac)
const sweeps=[]
for(const [v,key] of [[a,k.a],[b,k.b]] as const){
 sweeps.push((await send(key,call(v.id,'sweep',[addr(v.user),addr(recipient)]))).tx)
}
const final=await snapshot(d)
assert.equal(BigInt(final.recipientSac)-BigInt(before.recipientSac),2n*BigInt(D))
assert.deepEqual(final.balances,['0','0','0'])
assert.deepEqual(final.vaultSac,final.balances)
const run=Demo.parse({...partial,execute,upgraded,sweeps,final})
save('var/demo.json',run)
if(!process.argv.includes('--spike')){
save('evidence/deploy.json',d)
save('evidence/demo.json',run)
}
console.log('PASS',manager,execute)

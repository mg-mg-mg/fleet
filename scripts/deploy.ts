import assert from 'node:assert/strict'
import {mkdirSync,writeFileSync,unlinkSync,existsSync} from 'node:fs'
import {Keypair,Operation,Address} from '@stellar/stellar-sdk'
import {z} from 'zod'
import {Deploy,addr,bytes,call,checkFleet,create,network,readCall,salt,save,send,server,sha,tag,token} from './lib'

const roles=['admin','a','b','c','executor','recipient']
const path='var/keys.json'
export async function keys(fresh:boolean){
if(fresh){
mkdirSync('var',{recursive:true,mode:0o700})
if(existsSync(path))unlinkSync(path)
writeFileSync(path,JSON.stringify(Object.fromEntries(roles.map(r=>[r,Keypair.random().secret()]))),{mode:0o600,flag:'wx'})
}
const secret=z.string().transform(s=>Keypair.fromSecret(s))
return z.strictObject({admin:secret,a:secret,b:secret,c:secret,executor:secret,recipient:secret}).parse(await Bun.file(path).json())
}
export async function fundWithFriendbot(pub:string){
const r=await fetch('https://friendbot.stellar.org?addr='+pub)
if(!r.ok)throw Error(r.status+' '+await r.text())
for(let i=0;i<12;i++){
if(await server.getAccount(pub).catch(()=>null)){console.log('funded',pub);return}
await Bun.sleep(1000)
}
throw Error('unfunded '+pub)
}
export async function upload(k:Keypair,name:string){
const wasm=await Bun.file('target/wasm32v1-none/release/fleet_'+name+'.wasm').bytes()
const hash=sha(wasm)
console.log(name,hash)
const {result,tx}=await send(k,Operation.uploadContractWasm({wasm}))
assert(result?.equals(bytes(hash)))
return {hash,tx}
}
export async function deploy(){
await network()
const k=await keys(true)
for(const key of Object.values(k))await fundWithFriendbot(key.publicKey())
const admin=k.admin.publicKey()
const m=await upload(k.admin,'manager')
const v1=await upload(k.admin,'vault_v1')
const v2=await upload(k.admin,'vault_v2')
const managerSalt=salt()
const created=await send(k.admin,create(admin,m.hash,managerSalt))
assert(created.result?.type==='scvAddress')
const manager=Address.fromScVal(created.result).toString()
console.log('manager',manager)
const publish=await send(k.admin,call(manager,'publish_initial',[addr(admin),tag,bytes(v1.hash)]))
const vaults=[]
for(const u of [k.a,k.b,k.c]){
const s=salt()
const {tx,result}=await send(k.admin,call(manager,'deploy',[tag,bytes(s),addr(token)]))
assert(result?.type==='scvAddress')
const id=Address.fromScVal(result).toString()
console.log('vault',id)
assert.equal(await readCall(admin,id,'token'),token)
assert.equal(await readCall(admin,id,'version'),1)
vaults.push({id,user:u.publicKey(),deploy:tx,salt:s})
}
save('var/v1.json',await checkFleet(server,manager,vaults.map(v=>v.id),m.hash,v1.hash))
const d=Deploy.parse({schema:1,network:'testnet',tag:'vault',manager,managerSalt,token,admin,executor:k.executor.publicKey(),recipient:k.recipient.publicKey(),minTimelock:'90',wasm:{manager:m.hash,v1:v1.hash,v2:v2.hash},uploads:{manager:m.tx,v1:v1.tx,v2:v2.tx},create:created.tx,publish:publish.tx,vaults})
save('var/deploy.json',d)
return d
}
if(import.meta.main) save('evidence/deploy.json',await deploy())

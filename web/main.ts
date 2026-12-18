import evidence from './evidence.json'
import type {Receipt} from '../scripts/lib'

const {deploy:d,demo:r,verify:v}=evidence
const get=(id:string)=>{
 const el=document.getElementById(id)
 if(!el)throw Error(id)
 return el
}
const short=(s:string)=>s.slice(0,6)+'…'+s.slice(-5)
function node(tag:string,text:string){
 const el=document.createElement(tag)
 el.textContent=text
 return el
}
function idLabel(id:string){
 const code=node('code',short(id))
 code.title=id
 return code
}
type Tx=Pick<Receipt,'hash'|'ledger'>
function link(t:Tx){
 const a=document.createElement('a')
 a.textContent=short(t.hash)+' ↗'
 a.title=t.hash
 a.href='https://stellar.expert/explorer/testnet/tx/'+t.hash
 a.target='_blank'
 a.rel='noopener noreferrer'
 return a
}
const labels=['A','B','C']
const states={before:r.before,exited:r.exited,upgraded:r.upgraded,final:r.final}
function xlm(s:string){
 const n=BigInt(s)
 if(n%10000000n)throw Error('Expected whole XLM')
 return String(n/10000000n)
}
const stages=[
 {at:0,label:'Deposits',snap:r.before,tx:r.deposits[2],text:'A, B and C each deposited 100 XLM into a separate V1 vault.'},
 {at:5,label:'V2 proposed',snap:r.before,tx:r.propose,text:'V2 '+short(r.pending.new_hash)+' locked until '+new Date(Number(r.pending.execute_after)*1000).toISOString().slice(11,19)+' UTC. Early execution failed (#6).'},
 {at:10,label:'C exits',snap:r.exited,tx:r.exitC,text:'C withdrew all 100 XLM under V1. A and B stayed in the fleet.'},
 {at:17,label:'One upgrade',snap:r.upgraded,tx:r.execute,text:'One neutral executor switched all three vaults to V2. A and B retained 100 XLM each.'},
 {at:25,label:'V2 sweeps',snap:r.final,tx:r.sweeps[1],text:'A and B swept 200 XLM to the recipient. All three vaults now run V2.'},
]
const cards=d.vaults.map((vault,i)=>{
 const row=node('div','')
 row.className='vault'
 const name=node('div','')
 name.append(node('strong','Vault '+labels[i]),idLabel(vault.id))
 const amount=node('span','')
 const version=node('b','')
 row.append(name,amount,version)
 get('vaults').append(row)
 return {amount,version}
})
get('manager').append(idLabel(d.manager))
get('badge').textContent=v.passed?'✓ Verified from chain (no keys)':'Unverified'
get('checked').textContent='Snapshot · '+v.checkedAt.slice(0,19).replace('T',' ')+' UTC · Ledger '+v.ledger
get('delay').textContent='Execution followed the proposal by '+(Number(r.execute.time)-Number(r.pending.proposed_at))+' seconds.'

const play=get('play')
let timer: ReturnType<typeof setTimeout>|undefined
function stop(){
 clearTimeout(timer)
 timer=undefined
 play.textContent='▶ Replay 30s'
}
const tabs=stages.map((s,i)=>{
 const button=document.createElement('button')
 button.type='button'
 button.append(node('small',s.at+'–'+(stages[i+1]?.at??30)+'s'),node('strong',s.label))
 button.onclick=()=>{stop();show(i)}
 get('steps').append(button)
 return button
})
function show(i:number){
 const stage=stages[i]
 if(!stage||!stage.tx)return
 const {snap,tx}=stage
 cards.forEach(({amount,version},j)=>{
 amount.textContent=xlm(snap.balances[j]??'')+' XLM'
 version.textContent='V'+snap.versions[j]
 })
 const current=snap.versions[0]===1?d.wasm.v1:d.wasm.v2
 get('hash').replaceChildren(idLabel(current))
 get('state').textContent=stage.label+' · V'+snap.versions[0]
 get('ledger').textContent='Ledger '+tx.ledger
 get('detail').textContent=stage.text
 get('tx').replaceChildren(link(tx))
 tabs.forEach((el,j)=>el.setAttribute('aria-pressed',String(i===j)))
}
function replay(i:number){
 const step=stages[i]
 if(!step){stop();return}
 show(i)
 play.textContent='■ Stop replay'
 timer=setTimeout(()=>replay(i+1),1000*((stages[i+1]?.at??30)-step.at))
}
play.onclick=()=>timer===undefined?replay(0):stop()
show(3)

for(const [name,s] of Object.entries(states)){
 const row=document.createElement('tr')
 row.append(node('th',name))
 s.balances.forEach((b,i)=>{
 const cell=node('td',xlm(b))
 cell.append(node('small','V'+s.versions[i]))
 row.append(cell)
 })
 get('rows').append(row)
}
const attempts={early:'Early execution',nonAdmin:'Non-admin proposal',swap:'Hash replacement',missingSweep:'V1 sweep'}
for(const key of Object.keys(attempts) as (keyof typeof attempts)[]){
 const item=node('li',attempts[key])
 const sim=r.rejected[key]
 const error=node('code',sim.error.replace('HostError: Error(','').replace(')',''))
 error.title='Recorded at ledger '+sim.ledger
 item.append(error)
 get('errors').append(item)
}
const entries:[string,Tx][]=[
 ['Upload manager',d.uploads.manager],['Upload V1',d.uploads.v1],['Upload V2',d.uploads.v2],
 ['Create manager',d.create],['Publish V1',d.publish],
]
d.vaults.forEach((vault,i)=>entries.push(['Deploy '+labels[i],vault.deploy]))
r.deposits.forEach((tx,i)=>entries.push(['Deposit '+labels[i],tx]))
entries.push(['Propose V2',r.propose],['Withdraw C',r.exitC],['Execute V2',r.execute])
r.sweeps.forEach((tx,i)=>entries.push(['Sweep '+labels[i],tx]))
for(const [name,tx] of entries){
 const item=node('li',name)
 item.append(node('small',String(tx.ledger)),link(tx))
 get('links').append(item)
}

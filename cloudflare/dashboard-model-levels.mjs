// Synthetic model state is separate from the execution ledger. Never infer historical fills.
import {ACTIVE_KEYS,validateActiveModel} from './active-watchlist.mjs';
import {intervalMs,roundedTarget} from './watchlist-engine.mjs';
import {units,decimalString} from './ledger-decimal.mjs';
const time=n=>Number.isSafeInteger(n)&&n>=0&&n<=8640000000000000;
const positive=n=>typeof n==='number'&&Number.isFinite(n)&&n>0;
// Match engine floating-point calculations; use 15 significant digits for display,
// not order placement or exchange filter validation.
const display=n=>{if(!positive(n))throw Error('Invalid model value');return decimalString(units(Number(n.toPrecision(15))));};
export function projectModelLevels({row,key,now}){
 if(!ACTIVE_KEYS.includes(key)||!time(now))throw Error('Invalid model context');
 if(!row)return {status:'missing'};
 try{
  if(row.key!==key||!Number.isSafeInteger(row.rev)||row.rev<0)throw Error('Invalid revision');
  const e=validateActiveModel(row),s=e.s,p=e.params,interval=intervalMs(e.tf);
  if(!time(s.lastTime)||s.lastTime%interval!==0||s.lastTime+interval>now||
   row.next_close!==s.lastTime+2*interval||!Number.isFinite(s.qty)||s.qty<0)throw Error('Invalid model time or quantity');
  const observedAt=s.lastTime+interval;
  if(now-observedAt>2*interval)return {status:'stale',observedAt};
  if(s.qty===0)return {status:'flat',observedAt};
  if(!Number.isInteger(s.dca)||s.dca<0||s.dca>5||
   !time(s.cycleStartedAt)||s.cycleStartedAt%interval!==0||s.cycleStartedAt>s.lastTime||
   s.lastTime-s.cycleStartedAt<s.dca*interval||
   !positive(s.average)||!positive(s.lastEntry)||!positive(s.cycleStart)||
   !Array.isArray(p.drops)||p.drops.length!==5||!p.drops.every(x=>positive(x)&&x<1)||
   !positive(p.tp)||p.tp>=1||!positive(p.tick))throw Error('Invalid model state');
  const nextDca=s.dca<5?{number:s.dca+1,price:display(s.lastEntry*(1-p.drops[s.dca]))}:null;
  return {status:'open',observedAt,revision:row.rev,quantity:display(s.qty),average:display(s.average),
   startSignal:display(s.cycleStart),lastEntry:display(s.lastEntry),completedDca:s.dca,
   nextDca,tp:display(roundedTarget(s.average,p))};
 }catch{return {status:'unavailable'};}
}
export async function readModelLevels(db,{synthetic,accountId,key,now}={}){
 if(synthetic!==true||typeof accountId!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(accountId)||!ACTIVE_KEYS.includes(key)||!time(now))throw Error('Explicit synthetic model scope required');
 const marker=await db.prepare('SELECT account_id FROM dev_ledger_account WHERE singleton=1').first();
 if(marker?.account_id!==accountId)throw Error('Account scope unavailable');
 const row=await db.prepare('SELECT key,model,next_close,rev FROM models WHERE key=?').bind(key).first();
 return projectModelLevels({row,key,now});
}

// Read-only synthetic dashboard projection. No exchange or production API.
import {CashStore,projectCashAudit} from './cash-store.mjs';
import {historyOutsideCashInterval} from './cash-reconcile.mjs';
import {units,decimalString,add} from './ledger-decimal.mjs';
import {ARCHIVE_ROWS,ARCHIVE_START,ARCHIVE_END,ARCHIVE_VERIFIED} from './telegram-rating-archive.mjs';
import {ACTIVE_KEYS} from './active-watchlist.mjs';
const DAY=86400000;
const time=n=>Number.isSafeInteger(n)&&n>=0&&n<=8640000000000000;
const money=x=>decimalString(units(x));
const sum=(cycles,key)=>decimalString(cycles.reduce((n,c)=>add(n,units(c.exact[key])),0n));
const symbol=s=>typeof s==='string'&&/^[A-Z0-9]{1,24}USDT$/.test(s)?s:'unknown';
const tf=s=>typeof s==='string'&&/^[1-9][0-9]{0,3}[mhd]$/.test(s)?s:'unknown';
function stats(cycles){
 return {open:cycles.filter(c=>c.closedAt===null).length,closed:cycles.filter(c=>c.closedAt!==null).length,
  executions:cycles.reduce((n,c)=>n+c.executions,0),realizedPnl:sum(cycles,'realized'),feesQuote:sum(cycles,'feesQuote')};
}
export function projectDashboard({cash,ledger,budget,summary,now}){
 if(!time(now)||ledger.executions.some(x=>!time(x.execution.time)||x.execution.time>now))throw Error('Invalid snapshot time');
 const state=budget.state,observation=cash.observation;
 let report=null;
 if(state&&cash.opening&&Number.isSafeInteger(state.cashGuardMaxAgeMs)&&state.cashGuardMaxAgeMs>0&&
  !historyOutsideCashInterval(cash,ledger.executions.map(x=>x.execution),now))
   report=projectCashAudit({cash,ledger,budget:summary,now,maxAgeMs:state.cashGuardMaxAgeMs});
 const confirmed=report?.reconciled===true;
 const balances=state?{allocatedCapital:money(state.settings.capital),held:money(summary.held),
  internalAvailable:money(summary.available),deficit:money(summary.deficit),activeReservations:summary.active,
  maxCycles:state.settings.maxCycles,reconciled:confirmed,conservativeNewCash:confirmed?money(report.conservativeNewCash):'0',
  remainingReserve:report?money(report.remainingReserve):null,
  observation:observation&&time(observation.time)&&observation.time<=now?{at:observation.time,free:money(observation.free),locked:money(observation.locked),
   freshness:Number.isSafeInteger(state.cashGuardMaxAgeMs)&&now-observation.time<=state.cashGuardMaxAgeMs?'within-age-limit':'stale'}:null}:null;
 const manual=ledger.cycles.filter(c=>c.source==='manual'),model=ledger.cycles.filter(c=>c.source==='model');
 const open=[...manual,...model].filter(c=>c.closedAt===null);
 const positions=open.slice(0,40).map(c=>{
  const plan=c.source==='manual'?summary?.cycles.find(x=>x.cycleId===c.cycleId&&x.symbol===c.symbol):null;
  const reviewed=Boolean(plan&&!summary.flags.length&&!plan.flags.length&&units(summary.deficit)===0n);
  return {source:c.source,symbol:symbol(c.symbol),tf:tf(c.tf),quantity:money(c.exact.quantity),
   averageEntry:money(c.exact.averageEntry),cost:money(c.exact.cost),realizedPnl:money(c.exact.realized),lastExecutionAt:c.lastTime,
   markPrice:null,unrealizedPnl:null,linkedPlan:Boolean(plan),planNeedsReview:Boolean(plan&&!reviewed),
   completedDca:plan?plan.steps.filter(s=>s.number>0&&s.status==='complete').length:null,
   nextDca:reviewed&&plan.nextDca?{number:plan.nextDca.number,price:money(plan.nextDca.price)}:null,
   calculatedTp:reviewed&&plan.tp?money(plan.tp.price):null};
 });
 const rating=now>=ARCHIVE_VERIFIED?{start:ARCHIVE_START,endExclusive:ARCHIVE_END,verifiedAt:ARCHIVE_VERIFIED,
  freshness:now-ARCHIVE_END>7*DAY?'stale':'within-draft-window',rows:ARCHIVE_ROWS.map(r=>({...r})),historical:true}:null;
 return {version:'synthetic-dashboard-v1',synthetic:true,readOnly:true,tradeAuthorized:false,observedAt:now,
  revisions:{budget:state?.revision??null,ledger:ledger.revision,cash:cash.revision},activeKeys:[...ACTIVE_KEYS],
  balances,statistics:{manual:stats(manual),model:stats(model)},positions:{total:open.length,shown:positions.length,rows:positions},
  rating,market:{status:'unavailable',candles:[],reason:'No approved live source'},limitations:['SYNTHETIC_JOURNAL_NOT_LIVE_ACCOUNT','NO_LIVE_QUOTES','CALCULATED_LEVELS_NOT_ORDERS']};
}
export async function readDashboard(db,{synthetic,accountId,now}={}){
 if(synthetic!==true||typeof accountId!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(accountId)||!time(now))throw Error('Explicit synthetic account required');
 const marker=await db.prepare('SELECT account_id FROM dev_ledger_account WHERE singleton=1').first();
 if(marker?.account_id!==accountId)throw Error('Account scope unavailable');
 const snapshot=await new CashStore(db).reconciliationSnapshot();
 return projectDashboard({...snapshot,now});
}

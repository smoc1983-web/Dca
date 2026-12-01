// Isolated chart contract. Explicit synthetic candles only; no live fetch or generated fallback.
import {ACTIVE_KEYS} from './active-watchlist.mjs';
import {CashStore} from './cash-store.mjs';
import {units,decimalString} from './ledger-decimal.mjs';
import {LedgerWriteValidation} from './trade-store.mjs';
const time=n=>Number.isSafeInteger(n)&&n>=0&&n<=8640000000000000;
const price=v=>{const n=units(v);if(n<=0n)throw Error('Invalid price');return decimalString(n);};
export function chartKey(params){
 const pairs=[...params];
 if(!pairs.length)return ACTIVE_KEYS[0];
 if(pairs.length!==1||pairs[0][0]!=='key'||!ACTIVE_KEYS.includes(pairs[0][1]))throw new LedgerWriteValidation('Invalid chart key');
 return pairs[0][1];
}
export function projectChart({key,now,ledger,summary,series=null}){
 if(!ACTIVE_KEYS.includes(key)||!time(now))throw Error('Invalid chart context');
 const [symbol,tf]=key.split(':'),interval=Number(tf.slice(0,-1))*60000;
 let market={status:'unavailable',candles:[],lastCloseAt:null,source:null};
 if(series!==null){
  if(series.synthetic!==true||series.key!==key||!Array.isArray(series.candles)||series.candles.length<2||series.candles.length>120)throw Error('Invalid synthetic candles');
  const candles=series.candles.map((c,i)=>{
   if(!time(c.time)||c.time%interval!==0||c.time+interval>now||
    i>0&&c.time!==series.candles[i-1].time+interval)throw Error('Candle gap or incomplete candle');
   const [open,high,low,close]=[c.open,c.high,c.low,c.close].map(price);
   if(units(high)<units(open)||units(high)<units(close)||units(low)>units(open)||units(low)>units(close)||units(high)<units(low))throw Error('Invalid OHLC');
   return {time:c.time,open,high,low,close};
  });
  const lastCloseAt=candles.at(-1).time+interval;
  market={status:now-lastCloseAt>2*interval?'stale':'available',candles,lastCloseAt,source:'synthetic-fixture'};
 }
 if(ledger.executions.some(x=>!time(x.execution.time)||x.execution.time>now))throw Error('Invalid execution time');
 const open=ledger.cycles.filter(c=>c.closedAt===null&&c.symbol===symbol&&c.tf===tf);
 const cycles=open.slice(0,20).map(c=>{
  const plan=c.source==='manual'?summary?.cycles.find(p=>p.cycleId===c.cycleId&&p.symbol===symbol):null;
  const reviewed=Boolean(plan&&!summary.flags.length&&!plan.flags.length&&units(summary.deficit)===0n);
  const levels=[{label:'AVG',kind:'recorded-average',price:price(c.exact.averageEntry)}];
  const steps=Array.from({length:6},(_,i)=>{
   const step=plan?.steps.find(s=>s.number===i),label=i===0?'START':'DCA'+i;
   let p=null,kind='unavailable';
   if(step?.actualAverage!=null){p=price(step.actualAverage);kind=step.status==='complete'?'completed-step':'partial-step';}
   else if(reviewed&&plan.nextDca?.number===i){p=price(plan.nextDca.price);kind='calculated-next';}
   if(p!==null)levels.push({label,kind,price:p});
   return {label,kind,price:p};
  });
  const tp=reviewed&&plan.tp?price(plan.tp.price):null;
  if(tp!==null)levels.push({label:'TP',kind:'calculated-tp',price:tp});
  return {source:c.source,levels,steps,tp,planNeedsReview:Boolean(plan&&!reviewed)};
 });
 return {version:'synthetic-dashboard-chart-v1',synthetic:true,readOnly:true,key,now,revision:ledger.revision,market,cycles,total:open.length};
}
export async function readDashboardChart(db,{synthetic,accountId,now,key,series=null}={}){
 if(synthetic!==true||typeof accountId!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(accountId))throw Error('Explicit synthetic account required');
 const marker=await db.prepare('SELECT account_id FROM dev_ledger_account WHERE singleton=1').first();
 if(marker?.account_id!==accountId)throw Error('Account scope unavailable');
 const {ledger,summary}=await new CashStore(db).reconciliationSnapshot();
 return projectChart({key,now,ledger,summary,series});
}

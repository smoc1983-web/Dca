// Account-scoped indexed execution history; no private receipt IDs or audit reasons.
import {TradeLedgerStore,LedgerWriteValidation} from './trade-store.mjs';
import {normalizeExecution} from './trade-ledger.mjs';
export function historyOptions(params){
 const out={limit:20};
 const seen=new Set();
 for(const [k,v] of params){
  if(!['limit','before','revision'].includes(k)||seen.has(k)||!/^(0|[1-9]\d{0,15})$/.test(v)||!Number.isSafeInteger(Number(v)))throw new LedgerWriteValidation('Invalid history page');
  seen.add(k);out[k]=Number(v);
 }
 if(out.limit<1||out.limit>50||seen.has('before')!==seen.has('revision')||
  seen.has('before')&&(out.before<1||out.before>out.revision))throw new LedgerWriteValidation('Invalid history page');
 return out;
}
export async function readDashboardHistory(db,{synthetic,accountId,now,options}={}){
 if(synthetic!==true||typeof accountId!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(accountId)||!Number.isSafeInteger(now)||now<0)throw Error('Explicit synthetic account required');
 const marker=await db.prepare('SELECT account_id FROM dev_ledger_account WHERE singleton=1').first();
 if(marker?.account_id!==accountId)throw Error('Account scope unavailable');
 const page=await new TradeLedgerStore(db).pageExecutions(options);
 const rows=page.executions.map(({version,execution})=>{
  const e=normalizeExecution(execution);
  if(e.time>now||e.time>8640000000000000)throw Error('Execution time unavailable');
  return {version,source:e.source,symbol:/^[A-Z0-9]{1,32}USDT$/.test(e.symbol)?e.symbol:'unknown',
   tf:/^[1-9][0-9]{0,3}[mhd]$/.test(e.tf)?e.tf:'unknown',time:e.time,side:e.side,
   price:e.exact.price,quantity:e.exact.quantity,notional:e.exact.notional,fee:e.exact.fee,feeAsset:e.feeAsset,feeQuote:e.exact.feeQuote,dca:e.dca};
 });
 return {version:'synthetic-dashboard-history-v1',synthetic:true,readOnly:true,revision:page.revision,limit:options.limit,rows,next:page.next};
}

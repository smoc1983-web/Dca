// Read-only synthetic monitoring projection, separate from trade/account statistics.
import {readHealth} from './health-read.mjs';
import {SourceMetrics} from './source-metrics.mjs';
import {DeliveryAudit} from './delivery-audit.mjs';
import {ACTIVE_KEYS} from './active-watchlist.mjs';
const DAY=86400000;
const time=n=>Number.isSafeInteger(n)&&n>=0&&n<=8640000000000000;
const count=n=>Number.isSafeInteger(n)&&n>=0?n:null;
const timestamp=(n,now)=>time(n)&&n<=now?n:null;
const checks=['control-missing','tick-stale','tick-had-failures','active-models-missing','candles-overdue','model-state-unreadable','pending-backlog','old-signal-still-sending','delivery-needs-review','held-alerts-need-review','daily-summary-unconfirmed','storage-unavailable'];
const sources=['binance-vision','binance-primary','binance-gcp','telegram'];
const outcomes=['ok','rate-limited','region-restricted','access-denied','server-error','http-error','timeout','cancelled','transport-error','invalid-data','candle-gap'];
const states=['pending','sending','uncertain','delivered'];
export function projectDashboardHealth({health,metrics,delivery,now,windowMs}){
 const available=['healthy','degraded'].includes(health?.status);
 const sourceStatus=['available','no-samples'].includes(metrics?.status)?metrics.status:'unavailable';
 const deliveryStatus=['available','no-events'].includes(delivery?.status)?delivery.status:'unavailable';
 const rows=sourceStatus==='available'?sources.map(source=>{
  const samples=metrics.samples.filter(x=>x.source===source&&outcomes.includes(x.outcome)&&count(x.count)!==null);
  if(!samples.length)return null;
  const sum=kind=>samples.filter(x=>x.outcome===kind).reduce((a,x)=>a+x.count,0);
  return {source,ok:sum('ok'),errors:samples.filter(x=>x.outcome!=='ok').reduce((a,x)=>a+x.count,0),
   rateLimited:sum('rate-limited'),restricted:sum('region-restricted')+sum('access-denied'),
   lastAt:samples.reduce((a,x)=>Math.max(a??0,timestamp(x.lastAt,now)??0),null)||null};
 }).filter(Boolean):[];
 return {version:'synthetic-dashboard-health-v1',synthetic:true,readOnly:true,observedAt:now,windowMs,
  health:available?{status:health.status,mode:['live','shadow'].includes(health.mode)?health.mode:null,
   checks:health.checks.map(x=>checks.includes(x)?x:'unknown'),
   lastSuccessAt:health.tick.lastSuccessMinute===null?null:timestamp(health.tick.lastSuccessMinute*60000,now),
   lastMarketAt:timestamp(health.tick.lastMarketTimestamp,now),failures:count(health.tick.latest?.failures),
   active:ACTIVE_KEYS.length,missing:health.models.missing.length,delayed:health.models.delayed.length,unreadable:health.models.unreadable.length,
   queue:Object.fromEntries(states.slice(0,3).map(k=>[k,count(health.queue[k]?.count)])),held:count(health.heldCount),
   daily:{expected:health.daily.expected===true,status:['delivered','pending','sending','uncertain'].includes(health.daily.status)?health.daily.status:null}}:{status:'unavailable'},
  sources:{status:sourceStatus,rows},delivery:{status:deliveryStatus,needsReview:deliveryStatus==='unavailable'?null:delivery.needsReview===true,
   counts:deliveryStatus==='unavailable'?null:Object.fromEntries(states.map(k=>[k,count(delivery.states[k]?.count)]))}};
}
export async function readDashboardHealth(ledgerDb,monitorDb,{synthetic,accountId,now,policy}={}){
 if(synthetic!==true||typeof accountId!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(accountId)||!time(now)||
  !policy||!['maxTickAgeMs','candleGraceMs','pendingAgeMs','dailyGraceMs'].every(k=>Number.isSafeInteger(policy[k])&&policy[k]>=0&&policy[k]<=7*DAY)||
  typeof policy.dailyEnabled!=='boolean'||!Number.isSafeInteger(policy.sourceWindowMs)||policy.sourceWindowMs<1||policy.sourceWindowMs>7*DAY)
  throw Error('Explicit synthetic monitoring policy required');
 for(const db of [ledgerDb,monitorDb]){
  const marker=await db.prepare('SELECT account_id FROM dev_ledger_account WHERE singleton=1').first();
  if(marker?.account_id!==accountId)throw Error('Account scope unavailable');
 }
 const [health,metrics,delivery]=await Promise.all([readHealth(monitorDb,{...policy,now,activeOnly:true}),
  new SourceMetrics(monitorDb).read({now,windowMs:policy.sourceWindowMs}),
  new DeliveryAudit(monitorDb).read({now,maxSendingAgeMs:policy.pendingAgeMs})]);
 return projectDashboardHealth({health,metrics,delivery,now,windowMs:policy.sourceWindowMs});
}

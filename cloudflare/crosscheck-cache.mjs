// Synthetic-only closed Binance Spot cache. No fetch or trading state access.
import {ACTIVE_KEYS} from './active-watchlist.mjs';
const MINUTE=60000, RETENTION=48*60*MINUTE;
const keys=new Map(ACTIVE_KEYS.map(k=>k.split(':')));
const baseTf=symbol=>keys.get(symbol)==='45m'?'15m':keys.get(symbol);
const frameMs=tf=>Number(tf.slice(0,-1))*MINUTE;
const validTime=t=>Number.isSafeInteger(t)&&t>=0;
const fields=['open','high','low','close'];
function identity({synthetic,symbol,interval,venue,market,now}){
 if(synthetic!==true||venue!=='BINANCE'||market!=='SPOT'||!keys.has(symbol)||interval!==baseTf(symbol)||!validTime(now))throw Error('Invalid synthetic cache identity');
 return frameMs(interval);
}
function windowOf(input){
 const step=identity(input),{start,end,now}=input;
 if(!validTime(start)||!validTime(end)||start%step||end%step||end<=start||end>now||start<Math.max(0,now-RETENTION)||end-start>24*60*MINUTE)throw Error('Invalid closed window');
 return step;
}
export class CrosscheckCache{
 constructor(db){this.db=db;}
 async put(input={}){
  const step=windowOf(input),{source,symbol,interval,start,end,now,rows,evidence}=input;
  if(!['primary','candidate'].includes(source)||typeof evidence!=='string'||!/^[a-f0-9]{64}$/.test(evidence)||!Array.isArray(rows)||rows.length!==(end-start)/step)throw Error('Invalid candle batch');
  const writes=rows.map((r,i)=>{
   if(r?.time!==start+i*step||r.closeTime!==r.time+step-1||!fields.every(k=>typeof r[k]==='number'&&Number.isFinite(r[k])&&r[k]>0)||r.high<Math.max(r.open,r.close)||r.low>Math.min(r.open,r.close))throw Error('Invalid or noncontiguous closed candle');
   return this.db.prepare(`INSERT OR IGNORE INTO dev_crosscheck_candles
    (source,symbol,interval,time,close_time,open,high,low,close,observed_at,evidence)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`).bind(source,symbol,interval,r.time,r.closeTime,r.open,r.high,r.low,r.close,now,evidence);
  });
  // Prune old rows in same transaction; conflicting insert aborts all writes.
  try{
   const results=await this.db.batch([this.db.prepare('DELETE FROM dev_crosscheck_candles WHERE time<?').bind(Math.max(0,now-RETENTION)),...writes]);
   return {status:'stored',inserted:results.slice(1).reduce((n,r)=>n+r.meta.changes,0),productionAllowed:false};
  }catch{return {status:'rejected-or-unavailable',productionAllowed:false};}
 }
 async compare(input={}){
  const step=windowOf(input),{symbol,interval,start,end,now}=input;
  const expected=(end-start)/step;
  let results;
  try{
   ({results}=await this.db.prepare(`SELECT source,time,close_time,open,high,low,close,observed_at,evidence FROM dev_crosscheck_candles
    WHERE symbol=? AND interval=? AND time>=? AND time<? AND observed_at<=? ORDER BY time,source`).bind(symbol,interval,start,end,now).all());
  }catch{return {status:'unverified',reason:'storage-unavailable',expected,productionAllowed:false};}
  const primary=new Map(),candidate=new Map();
  for(const r of results)(r.source==='primary'?primary:candidate).set(r.time,r);
  let missingPrimary=0,missingCandidate=0,compared=0,mismatches=0,firstMismatch=null;
  for(let time=start;time<end;time+=step){
   const a=primary.get(time),b=candidate.get(time);
   if(!a)missingPrimary++;if(!b)missingCandidate++;
   if(!a||!b)continue;
   compared++;
   const different=['close_time',...fields].filter(k=>a[k]!==b[k]);
   if(different.length){mismatches++;firstMismatch??={time,fields:different};}
  }
  return {status:mismatches?'mismatch':missingPrimary||missingCandidate?'unverified':'match',symbol,interval,start,end,expected,compared,missingPrimary,missingCandidate,mismatches,firstMismatch,latestExpectedClose:end-1,ageMs:now-end,authorizationVerified:false,liveFreshnessVerified:false,productionAllowed:false};
 }
 async compareModel(input={}){
  const modelTf=keys.get(input.symbol),base=baseTf(input.symbol);
  windowOf({...input,interval:base});
  if(input.interval!==modelTf||input.start%frameMs(modelTf)||input.end%frameMs(modelTf))throw Error('Invalid model timeframe window');
  let rows;
  try{
   ({results:rows}=await this.db.prepare(`SELECT source,time,close_time,open,high,low,close,observed_at,evidence FROM dev_crosscheck_candles
    WHERE symbol=? AND interval=? AND time>=? AND time<? AND observed_at<=? ORDER BY time,source`).bind(input.symbol,base,input.start,input.end,input.now).all());
  }catch{return {status:'unverified',reason:'storage-unavailable',productionAllowed:false};}
  try{return compareModelRows(input,rows);}catch{return {status:'unverified',reason:'invalid-cache',productionAllowed:false};}
 }

}

// Synthetic model-frame comparison. An aligned historical match is not a live feed approval.
export function compareModelRows(input,rows){
 const modelTf=keys.get(input.symbol),base=baseTf(input.symbol),step=windowOf({...input,interval:base}),modelStep=frameMs(modelTf);
 const {start,end,now}=input;
 if(input.interval!==modelTf||start%modelStep||end%modelStep)throw Error('Invalid model timeframe window');
 const latestEnd=Math.floor(now/modelStep)*modelStep;
 const map={primary:new Map(),candidate:new Map()};
 for(const r of rows){
  if(!Object.hasOwn(map,r.source)||!validTime(r.time)||r.time<start||r.time>=end||r.time%step||r.close_time!==r.time+step-1||
    !validTime(r.observed_at)||r.observed_at<=r.close_time||r.observed_at>now||!fields.every(k=>typeof r[k]==='number'&&Number.isFinite(r[k])&&r[k]>0)||
    r.high<Math.max(r.open,r.close)||r.low>Math.min(r.open,r.close)||map[r.source].has(r.time))throw Error('Invalid cached row');
  map[r.source].set(r.time,r);
 }
 const different=(a,b)=>['close_time',...fields].filter(k=>a[k]!==b[k]);
 const aggregate=group=>({open:group[0].open,high:Math.max(...group.map(r=>r.high)),low:Math.min(...group.map(r=>r.low)),close:group.at(-1).close,close_time:group.at(-1).close_time});
 let missingPrimary=0,missingCandidate=0,baseMismatches=0,modelMismatches=0,compared=0,firstMismatch=null;
 const observations={primary:null,candidate:null};
 for(let time=start;time<end;time+=modelStep){
  const groups={primary:[],candidate:[]};
  for(let t=time;t<time+modelStep;t+=step){
   const a=map.primary.get(t),b=map.candidate.get(t);
   if(!a)missingPrimary++;else groups.primary.push(a);
   if(!b)missingCandidate++;else groups.candidate.push(b);
   if(a&&b){const diff=different(a,b);if(diff.length){baseMismatches++;firstMismatch??={time:t,fields:diff};}}
  }
  if(groups.primary.length===modelStep/step&&groups.candidate.length===modelStep/step){
   compared++;if(different(aggregate(groups.primary),aggregate(groups.candidate)).length)modelMismatches++;
  }
 }
 for(const source of ['primary','candidate']){
  const last=map[source].get(end-step);
  if(last)observations[source]={lastClose:last.close_time,observedAt:last.observed_at,publicationLagMs:last.observed_at-(last.close_time+1)};
 }
 const freshness=end===latestEnd?'latest-closed-window':'historical-window';
 const status=baseMismatches||modelMismatches?'mismatch':missingPrimary||missingCandidate?'unverified':freshness==='historical-window'?'stale':'match';
 return {status,symbol:input.symbol,interval:modelTf,baseInterval:base,start,end,latestExpectedEnd:latestEnd,ageMs:now-end,freshness,expected:(end-start)/modelStep,compared,missingPrimary,missingCandidate,baseMismatches,modelMismatches,firstMismatch,observations,authorizationVerified:false,liveFreshnessVerified:false,productionAllowed:false};
}

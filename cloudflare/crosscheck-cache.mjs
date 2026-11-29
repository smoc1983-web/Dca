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
}

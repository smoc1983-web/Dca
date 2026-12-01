// Synthetic orchestration only. No global fetch, API URL, credentials, Worker or trade writes.
import {CrosscheckQuota} from './crosscheck-quota.mjs';
import {CrosscheckCache} from './crosscheck-cache.mjs';
import {ACTIVE_KEYS} from './active-watchlist.mjs';
const frames=new Map(ACTIVE_KEYS.map(k=>k.split(':')));
const validTime=t=>Number.isSafeInteger(t)&&t>=0;
const result=(status,reason,more={})=>({status,reason,...more,synthetic:true,authorizationVerified:false,liveFreshnessVerified:false,productionAllowed:false});
const digest=async rows=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(rows)))),x=>x.toString(16).padStart(2,'0')).join('');
export async function runSyntheticCrosscheck(db,input={},ports={}){
 const {synthetic,id,kind,symbol,start,end,reference}=input;
 const {clock,transport}=ports;
 if(synthetic!==true||!frames.has(symbol)||typeof clock!=='function'||typeof transport!=='function')throw Error('Explicit synthetic fixture required');
 const modelTf=frames.get(symbol),interval=modelTf==='45m'?'15m':modelTf,step=Number(modelTf.slice(0,-1))*60000;
 const now=clock();
 if(!validTime(now)||!validTime(start)||!validTime(end)||start%step||end%step||end<=start||end!==Math.floor(now/step)*step||end-start>24*3600000)throw Error('Require latest aligned closed window');
 const identity={synthetic:true,venue:'BINANCE',market:'SPOT',symbol,interval,start,end};
 const cache=new CrosscheckCache(db),quota=new CrosscheckQuota(db);
 // A previous cached match cannot stand in for failed or absent current reference.
 if(!reference||reference.venue!==identity.venue||reference.market!==identity.market||reference.symbol!==symbol||reference.interval!==interval||reference.start!==start||reference.end!==end||!Array.isArray(reference.rows))return result('unverified','reference-unavailable');
 try{
  const stored=await cache.put({...identity,source:'primary',now,rows:reference.rows,evidence:await digest(reference.rows)});
  if(stored.status!=='stored')return result('unverified','reference-rejected');
 }catch{return result('unverified','reference-invalid');}
 const reservedAt=clock();
 if(!validTime(reservedAt)||reservedAt<now||Math.floor(reservedAt/step)*step!==end)return result('unverified','window-expired');
 const claim=await quota.reserve({synthetic,id,symbol,kind,now:reservedAt});
 if(claim.status!=='reserved')return result('unverified','quota-'+claim.status);
 const settle=async(outcome,at,retryAfterMs)=>{
  if(!validTime(at)||at<reservedAt)return false;
  const r=await quota.settle({synthetic,id,now:at,outcome,...(retryAfterMs===undefined?{}:{retryAfterMs})});
  return r.status==='settled';
 };
 const dispatch=clock();
 if(!validTime(dispatch)||dispatch<reservedAt||dispatch-reservedAt>1000||Math.floor(dispatch/60000)!==Math.floor(reservedAt/60000)){
  await settle('failed',validTime(dispatch)?Math.max(dispatch,reservedAt):reservedAt);
  return result('unverified','reservation-expired');
 }
 const gate=await quota.beginDispatch({synthetic,id,now:dispatch});
 if(gate.status!=='dispatching'){
  await settle('failed',dispatch);
  return result('unverified','dispatch-'+gate.status);
 }
 const admittedAt=clock();
 if(!validTime(admittedAt)||admittedAt<dispatch||admittedAt-reservedAt>1000||
    Math.floor(admittedAt/60000)!==Math.floor(reservedAt/60000)){
  await settle('failed',validTime(admittedAt)?Math.max(admittedAt,reservedAt):reservedAt);
  return result('unverified','dispatch-expired');
 }
 let response;
 try{response=await transport(Object.freeze({...identity,id}));}
 catch{
  const ok=await settle('uncertain',clock());
  return result('unverified',ok?'transport-uncertain':'settlement-unavailable');
 }
 const observed=clock();
 if(!validTime(observed)||observed<admittedAt){await settle('uncertain',reservedAt);return result('unverified','clock-invalid');}
 if(response?.status===451||response?.status===403||response?.status===418){
  const ok=await settle('denied',observed);
  return result('unverified',ok?'access-denied':'settlement-unavailable');
 }
 if(response?.status===429){
  // Fixture supplies a parsed duration. No retry here. Invalid/absurd value halts conservatively.
  const retry=response.retryAfterMs;
  const usable=Number.isSafeInteger(retry)&&retry>=0&&validTime(observed+Math.max(60000,retry));
  const ok=usable?await settle('rate-limited',observed,Math.max(60000,retry)):await settle('denied',observed);
  return result('unverified',ok?(usable?'rate-limited':'invalid-retry-halted'):'settlement-unavailable');
 }
 if(response?.status!==200){
  const ok=await settle('failed',observed);
  return result('unverified',ok?'provider-failed':'settlement-unavailable');
 }
 const b=response.data;
 let stored=false;
 try{
  if(b?.venue===identity.venue&&b.market===identity.market&&b.symbol===symbol&&b.interval===interval&&b.start===start&&b.end===end&&Array.isArray(b.rows)){
   const r=await cache.put({...identity,source:'candidate',now:observed,rows:b.rows,evidence:await digest(b.rows)});
   stored=r.status==='stored';
  }
 }catch{}
 if(!await settle(stored?'ok':'failed',observed))return result('unverified','settlement-unavailable');
 if(!stored)return result('unverified','candidate-rejected');
 const comparison=await cache.compareModel({...identity,interval:modelTf,now:observed});
 return result(comparison.status,'synthetic-comparison',{comparison});
}

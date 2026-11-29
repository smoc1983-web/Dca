// Synthetic D1 reservation only. No fetch, credentials, or production authorization.
import {ACTIVE_KEYS} from './active-watchlist.mjs';
const symbols=ACTIVE_KEYS.map(k=>k.split(':')[0]).sort();
const minute=60000,day=1440*minute;
export const QUOTA_CAPS=Object.freeze({daily:950,minute:8,scheduled:528,extra:422});
const validTime=t=>Number.isSafeInteger(t)&&t>=0;
const outcomes=['ok','failed','uncertain','rate-limited','denied'];
export class CrosscheckQuota{
 constructor(db){this.db=db;}
 async reserve({synthetic,id,symbol,kind,now}={}){
  if(synthetic!==true||!validTime(now)||!symbols.includes(symbol)||!['scheduled','extra'].includes(kind))throw Error('Invalid synthetic quota claim');
  const slot=Math.floor(now/minute);
  if(kind==='scheduled'&&(id!==symbol+':'+slot||slot%30!==symbols.indexOf(symbol)+2))throw Error('Invalid scheduled slot');
  if(kind==='extra'&&(typeof id!=='string'||!/^extra:[A-Za-z0-9_-]{1,96}$/.test(id)))throw Error('Invalid extra ID');
  const p=QUOTA_CAPS;
  try{
   // One statement: SQLite serializes competing writers; no read-then-write quota race.
   const r=await this.db.prepare(`INSERT OR IGNORE INTO dev_crosscheck_attempts(id,symbol,kind,reserved_at)
    SELECT ?,?,?,? FROM dev_crosscheck_guard
    WHERE id=1 AND halted=0 AND blocked_until<=? AND last_observed<=?
    AND NOT EXISTS(SELECT 1 FROM dev_crosscheck_attempts WHERE reserved_at>?)
    AND (SELECT COUNT(*) FROM dev_crosscheck_attempts WHERE reserved_at>?)<?
    AND (SELECT COUNT(*) FROM dev_crosscheck_attempts WHERE reserved_at>?)<?
    AND (SELECT COUNT(*) FROM dev_crosscheck_attempts WHERE reserved_at>? AND kind=?)<?`)
    .bind(id,symbol,kind,now,now,now,now,now-day,p.daily,now-minute,p.minute,now-day,kind,p[kind]).run();
   return {status:r.meta.changes===1?'reserved':'not-reserved',productionAllowed:false};
  }catch{return {status:'unavailable',productionAllowed:false};}
 }
 async settle({synthetic,id,now,outcome,retryAfterMs}={}){
  if(synthetic!==true||typeof id!=='string'||!validTime(now)||!outcomes.includes(outcome)||
   (outcome==='rate-limited'?(!Number.isSafeInteger(retryAfterMs)||retryAfterMs<minute||!validTime(now+retryAfterMs)):retryAfterMs!==undefined))throw Error('Invalid synthetic quota settlement');
  try{
   // Guard update BEFORE attempt settlement, in same atomic D1 batch. Only a still-reserved ID can change guard.
   const results=await this.db.batch([
    this.db.prepare(`UPDATE dev_crosscheck_guard SET last_observed=MAX(last_observed,?),
     blocked_until=MAX(blocked_until,?),halted=MAX(halted,?)
     WHERE id=1 AND EXISTS(SELECT 1 FROM dev_crosscheck_attempts WHERE id=? AND outcome='reserved' AND reserved_at<=?)`)
     .bind(now,outcome==='rate-limited'?now+retryAfterMs:0,outcome==='denied'?1:0,id,now),
    this.db.prepare(`UPDATE dev_crosscheck_attempts SET outcome=?,settled_at=?
     WHERE id=? AND outcome='reserved' AND reserved_at<=?
     AND EXISTS(SELECT 1 FROM dev_crosscheck_guard WHERE id=1)`).bind(outcome,now,id,now)
   ]);
   return {status:results[1].meta.changes===1?'settled':'not-settled',productionAllowed:false};
  }catch{return {status:'unavailable',productionAllowed:false};}
 }
}

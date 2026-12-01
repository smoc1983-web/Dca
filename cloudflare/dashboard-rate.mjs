// Fixed windows anchored at first admitted request. Atomic D1 upsert, bounded storage.
// All sessions for an account share the read quota; issuance has its own bucket.
const integer=n=>Number.isSafeInteger(n)&&n>=0;
export class DashboardRate{
 constructor(db,{synthetic,accountId,policy}={}){
  if(synthetic!==true||typeof accountId!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(accountId)||
   !policy||!integer(policy.windowMs)||policy.windowMs<1000||policy.windowMs>3600000||
   !integer(policy.readLimit)||policy.readLimit<1||policy.readLimit>1000||
   !integer(policy.issueLimit)||policy.issueLimit<1||policy.issueLimit>1000)throw Error('Explicit synthetic dashboard rate policy required');
  this.db=db;this.accountId=accountId;this.policy=Object.freeze({...policy});
 }
 async admit({bucket,now}={}){
  if(!['issue','read'].includes(bucket)||!integer(now)||now>Number.MAX_SAFE_INTEGER-this.policy.windowMs)throw Error('Invalid quota request');
  const {windowMs}=this.policy,limit=bucket==='read'?this.policy.readLimit:this.policy.issueLimit;
  // No read-then-write race: only admitted requests modify this row.
  // Clock rollback before the current window start cannot refill the quota.
  const result=await this.db.prepare(`INSERT INTO dev_dashboard_rate(account_id,bucket,window_start,used) VALUES(?,?,?,1)
   ON CONFLICT(account_id,bucket) DO UPDATE SET
   used=CASE WHEN excluded.window_start>=dev_dashboard_rate.window_start+? THEN 1 ELSE dev_dashboard_rate.used+1 END,
   window_start=CASE WHEN excluded.window_start>=dev_dashboard_rate.window_start+? THEN excluded.window_start ELSE dev_dashboard_rate.window_start END
   WHERE excluded.window_start>=dev_dashboard_rate.window_start
    AND (excluded.window_start>=dev_dashboard_rate.window_start+? OR dev_dashboard_rate.used<?)`)
   .bind(this.accountId,bucket,now,windowMs,windowMs,windowMs,limit).run();
  if(result.meta.changes===1)return {allowed:true};
  if(result.meta.changes===0)return {allowed:false,retryAfterSeconds:Math.ceil(windowMs/1000)};
  throw Error('Quota result unavailable');
 }
}

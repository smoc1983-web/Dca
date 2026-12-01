// Fixed windows anchored at first admitted request. Atomic D1 upsert, bounded storage.
// All browser sessions share the read quota; issuance and server API are independent.
const integer=n=>Number.isSafeInteger(n)&&n>=0;
export class DashboardRate{
 constructor(db,{synthetic,accountId,policy,channel='browser'}={}){
  if(synthetic!==true||!['browser','api'].includes(channel)||typeof accountId!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(accountId)||
   !policy||!integer(policy.windowMs)||policy.windowMs<1000||policy.windowMs>3600000||
   !integer(policy.readLimit)||policy.readLimit<1||policy.readLimit>1000||
   (channel==='browser'&&(!integer(policy.issueLimit)||policy.issueLimit<1||policy.issueLimit>1000)))throw Error('Explicit synthetic dashboard rate policy required');
  this.db=db;this.accountId=accountId;this.policy=Object.freeze({...policy});this.channel=channel;
 }
 async admit({bucket,now}={}){
  if(!(this.channel==='api'?bucket==='read':['issue','read'].includes(bucket))||!integer(now)||now>Number.MAX_SAFE_INTEGER-this.policy.windowMs)throw Error('Invalid quota request');
  const {windowMs}=this.policy,limit=bucket==='read'?this.policy.readLimit:this.policy.issueLimit;
  const table=this.channel==='api'?'dev_dashboard_api_rate':'dev_dashboard_rate';
  // No read-then-write race: only admitted requests modify this row.
  // Clock rollback before the current window start cannot refill the quota.
  const result=await this.db.prepare(`INSERT INTO ${table}(account_id,bucket,window_start,used) VALUES(?,?,?,1)
   ON CONFLICT(account_id,bucket) DO UPDATE SET
   used=CASE WHEN excluded.window_start>=${table}.window_start+? THEN 1 ELSE ${table}.used+1 END,
   window_start=CASE WHEN excluded.window_start>=${table}.window_start+? THEN excluded.window_start ELSE ${table}.window_start END
   WHERE excluded.window_start>=${table}.window_start
    AND (excluded.window_start>=${table}.window_start+? OR ${table}.used<?)`)
   .bind(this.accountId,bucket,now,windowMs,windowMs,windowMs,limit).run();
  if(result.meta.changes===1)return {allowed:true};
  if(result.meta.changes===0)return {allowed:false,retryAfterSeconds:Math.ceil(windowMs/1000)};
  throw Error('Quota result unavailable');
 }
}

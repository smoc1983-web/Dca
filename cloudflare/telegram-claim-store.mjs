// Durable synthetic command claim. Bind bot scope and policy from trusted config, never update data.
const integer=n=>Number.isSafeInteger(n)&&n>=0;
export class TelegramClaimStore{
 constructor(db,{synthetic,botScope,limit,windowMs}={}){
  if(synthetic!==true||typeof botScope!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(botScope)||
   !integer(limit)||limit<1||limit>100||!integer(windowMs)||windowMs<1000||windowMs>3600000)
   throw Error('Invalid synthetic claim policy');
  this.db=db;this.botScope=botScope;this.limit=limit;this.windowMs=windowMs;
 }
 async claim({updateId,now}={}){
  if(!integer(updateId)||!integer(now))throw Error('Invalid command claim');
  // One SQLite statement evaluates quota and inserts the decision, including rejected IDs.
  // Future-dated prior claims count conservatively if the server clock moves backwards.
  const result=await this.db.prepare(`INSERT INTO dev_telegram_claims(bot_scope,update_id,received_at,decision)
   SELECT ?,?,?,CASE WHEN (SELECT COUNT(*) FROM dev_telegram_claims
    WHERE bot_scope=? AND decision='claimed' AND received_at>?)>=?
    THEN 'rate-limited' ELSE 'claimed' END WHERE 1
   ON CONFLICT(bot_scope,update_id) DO NOTHING`)
   .bind(this.botScope,updateId,now,this.botScope,now-this.windowMs,this.limit).run();
  if(result.meta.changes===0)return 'duplicate';
  if(result.meta.changes!==1)throw Error('Unexpected claim write result');
  const row=await this.db.prepare('SELECT decision FROM dev_telegram_claims WHERE bot_scope=? AND update_id=?')
   .bind(this.botScope,updateId).first();
  if(!row||!['claimed','rate-limited'].includes(row.decision))throw Error('Claim result unavailable');
  return row.decision;
 }
}

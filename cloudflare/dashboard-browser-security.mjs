// Synthetic browser write boundary. A cookie must have a durable active registration.
const hex=b=>Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');
async function hash(label,value){return hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(label+':'+value))));}
export const sessionHash=value=>hash('dca-browser-session',value);
export const csrfFor=value=>hash('dca-browser-csrf',value);
const validTime=n=>Number.isSafeInteger(n)&&n>=0;
const validId=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(s);
export async function purgeExpiredSessions(db,accountId,now){
 if(!validId(accountId)||!validTime(now))throw Error('Invalid cleanup scope');
 const r=await db.prepare('DELETE FROM dev_dashboard_active_session WHERE rowid IN (SELECT rowid FROM dev_dashboard_active_session WHERE account_id=? AND expires_at<=? ORDER BY expires_at LIMIT 32)').bind(accountId,now).run();
 return r.meta.changes;
}
export async function registerSession(db,accountId,value,now,expiresAt){
 if(!validId(accountId)||!validTime(now)||!validTime(expiresAt)||expiresAt<=now||expiresAt-now>900000)throw Error('Invalid session registration');
 await purgeExpiredSessions(db,accountId,now);
 const r=await db.prepare('INSERT INTO dev_dashboard_active_session(account_id,session_hash,issued_at,expires_at) VALUES(?,?,?,?)').bind(accountId,await sessionHash(value),now,expiresAt).run();
 if(r.meta.changes!==1)throw Error('Session registration unavailable');
}
export async function sessionActive(db,accountId,value,now){
 return !!await db.prepare('SELECT 1 AS active FROM dev_dashboard_active_session WHERE account_id=? AND session_hash=? AND issued_at<=? AND expires_at>?').bind(accountId,await sessionHash(value),now,now).first();
}
export async function revokeSession(db,accountId,value){
 await db.prepare('DELETE FROM dev_dashboard_active_session WHERE account_id=? AND session_hash=?').bind(accountId,await sessionHash(value)).run();
}
// HTML forms only; no query parameters, extra or duplicated fields, or oversized body.
export async function browserForm(request,origin,expectedCsrf,fields){
 if(request.headers.get('Origin')!==origin||request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()!=='application/x-www-form-urlencoded'||!request.body)return null;
 const reader=request.body.getReader(),bytes=[];
 try{
  for(let i=0;i<32;i++){
   const {done,value}=await reader.read();
   if(done){
    const params=new URLSearchParams(new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(bytes)));
    const keys=['csrf',...fields];if([...params.keys()].length!==keys.length||keys.some(k=>params.getAll(k).length!==1))return null;
    const token=params.get('csrf');
    if(!/^[a-f0-9]{64}$/.test(token)||token!==expectedCsrf)return null;
    return Object.fromEntries(fields.map(k=>[k,params.get(k)]));
   }
   if(!value||bytes.length+value.length>512){await reader.cancel();return null;}
   bytes.push(...value);
  }
  await reader.cancel();return null;
 }catch{return null;}finally{reader.releaseLock();}
}

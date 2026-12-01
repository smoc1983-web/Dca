// Synthetic browser write boundary. A revoked cookie never authorizes a later request.
const hex=b=>Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');
async function hash(label,value){return hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(label+':'+value))));}
export const sessionHash=value=>hash('dca-browser-session',value);
export const csrfFor=value=>hash('dca-browser-csrf',value);
export async function sessionRevoked(db,accountId,value){
 return !!await db.prepare('SELECT 1 AS revoked FROM dev_dashboard_revoked_session WHERE account_id=? AND session_hash=?').bind(accountId,await sessionHash(value)).first();
}
export async function revokeSession(db,accountId,value,now){
 await db.prepare('INSERT OR IGNORE INTO dev_dashboard_revoked_session(account_id,session_hash,revoked_at) VALUES(?,?,?)').bind(accountId,await sessionHash(value),now).run();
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

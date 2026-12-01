// Synthetic signed session, not a production identity provider. No secrets in browser HTML.
import {isSyntheticToken,matchesToken} from './synthetic-bearer.mjs';
export const COOKIE='__Host-dca-dev-session';
const encoder=new TextEncoder(),decoder=new TextDecoder('utf-8',{fatal:true});
const b64=bytes=>btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const decode=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
const safeTime=n=>Number.isSafeInteger(n)&&n>=0;
const id=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(s);
export async function validateSessionConfig(c){
 if(c?.synthetic!==true||!id(c.accountId)||!id(c.ownerId)||!isSyntheticToken(c.signingKey)||!isSyntheticToken(c.gatewayToken)||
  await matchesToken(c.signingKey,c.gatewayToken)||!Number.isSafeInteger(c.ttlSeconds)||c.ttlSeconds<60||c.ttlSeconds>900||
  typeof c.origin!=='string')throw Error('Invalid synthetic browser config');
 const url=new URL(c.origin);
 if(url.protocol!=='https:'||url.origin!==c.origin)throw Error('Explicit HTTPS origin required');
 return c;
}
async function key(c,usage){return crypto.subtle.importKey('raw',encoder.encode(c.signingKey),{name:'HMAC',hash:'SHA-256'},false,[usage]);}
const message=p=>encoder.encode('dca800-dashboard-session-v1.'+p);
export async function issueSession(config,now){
 const c=await validateSessionConfig(config);
 if(!safeTime(now)||!safeTime(now+c.ttlSeconds*1000))throw Error('Invalid session time');
 const payload=b64(encoder.encode(JSON.stringify({version:1,accountId:c.accountId,ownerId:c.ownerId,origin:c.origin,issuedAt:now,expiresAt:now+c.ttlSeconds*1000,nonce:b64(crypto.getRandomValues(new Uint8Array(16)))})));
 const signature=b64(new Uint8Array(await crypto.subtle.sign('HMAC',await key(c,'sign'),message(payload))));
 return payload+'.'+signature;
}
export async function verifySession(config,value,now){
 try{
  const c=await validateSessionConfig(config);
  if(!safeTime(now)||typeof value!=='string'||value.length>1024||!/^[-_A-Za-z0-9]+\.[-_A-Za-z0-9]{43}$/.test(value))return false;
  const [payload,signature]=value.split('.');
  const sig=decode(signature);
  if(b64(sig)!==signature||!await crypto.subtle.verify('HMAC',await key(c,'verify'),sig,message(payload)))return false;
  const bytes=decode(payload);if(b64(bytes)!==payload)return false;
  const p=JSON.parse(decoder.decode(bytes));
  return p?.version===1&&p.accountId===c.accountId&&p.ownerId===c.ownerId&&p.origin===c.origin&&
   safeTime(p.issuedAt)&&safeTime(p.expiresAt)&&p.issuedAt<=now&&now<p.expiresAt&&p.expiresAt-p.issuedAt===c.ttlSeconds*1000&&
   typeof p.nonce==='string'&&/^[A-Za-z0-9_-]{22}$/.test(p.nonce);
 }catch{return false;}
}
export function readSessionCookie(request){
 const cookies=(request.headers.get('Cookie')??'').split(';').map(x=>x.trim()).filter(x=>x.startsWith(COOKIE+'='));
 return cookies.length===1?cookies[0].slice(COOKIE.length+1):null;
}
export const sessionCookie=(value,ttl)=>COOKIE+'='+value+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+ttl;

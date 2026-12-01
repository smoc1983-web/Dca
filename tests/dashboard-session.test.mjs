import test from 'node:test';
import assert from 'node:assert/strict';
import {COOKIE,issueSession,verifySession,readSessionCookie,sessionCookie} from '../cloudflare/dashboard-session.mjs';
import worker from '../cloudflare/development-dashboard-browser.mjs';
const c={synthetic:true,accountId:'a',ownerId:'owner',origin:'https://fixture.test',signingKey:'A'.repeat(43),gatewayToken:'B'.repeat(43),ttlSeconds:60,ratePolicy:{windowMs:60000,readLimit:10,issueLimit:10}};
const now=Date.UTC(2026,11,1);
test('signed session expires at exact cutoff and is bound to owner, account, origin and signing key',async()=>{
 const v=await issueSession(c,now);assert.equal(await verifySession(c,v,now),true);
 assert.equal(await verifySession(c,v,now+59999),true);assert.equal(await verifySession(c,v,now+60000),false);
 assert.equal(await verifySession(c,v,now-1),false);
 for(const over of [{accountId:'b'},{ownerId:'other'},{origin:'https://other.test'},{signingKey:'C'.repeat(43)},{ttlSeconds:120}]){
  assert.equal(await verifySession({...c,...over},v,now),false);
 }
 const [p,s]=v.split('.');assert.equal(await verifySession(c,p+'.'+(s[0]==='A'?'B':'A')+s.slice(1),now),false);
});
test('sessions are unique and cookie attributes are hardened; duplicates rejected',async()=>{
 const a=await issueSession(c,now),b=await issueSession(c,now);assert.notEqual(a,b);
 assert.match(sessionCookie(a,60),/; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=60$/);
 const request=new Request(c.origin,{headers:{Cookie:COOKIE+'='+a+'; '+COOKIE+'='+b}});
 assert.equal(readSessionCookie(request),null);
 assert.equal(readSessionCookie(new Request(c.origin,{headers:{Cookie:'x=y; '+COOKIE+'='+a}})),a);
});
test('invalid config and shared signing/gateway keys fail closed',async()=>{
 for(const over of [{ttlSeconds:901},{origin:'http://fixture.test'},{origin:'https://fixture.test/path'},{signingKey:c.gatewayToken},{synthetic:false}]){
  await assert.rejects(issueSession({...c,...over},now));
 }
});
test('browser handler rejects wrong route, method, origin, no session and untrusted gateway',async()=>{
 const env={DEV_BROWSER_MODE:'synthetic',DEV_BROWSER_CONFIG:c};
 const req=(path,init)=>new Request(c.origin+path,init);
 for(const [request,code] of [[req('/synthetic/browser/page'),401],[req('/synthetic/browser/page?account=b'),404],[req('/synthetic/browser/page',{method:'POST'}),405],[req('/synthetic/browser/session'),405],[req('/synthetic/browser/session',{method:'POST'}),401],[new Request('https://other.test/synthetic/browser/page'),404],[req('/synthetic/browser/session',{method:'POST',headers:{Authorization:'Bearer '+c.gatewayToken,Origin:c.origin}}),400]]){
  const r=await worker.fetch(request,env);assert.equal(r.status,code);assert.equal(r.headers.get('Cache-Control'),'no-store');assert.ok(!(await r.text()).includes(c.gatewayToken));
 }
});

test('gateway accepts a zero-length stream but refuses any payload',async()=>{
 const env={DEV_BROWSER_MODE:'synthetic',DEV_BROWSER_CONFIG:c,DEV_BROWSER_DB:{prepare:()=>({first:async()=>({account_id:'a'}),bind(){return this;},async run(){return {meta:{changes:1}};}})}};
 const post=body=>new Request(c.origin+'/synthetic/browser/session',{method:'POST',headers:{Authorization:'Bearer '+c.gatewayToken},body});
 for(const body of [undefined,'',new Uint8Array(0)]){
  const r=await worker.fetch(post(body),env);assert.equal(r.status,303);assert.match(r.headers.get('Set-Cookie'),/HttpOnly/);
 }
 for(const body of [' ', '{}',new Uint8Array([0])]){
  const r=await worker.fetch(post(body),env);assert.equal(r.status,400);assert.equal(r.headers.get('Set-Cookie'),null);
 }
});

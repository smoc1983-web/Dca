import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../cloudflare/development-telegram.mjs';
const secret='A'.repeat(43),url='https://fixture/synthetic/telegram/update';
const env={DEV_TELEGRAM_MODE:'synthetic',DEV_TELEGRAM_CONFIG:{synthetic:true,secret}};
const post=(body,headers={})=>new Request(url,{method:'POST',headers:{'Content-Type':'application/json','X-Telegram-Bot-Api-Secret-Token':secret,...headers},body});
test('synthetic ingress refuses wrong routes modes and methods',async()=>{
 for(const [request,e,code] of [[new Request(url),env,405],[new Request(url+'?account=b'),env,404],[new Request(url),{},404],[new Request('https://fixture/telegram'),env,404]]){
  const res=await worker.fetch(request,e);assert.equal(res.status,code);assert.equal(res.headers.get('Cache-Control'),'no-store');
 }
});
test('invalid secret refused before JSON or storage access',async()=>{
 const r=await worker.fetch(post('not json',{'X-Telegram-Bot-Api-Secret-Token':'B'.repeat(43)}),env);
 assert.equal(r.status,401);assert.deepEqual(await r.json(),{status:'unauthorized'});
});
test('malformed, oversize and wrong media type refused before storage',async()=>{
 for(const request of [post('{'),post('[]'),post('null'),post(JSON.stringify({x:'x'.repeat(8192)})),post('{}',{'Content-Type':'text/plain'})]){
  const r=await worker.fetch(request,env);assert.equal(r.status,400);assert.deepEqual(await r.json(),{status:'invalid-update'});
 }
});
test('unavailable config or storage never emits secrets or raw errors',async()=>{
 for(const e of [{...env,DEV_TELEGRAM_CONFIG:{}},env]){
  const res=await worker.fetch(post('{}'),e);assert.equal(res.status,503);assert.deepEqual(await res.json(),{status:'unavailable'});
 }
});

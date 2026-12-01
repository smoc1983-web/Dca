import test from 'node:test';
import assert from 'node:assert/strict';
import {projectDashboard,readDashboard} from '../cloudflare/dashboard-read.mjs';
import worker from '../cloudflare/development-dashboard.mjs';
const now=Date.UTC(2026,11,1),token='A'.repeat(43),url='https://fixture/synthetic/dashboard';
const empty=()=>({now,cash:{opening:null,observation:null,revision:0},ledger:{revision:0,executions:[],cycles:[]},budget:{state:null},summary:null});
test('empty dashboard uses null balance and unavailable market, stale historical rating',()=>{
 const v=projectDashboard(empty());
 assert.equal(v.balances,null);assert.equal(v.positions.total,0);assert.equal(v.statistics.manual.realizedPnl,'0');
 assert.equal(v.rating.rows.length,11);assert.equal(v.rating.freshness,'stale');assert.equal(v.market.status,'unavailable');
 assert.equal(v.tradeAuthorized,false);assert.equal(v.synthetic,true);
});
test('projection separates model and manual exact sums, caps positions and excludes private identifiers',()=>{
 const f=empty();f.ledger.cycles=Array.from({length:42},(_,i)=>({source:i===0?'manual':'model',symbol:'ADAUSDT',tf:'5m',cycleId:'private-id',closedAt:null,lastTime:now,executions:1,exact:{quantity:'0.2',averageEntry:'100',cost:'20.02',realized:'0.1',feesQuote:'0.02'}}));
 const v=projectDashboard(f);
 assert.equal(v.statistics.manual.realizedPnl,'0.1');assert.equal(v.statistics.model.realizedPnl,'4.1');
 assert.equal(v.positions.total,42);assert.equal(v.positions.shown,40);assert.equal(v.positions.rows[0].markPrice,null);
 assert.ok(!JSON.stringify(v).includes('private-id'));
});
test('future executions rejected and wrong account blocked before reading journals',async()=>{
 const f=empty();f.ledger.executions=[{execution:{time:now+1}}];
 assert.throws(()=>projectDashboard(f),/time/);
 const db={prepare:()=>({first:async()=>({account_id:'b'})})};
 await assert.rejects(readDashboard(db,{synthetic:true,accountId:'a',now}),/scope/);
});
test('dashboard HTTP is GET-only, authenticated, no-store and fail closed',async()=>{
 const env={DEV_DASHBOARD_MODE:'synthetic',DEV_DASHBOARD_CONFIG:{synthetic:true,accountId:'a',token}};
 for(const [request,e,code] of [[new Request(url),{},404],[new Request(url+'?account=b'),env,404],[new Request(url,{method:'POST'}),env,405],[new Request(url),env,401],[new Request(url,{headers:{Authorization:'Bearer '+token}}),env,503]]){
  const r=await worker.fetch(request,e);assert.equal(r.status,code);assert.equal(r.headers.get('Cache-Control'),'no-store');assert.ok(!(await r.text()).includes(token));
 }
});

test('server API verifies bearer and account before quota and stops before journal on 429',async()=>{
 const calls=[],policy={windowMs:1000,readLimit:1};
 const db={prepare(sql){
  calls.push(sql);
  if(sql.startsWith('SELECT account_id'))return {first:async()=>({account_id:'a'})};
  if(sql.startsWith('INSERT INTO dev_dashboard_api_rate'))return {bind(){return this;},async run(){return {meta:{changes:0}};}};
  throw Error('Unexpected journal read');
 }};
 const env={DEV_DASHBOARD_MODE:'synthetic',DEV_DASHBOARD_CONFIG:{synthetic:true,accountId:'a',token,ratePolicy:policy},DEV_DASHBOARD_DB:db};
 const req=(auth,path=url)=>new Request(path,{headers:auth?{Authorization:'Bearer '+auth}:{}});
 assert.equal((await worker.fetch(req('B'.repeat(43)),env)).status,401);assert.equal(calls.length,0);
 const wrong={...env,DEV_DASHBOARD_CONFIG:{...env.DEV_DASHBOARD_CONFIG,accountId:'b'}};
 assert.equal((await worker.fetch(req(token),wrong)).status,503);assert.equal(calls.length,1);
 for(const path of [url,url+'/page']){
  const r=await worker.fetch(req(token,path),env);assert.equal(r.status,429);assert.equal(r.headers.get('Retry-After'),'1');assert.equal(r.headers.get('Cache-Control'),'no-store');
 }
 assert.equal(calls.length,5);
 assert.equal((await worker.fetch(req(token),{...env,DEV_DASHBOARD_CONFIG:{...env.DEV_DASHBOARD_CONFIG,ratePolicy:null}})).status,503);
 assert.equal(calls.length,5);
});

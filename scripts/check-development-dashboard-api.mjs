// Real Workerd + synthetic D1: both server API representations share one read quota.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {BudgetStore} from '../cloudflare/budget-store.mjs';
import {CashStore} from '../cloudflare/cash-store.mjs';
import {TradeLedgerStore} from '../cloudflare/trade-store.mjs';
import {DashboardRate} from '../cloudflare/dashboard-rate.mjs';
const {Miniflare}=createRequire(import.meta.url)('miniflare');
const root=fileURLToPath(new URL('../',import.meta.url));
const url='https://api.fixture/synthetic/dashboard',accountId='a',token='A'.repeat(43);
const config={synthetic:true,accountId,token,ratePolicy:{windowMs:60000,readLimit:3}};
let outbound=0;
const mf=new Miniflare({modules:true,modulesRoot:root,scriptPath:root+'cloudflare/development-dashboard.mjs',compatibilityDate:'2026-07-30',
 bindings:{DEV_DASHBOARD_MODE:'synthetic',DEV_DASHBOARD_CONFIG:config},d1Databases:{DEV_DASHBOARD_DB:'dashboard-api'},
 outboundService:()=>{outbound++;return new Response(null,{status:500});}});
try{
 const db=await mf.getD1Database('DEV_DASHBOARD_DB');
 for(const name of ['trade-ledger-schema','development-ledger-account-schema','budget-store-schema','cash-store-schema','dashboard-rate-schema']){
  const statements=readFileSync(new URL('../cloudflare/'+name+'.sql',import.meta.url),'utf8').replace(/^[ \t]*--[^\r\n]*$/gm,'').split(/(?=^CREATE )/m).map(s=>s.trim()).filter(s=>s.startsWith('CREATE '));
  await db.batch(statements.map(s=>db.prepare(s)));
 }
 await db.prepare('INSERT INTO dev_ledger_account VALUES(1,?)').bind(accountId).run();
 const b=new BudgetStore(db),c=new CashStore(db),ledger=new TradeLedgerStore(db),now=Date.now();
 const cmd=(kind,opId,expectedRevision,fields)=>({kind,opId,expectedRevision,actor:'synthetic',recordedAt:now,confirmed:true,...fields});
 await b.apply(cmd('init','init',null,{cashGuardMaxAgeMs:3600000,settings:{policy:'equal-slots-v1',capital:'800',freeCash:'800',maxCycles:1,feeRate:'0.001'}}));
 await c.write(cmd('opening','opening',0,{time:now,cash:'800',noOpeningPositions:true}));
 await c.write(cmd('observe','obs',1,{time:now,free:'800',locked:'0',completeHistory:true}));
 const before=await b.snapshot(),cashBefore=await c.load(),ledgerBefore=await ledger.snapshot();
 const get=(path=url,auth=token)=>mf.dispatchFetch(path,{headers:{Authorization:'Bearer '+auth}});
 assert.equal((await get(url,'B'.repeat(43))).status,401);
 assert.equal((await get(url+'?account=b')).status,404);
 assert.equal((await mf.dispatchFetch(url,{method:'POST',headers:{Authorization:'Bearer '+token}})).status,405);
 assert.equal((await db.prepare('SELECT COUNT(*) n FROM dev_dashboard_api_rate').first()).n,0);
 const json=await get();assert.equal(json.status,200);assert.equal((await json.json()).balances.allocatedCapital,'800');
 const html=await get(url+'/page');assert.equal(html.status,200);assert.match(await html.text(),/800 USDT/);
 const race=await Promise.all(Array.from({length:6},(_,i)=>get(i%2?url:url+'/page')));
 assert.equal(race.filter(r=>r.status===200).length,1);assert.equal(race.filter(r=>r.status===429).length,5);
 for(const res of race.filter(r=>r.status===429)){assert.equal(res.headers.get('Retry-After'),'60');assert.equal(res.headers.get('Cache-Control'),'no-store');}
 const browser=new DashboardRate(db,{synthetic:true,accountId,policy:{windowMs:60000,readLimit:1,issueLimit:1}});
 assert.equal((await browser.admit({bucket:'read',now:Date.now()})).allowed,true);
 assert.equal((await db.prepare('SELECT used FROM dev_dashboard_api_rate').first()).used,3);
 assert.deepEqual(await b.snapshot(),before);assert.deepEqual(await c.load(),cashBefore);assert.deepEqual(await ledger.snapshot(),ledgerBefore);assert.equal(outbound,0);
 console.log('Server dashboard API: shared JSON/HTML quota, isolated browser quota, no journal changes or outbound');
}finally{await mf.dispose();}

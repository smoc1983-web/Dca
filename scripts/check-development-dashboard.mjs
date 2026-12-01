// Workerd HTTP + D1 acceptance. No outbound traffic and no production bindings.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {BudgetStore} from '../cloudflare/budget-store.mjs';
import {CashStore} from '../cloudflare/cash-store.mjs';
import {TradeLedgerStore} from '../cloudflare/trade-store.mjs';
import {SourceMetrics} from '../cloudflare/source-metrics.mjs';
import {DeliveryAudit} from '../cloudflare/delivery-audit.mjs';
import {COOKIE} from '../cloudflare/dashboard-session.mjs';
const {Miniflare}=createRequire(import.meta.url)('miniflare');
const root=fileURLToPath(new URL('../',import.meta.url));
const origin='https://dashboard.fixture',accountId='a',gatewayToken='B'.repeat(43);
const config={synthetic:true,accountId,ownerId:'owner',origin,signingKey:'A'.repeat(43),gatewayToken,ttlSeconds:60,ratePolicy:{windowMs:60000,readLimit:12,issueLimit:2},healthPolicy:{maxTickAgeMs:120000,candleGraceMs:60000,pendingAgeMs:60000,dailyGraceMs:60000,dailyEnabled:false,sourceWindowMs:86400000}};
let outbound=0;
const mf=new Miniflare({modules:true,modulesRoot:root,scriptPath:root+'cloudflare/development-dashboard-browser.mjs',compatibilityDate:'2026-07-30',
 bindings:{DEV_BROWSER_MODE:'synthetic',DEV_BROWSER_CONFIG:config},d1Databases:{DEV_BROWSER_DB:'dashboard',DEV_BROWSER_MONITOR_DB:'monitor'},
 outboundService:()=>{outbound++;return new Response(null,{status:500});}});
try{
 const db=await mf.getD1Database('DEV_BROWSER_DB');
 for(const name of ['trade-ledger-schema','development-ledger-account-schema','budget-store-schema','cash-store-schema','dashboard-rate-schema']){
  const statements=readFileSync(new URL('../cloudflare/'+name+'.sql',import.meta.url),'utf8').split(/(?=^CREATE )/m).filter(s=>s.startsWith('CREATE ')).map(s=>s.trim());
  await db.batch(statements.map(s=>db.prepare(s)));
 }
 await db.prepare('INSERT INTO dev_ledger_account VALUES(1,?)').bind(accountId).run();
 const b=new BudgetStore(db),c=new CashStore(db),now=Date.now();
 const cmd=(kind,opId,expectedRevision,fields)=>({kind,opId,expectedRevision,actor:'synthetic',recordedAt:now,confirmed:true,...fields});
 await b.apply(cmd('init','init',null,{cashGuardMaxAgeMs:3600000,settings:{policy:'equal-slots-v1',capital:'800',freeCash:'800',maxCycles:1,feeRate:'0.001'}}));
 await c.write(cmd('opening','opening',0,{time:now,cash:'800',noOpeningPositions:true}));
 await c.write(cmd('observe','obs',1,{time:now,free:'800',locked:'0',completeHistory:true}));
 const monitor=await mf.getD1Database('DEV_BROWSER_MONITOR_DB');
 for(const name of ['trade-ledger-schema','development-ledger-account-schema','schema','operational-telemetry-schema']){
  const statements=readFileSync(new URL('../cloudflare/'+name+'.sql',import.meta.url),'utf8').split(/(?=^CREATE )/m).filter(s=>s.startsWith('CREATE ')).map(s=>s.trim());
  await monitor.batch(statements.map(s=>monitor.prepare(s)));
 }
 await monitor.prepare('INSERT INTO dev_ledger_account VALUES(1,?)').bind(accountId).run();
 await monitor.batch([monitor.prepare("INSERT INTO control VALUES(1,'live','test')"),monitor.prepare('INSERT INTO runs VALUES(?,?,?,?)').bind(Math.floor(now/60000),11,2,now)]);
 await new SourceMetrics(monitor).record({synthetic:true,id:'private-sample',source:'binance-vision',operation:'klines',startedAt:now-1,endedAt:now,httpStatus:429});
 const delivery=new DeliveryAudit(monitor);
 await delivery.record({synthetic:true,signalId:'private-signal',eventId:'private-enqueue',expectedRevision:0,kind:'enqueue',at:now});
 const before=await b.snapshot(),cashBefore=await c.load();
 const page=origin+'/synthetic/browser/page',session=origin+'/synthetic/browser/session';
 assert.equal((await mf.dispatchFetch(page)).status,401);
 const rejected=await mf.dispatchFetch(session,{method:'POST',body:'{}',redirect:'manual',headers:{Authorization:'Bearer '+gatewayToken}});
 assert.equal(rejected.status,400);assert.equal(rejected.headers.get('Set-Cookie'),null);
 const issued=await mf.dispatchFetch(session,{method:'POST',redirect:'manual',headers:{Authorization:'Bearer '+gatewayToken}});
 assert.equal(issued.status,303);assert.equal(issued.headers.get('Location'),'/synthetic/browser/page');
 const cookie=issued.headers.get('Set-Cookie');assert.match(cookie,/Secure; HttpOnly; SameSite=Strict/);
 const credential=cookie.split(';')[0];
 const res=await mf.dispatchFetch(page,{headers:{Cookie:credential}});
 assert.equal(res.status,200);assert.equal(res.headers.get('Cache-Control'),'no-store');assert.match(res.headers.get('Content-Type'),/text\/html/);
 assert.match(res.headers.get('Content-Security-Policy'),/default-src 'none'/);
 const html=await res.text();assert.ok(html.includes('800 USDT'));assert.ok(html.includes('Свечи недоступны'));assert.ok(!html.includes(gatewayToken));assert.ok(!html.includes(config.signingKey));
 assert.equal((await mf.dispatchFetch(page,{headers:{Cookie:credential+'; '+credential}})).status,401);
 assert.equal((await mf.dispatchFetch(page,{headers:{Cookie:COOKIE+'=invalid'}})).status,401);
 assert.deepEqual(await b.snapshot(),before);assert.deepEqual(await c.load(),cashBefore);assert.equal(outbound,0);
 const healthUrl=origin+'/synthetic/browser/health';
 assert.equal((await mf.dispatchFetch(healthUrl)).status,401);
 const healthRes=await mf.dispatchFetch(healthUrl,{headers:{Cookie:credential}});
 assert.equal(healthRes.status,200);const healthHtml=await healthRes.text();
 assert.match(healthHtml,/Требуется внимание/);assert.match(healthHtml,/binance-vision/);assert.match(healthHtml,/Отсутствуют модели/);
 assert.doesNotMatch(healthHtml,/private-sample|private-signal|private-enqueue/);
 assert.equal((await monitor.prepare('SELECT COUNT(*) n FROM dev_delivery_audit').first()).n,1);
 const history=origin+'/synthetic/browser/history',headers={Cookie:credential};
 assert.equal((await mf.dispatchFetch(history)).status,401);
 assert.equal((await mf.dispatchFetch(history+'?account=b',{headers})).status,400);
 assert.equal((await mf.dispatchFetch(history+'?limit=51',{headers})).status,400);
 assert.match(await (await mf.dispatchFetch(history,{headers})).text(),/нет исполнений/);
 const ledger=new TradeLedgerStore(db);
 const e={source:'manual',confirmed:true,id:'private-receipt',cycleId:'private-cycle',symbol:'ADAUSDT',baseAsset:'ADA',quoteAsset:'USDT',tf:'5m',time:now,side:'buy',price:'100',quantity:'0.2',fee:'0.02',feeAsset:'USDT',dca:0};
 await ledger.write({kind:'fill',opId:'private-op',actor:'private-actor',recordedAt:now,execution:e});
 await ledger.write({kind:'fill',opId:'model-op',actor:'fixture',recordedAt:now,execution:{...e,source:'model',id:'model-receipt',cycleId:'model-cycle'}});
 const firstHistory=await mf.dispatchFetch(history+'?limit=1',{headers});
 assert.equal(firstHistory.status,200);const h1=await firstHistory.text();
 assert.match(h1,/Модельное исполнение/);assert.match(h1,/before=2&amp;revision=2/);
 await ledger.write({kind:'correct',opId:'private-correction',actor:'private-actor',recordedAt:now,expectedVersion:1,reason:'private-reason',execution:{...e,price:'101'}});
 const rev=(await ledger.snapshot()).revision;
 const h2=await (await mf.dispatchFetch(history+'?limit=1&before=2&revision=2',{headers})).text();
 assert.match(h2,/Ручное исполнение/);assert.match(h2,/100 USDT/);assert.doesNotMatch(h2,/101 USDT|private-/);
 const updated=await (await mf.dispatchFetch(history,{headers})).text();
 assert.match(updated,/101 USDT/);assert.doesNotMatch(updated,/private-/);
 assert.equal((await ledger.snapshot()).revision,rev);assert.equal(outbound,0);
 const chartUrl=origin+'/synthetic/browser/chart';
 assert.equal((await mf.dispatchFetch(chartUrl)).status,401);
 const chartRes=await mf.dispatchFetch(chartUrl+'?key=ADAUSDT%3A5m',{headers});
 assert.equal(chartRes.status,200);assert.match(await chartRes.text(),/Свечи недоступны/);
 assert.equal((await mf.dispatchFetch(chartUrl+'?key=SUIUSDT%3A5m',{headers})).status,400);
 // Ten authenticated read attempts consumed, including invalid query parameters.
 const counts=await db.prepare("SELECT bucket,used FROM dev_dashboard_rate ORDER BY bucket").all();
 assert.deepEqual(counts.results,[{bucket:'issue',used:1},{bucket:'read',used:10}]);
 const issued2=await mf.dispatchFetch(session,{method:'POST',redirect:'manual',headers:{Authorization:'Bearer '+gatewayToken}});
 assert.equal(issued2.status,303);
 const credential2=issued2.headers.get('Set-Cookie').split(';')[0];
 const issued3=await mf.dispatchFetch(session,{method:'POST',redirect:'manual',headers:{Authorization:'Bearer '+gatewayToken}});
 assert.equal(issued3.status,429);assert.equal(issued3.headers.get('Set-Cookie'),null);
 const race=await Promise.all([credential,credential2,credential,credential2].map(Cookie=>mf.dispatchFetch(history,{headers:{Cookie}})));
 assert.equal(race.filter(r=>r.status===200).length,2);
 assert.equal(race.filter(r=>r.status===429).length,2);
 assert.ok(race.filter(r=>r.status===429).every(r=>r.headers.get('Retry-After')==='60'));
 assert.equal((await ledger.snapshot()).revision,rev);assert.equal(outbound,0);
 console.log('Dashboard browser: isolated signed session, protected HTML, zero journal writes and zero outbound');
}finally{await mf.dispose();}

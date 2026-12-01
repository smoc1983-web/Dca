// Optional isolated D1 emulator check. Requires Miniflare on NODE_PATH.
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {IsolatedPreflightStore} from '../cloudflare/isolated-preflight-store.mjs';
import {readHealth} from '../cloudflare/health-read.mjs';
import {SourceMetrics,observeSourceRequest} from '../cloudflare/source-metrics.mjs';
import {DeliveryAudit} from '../cloudflare/delivery-audit.mjs';
import {HealthNotices} from '../cloudflare/health-notices.mjs';
import {TelegramClaimStore} from '../cloudflare/telegram-claim-store.mjs';
import {createTelegramCommandReader} from '../cloudflare/telegram-command-read.mjs';
const {Miniflare}=createRequire(import.meta.url)('miniflare');
const mf=new Miniflare({modules:true,script:'export default {}',d1Databases:['DB']});
try {
 const db=await mf.getD1Database('DB');
 for(const name of ['schema','futures-store-schema','isolated-collateral-schema','isolated-preflight-schema','operational-telemetry-schema','telegram-claim-schema']){
  const sql=readFileSync(new URL('../cloudflare/'+name+'.sql',import.meta.url),'utf8');
  await db.batch(sql.trim().split(/;\r?\n/).map(x=>x.trim()).filter(Boolean).map(x=>db.prepare(x)));
 }
 const s=new IsolatedPreflightStore(db);
 const scope={mode:'isolated',venue:'test',accountId:'a',synthetic:true};
 const snapshot={...scope,reconciliationMaxAgeMs:10,observedAt:10,freeCollateral:'100',dcaReserve:'60',protectionCap:'30',positions:[]};
 await s.futures.bindAccount(scope);
 await s.collateral.initialize(snapshot);
 await assert.rejects(s.collateral.write({...scope,manual:true,expectedRevision:0,opId:'before-obs',time:11,kind:'request',requestId:'r',cycleId:'missing',amount:'1'}),/reconciliation required/);
 await s.collateral.write({...scope,manual:true,expectedRevision:0,opId:'obs',time:20,kind:'reconcile',
  maxAgeMs:10,observation:{...snapshot,confirmed:true,complete:true,observedAt:20}});
 const request={decisionId:'d',synthetic:true,account:scope,expected:{futuresRevision:0,collateralRevision:1},
  action:{kind:'START',step:0,cycleId:'new',symbol:'BTCUSDT',leverage:2},now:21,maxAgeMs:10};
 const output=await Promise.all([s.record(request),s.record(request)]);
 assert.equal(output.filter(r=>r.audit==='stored').length,1);
 assert.equal(output.filter(r=>r.reasons.includes('decision-already-recorded')).length,1);
 assert.ok(output.every(r=>r.recommendationAllowed===false));
 const now=Date.parse('2026-11-27T02:02:00Z');
 await db.batch([db.prepare("INSERT INTO control VALUES(1,'live','test')"),
  db.prepare('INSERT INTO runs VALUES(?,?,?,?)').bind(now/60_000,0,0,null)]);
 const health=await readHealth(db,{now,maxTickAgeMs:180000,candleGraceMs:30000,pendingAgeMs:60000,dailyEnabled:false,dailyGraceMs:120000});
 assert.equal(health.status,'healthy');
 const metrics=new SourceMetrics(db);
 const outcome=await observeSourceRequest(metrics,{synthetic:true,id:'mock-429',source:'binance-vision',operation:'klines'},()=>({status:429}),()=>now);
 assert.equal(outcome.recorded,true);
 assert.equal((await metrics.read({now,windowMs:1000})).samples[0].outcome,'rate-limited');
 const delivery=new DeliveryAudit(db);
 const signal={synthetic:true,signalId:'mock-signal',at:now};
 await delivery.record({...signal,eventId:'enqueued',expectedRevision:0,kind:'enqueue'});
 const attempts=await Promise.all(['first','second'].map(eventId=>
  delivery.record({...signal,eventId,expectedRevision:1,kind:'claim'})));
 assert.deepEqual(attempts.map(r=>r.result).sort(),['stale','stored']);
 await delivery.record({...signal,eventId:'unknown',expectedRevision:2,kind:'outcome-unknown'});
 assert.equal((await delivery.read({now,maxSendingAgeMs:1000})).needsReview,true);
 const notices=new HealthNotices(db);
 const incident={synthetic:true,now,health:{status:'degraded'},cooldownMs:1000};
 const claims=await Promise.all([notices.claim(incident),notices.claim(incident)]);
 assert.equal(claims.filter(r=>r.result==='recorded'&&r.kind==='incident').length,1);
 assert.equal((await notices.claim({...incident,health})).result,'rate-limited');
 assert.equal((await notices.claim({...incident,health,now:now+1000})).kind,'recovered');
 assert.equal((await db.prepare('SELECT COUNT(*) AS count FROM alerts').first()).count,0);
 const commandPolicy={synthetic:true,botScope:'fixture',limit:2,windowMs:1000};
 const commands=new TelegramClaimStore(db,commandPolicy),other=new TelegramClaimStore(db,commandPolicy);
 const commandResults=await Promise.all([1,2,3,4].map((updateId,i)=>(i%2?commands:other).claim({updateId,now})));
 assert.equal(commandResults.filter(x=>x==='claimed').length,2);
 assert.equal(commandResults.filter(x=>x==='rate-limited').length,2);
 assert.equal(await new TelegramClaimStore(db,commandPolicy).claim({updateId:3,now:now+1000}),'duplicate');
 assert.equal(await commands.claim({updateId:5,now:now+1000}),'claimed');
 await db.batch([db.prepare('CREATE TABLE dev_ledger_account(singleton INTEGER PRIMARY KEY,account_id TEXT NOT NULL)'),db.prepare("INSERT INTO dev_ledger_account VALUES(1,'a')")]);
 const readCommands=createTelegramCommandReader({synthetic:true,accountId:'a',ledgerDb:db,monitorDb:db,healthPolicy:{maxTickAgeMs:180000,candleGraceMs:30000,pendingAgeMs:60000,dailyEnabled:false,dailyGraceMs:120000,sourceWindowMs:1000}});
 assert.match((await readCommands({command:'health',now})).text,/binance-vision: OK 0, ошибок 1/);
 assert.match((await readCommands({command:'status',now})).text,/Отсутствуют: 11/);
 assert.match((await readCommands({command:'rating',now:Date.UTC(2026,11,1)})).text,/Данные устарели/);
 console.log('Miniflare D1: synthetic preflight, health, source metrics, delivery transitions and notices passed');
} finally {await mf.dispose();}

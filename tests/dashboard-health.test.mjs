import test from 'node:test';
import assert from 'node:assert/strict';
import {projectDashboardHealth,readDashboardHealth} from '../cloudflare/dashboard-health.mjs';
import {renderHealthPage} from '../cloudflare/dashboard-page.mjs';
const now=Date.UTC(2026,11,1),windowMs=86400000;
test('unavailable and empty telemetry are explicit, not healthy or zero deliveries',()=>{
 const v=projectDashboardHealth({now,windowMs,health:{status:'unavailable'},metrics:{status:'no-samples'},delivery:{status:'unavailable'}});
 assert.equal(v.health.status,'unavailable');assert.equal(v.delivery.counts,null);assert.equal(v.delivery.needsReview,null);
 const html=renderHealthPage(v);assert.match(html,/Диагностика недоступна/);assert.match(html,/Нет наблюдений/);assert.match(html,/Журнал доставки недоступен/);
});
test('source projection aggregates known outcomes and never emits arbitrary sample IDs',()=>{
 const v=projectDashboardHealth({now,windowMs,health:{status:'unavailable'},delivery:{status:'no-events',states:{},needsReview:false},
 metrics:{status:'available',samples:[{source:'binance-vision',outcome:'ok',count:3,lastAt:now},{source:'binance-vision',outcome:'rate-limited',count:2,lastAt:now,id:'private-id'},{source:'private-source',outcome:'ok',count:9}]}});
 assert.deepEqual(v.sources.rows,[{source:'binance-vision',ok:3,errors:2,rateLimited:2,restricted:0,lastAt:now}]);
 assert.doesNotMatch(JSON.stringify(v),/private-/);assert.match(renderHealthPage(v),/Нет событий доставки/);
});
test('monitoring account marker verified before telemetry reads',async()=>{
 const db=id=>({prepare:sql=>{assert.match(sql,/dev_ledger_account/);return {first:async()=>({account_id:id})};}});
 await assert.rejects(readDashboardHealth(db('a'),db('b'),{synthetic:true,accountId:'a',now,policy:{maxTickAgeMs:1,candleGraceMs:1,pendingAgeMs:1,dailyGraceMs:1,dailyEnabled:false,sourceWindowMs:1}}),/scope/);
});

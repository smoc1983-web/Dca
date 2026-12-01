import test from 'node:test';
import assert from 'node:assert/strict';
import {chartKey,projectChart,readDashboardChart} from '../cloudflare/dashboard-chart.mjs';
import {renderChartPage} from '../cloudflare/dashboard-page.mjs';
const now=Date.UTC(2026,11,1),key='ADAUSDT:5m',interval=300000;
const empty=()=>({now,key,ledger:{revision:0,executions:[],cycles:[]},summary:null});
const candles=()=>({synthetic:true,key,candles:[{time:now-2*interval,open:'100',high:'102',low:'99',close:'101'},{time:now-interval,open:'101',high:'102',low:'95',close:'96'}]});
test('chart pair validation and missing market never invents candles',()=>{
 assert.equal(chartKey(new URLSearchParams()),key);
 for(const q of ['key=SUIUSDT:5m','key=ADAUSDT:5m&key=ADAUSDT:5m','account=a'])assert.throws(()=>chartKey(new URLSearchParams(q)),/Invalid/);
 const v=projectChart(empty());assert.equal(v.market.status,'unavailable');assert.deepEqual(v.market.candles,[]);
 assert.match(renderChartPage(v),/Свечи недоступны/);assert.doesNotMatch(renderChartPage(v),/<svg/);
});
test('closed contiguous candles, OHLC and explicit fixture required',()=>{
 const f=empty();f.series=candles();
 assert.equal(projectChart(f).market.status,'available');
 assert.equal(projectChart({...f,now:now+3*interval}).market.status,'stale');
 for(const mutate of [s=>s.synthetic=false,s=>s.key='TRXUSDT:15m',s=>s.candles[1].time+=interval,s=>s.candles[0].high='90',s=>s.candles[0].low='0',s=>s.candles[1].time-=interval]){
  const s=candles();mutate(s);assert.throws(()=>projectChart({...f,series:s}));
 }
 assert.match(renderChartPage(projectChart(f)),/<svg/);assert.match(renderChartPage(projectChart(f)),/Синтетические свечи/);
});
test('actual steps and next level separate; flagged plan suppresses calculated levels',()=>{
 const f=empty();f.series=candles();f.ledger.cycles=[{source:'manual',cycleId:'private-id',symbol:'ADAUSDT',tf:'5m',closedAt:null,exact:{averageEntry:'97.5'}}];
 f.summary={flags:[],deficit:'0',cycles:[{cycleId:'private-id',symbol:'ADAUSDT',flags:[],steps:[{number:0,status:'complete',actualAverage:'100'},{number:1,status:'complete',actualAverage:'95'}],nextDca:{number:2,price:'89.3'},tp:{price:'100.43'}}]};
 const v=projectChart(f);assert.equal(v.cycles[0].steps[0].kind,'completed-step');assert.equal(v.cycles[0].steps[2].price,'89.3');assert.equal(v.cycles[0].steps[3].price,null);
 assert.equal(v.cycles[0].tp,'100.43');assert.doesNotMatch(JSON.stringify(v),/private-id/);
 f.summary.flags.push('REVIEW');const blocked=projectChart(f);assert.equal(blocked.cycles[0].steps[2].price,null);assert.equal(blocked.cycles[0].tp,null);
});
test('account scope checked before reading chart journals',async()=>{
 const db={prepare:sql=>{assert.match(sql,/dev_ledger_account/);return {first:async()=>({account_id:'b'})};}};
 await assert.rejects(readDashboardChart(db,{synthetic:true,accountId:'a',now,key}),/scope/);
});

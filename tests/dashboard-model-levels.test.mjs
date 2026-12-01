import test from 'node:test';
import assert from 'node:assert/strict';
import {projectModelLevels,readModelLevels} from '../cloudflare/dashboard-model-levels.mjs';
import {projectChart} from '../cloudflare/dashboard-chart.mjs';
import {renderChartPage} from '../cloudflare/dashboard-page.mjs';
import {roundedTarget} from '../cloudflare/watchlist-engine.mjs';
const now=Date.UTC(2026,11,1),key='ADAUSDT:5m',interval=300000;
function fixture(){
 const entry={symbol:'ADAUSDT',tf:'5m',params:{symbol:'ADAUSDT',drops:[.05,.06,.08,.10,.12],tp:.03,tick:.01},s:{lastTime:now-interval,qty:.4,average:97.5,dca:1,lastEntry:95,cycleStart:100,cycleStartedAt:now-2*interval},secret:'private-value'};
 return {key,now,row:{key,model:JSON.stringify(entry),next_close:now+interval,rev:7}};
}
test('model thresholds match engine and never merge with ledger fills',()=>{
 const f=fixture(),m=projectModelLevels(f);
 assert.equal(m.status,'open');assert.deepEqual(m.nextDca,{number:2,price:'89.3'});assert.equal(Number(m.tp),Number(roundedTarget(97.5,{tp:.03,tick:.01}).toPrecision(15)));
 assert.equal(m.startSignal,'100');assert.equal(m.lastEntry,'95');assert.equal(m.completedDca,1);
 const chart=projectChart({key,now,ledger:{revision:0,executions:[],cycles:[]},summary:null});
 const html=renderChartPage({...chart,modelState:m});
 assert.match(html,/Отдельное состояние модели/);assert.match(html,/DCA2 · 89.3 USDT/);assert.match(html,/С журналом не объединяется/);assert.doesNotMatch(html,/private-value/);
});
test('stale, invalid, missing, flat and completed ladder do not invent levels',()=>{
 const f=fixture();
 assert.deepEqual(projectModelLevels({...f,row:null}),{status:'missing'});
 assert.equal(projectModelLevels({...f,now:now+2*interval}).status,'open');
 const stale=projectModelLevels({...f,now:now+2*interval+1});assert.equal(stale.status,'stale');assert.equal(stale.nextDca,undefined);
 for(const mutate of [e=>e.s.lastTime+=1,e=>e.s.average=0,e=>e.s.dca=6,e=>e.params.drops[0]=1,e=>e.params.symbol='TRXUSDT',e=>e.s.cycleStartedAt=now,e=>e.retired=true]){
  const e=JSON.parse(f.row.model);mutate(e);assert.deepEqual(projectModelLevels({...f,row:{...f.row,model:JSON.stringify(e)}}),{status:'unavailable'});
 }
 const e=JSON.parse(f.row.model);e.s.qty=0;assert.equal(projectModelLevels({...f,row:{...f.row,model:JSON.stringify(e)}}).status,'flat');
 e.s.qty=.4;e.s.dca=5;e.s.cycleStartedAt=now-6*interval;
 const last=projectModelLevels({...f,row:{...f.row,model:JSON.stringify(e)}});assert.equal(last.status,'open');assert.equal(last.nextDca,null);
});
test('model read requires explicit scope and immutable marker before model access',async()=>{
 const f=fixture(),calls=[];
 const db={prepare(sql){calls.push(sql);return {bind(v){assert.equal(v,key);return this;},async first(){return sql.includes('dev_ledger_account')?{account_id:'a'}:f.row;}};}};
 await assert.rejects(readModelLevels(db,{synthetic:false,accountId:'a',key,now}));assert.equal(calls.length,0);
 await assert.rejects(readModelLevels(db,{synthetic:true,accountId:'b',key,now}),/scope/);assert.equal(calls.length,1);
 assert.equal((await readModelLevels(db,{synthetic:true,accountId:'a',key,now})).status,'open');assert.equal(calls.length,3);
});

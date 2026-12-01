import test from 'node:test';
import assert from 'node:assert/strict';
import {projectDashboard} from '../cloudflare/dashboard-read.mjs';
import {renderDashboardPage} from '../cloudflare/dashboard-page.mjs';
import worker from '../cloudflare/development-dashboard.mjs';
const now=Date.UTC(2026,11,1);
const empty=()=>projectDashboard({now,cash:{opening:null,observation:null,revision:0},ledger:{revision:0,executions:[],cycles:[]},budget:{state:null},summary:null});
test('responsive static page handles missing data and stale rating without external resources',()=>{
 const html=renderDashboardPage(empty());
 for(const text of ['lang="ru"','name="viewport"','@media(max-width:700px)','Бюджет не настроен','Свечи недоступны','В журнале нет открытых позиций','Рейтинг устарел','Не действующий счёт'])assert.ok(html.includes(text));
 assert.doesNotMatch(html,/<script|<form|https?:\/\/|<iframe/i);
});
test('renderer escapes untrusted fields and refuses non-synthetic snapshots',()=>{
 const v=empty();v.positions={total:1,shown:1,rows:[{source:'manual',symbol:'<img src=x onerror=alert(1)>',tf:'5m',quantity:'1',averageEntry:'100',cost:'100',realizedPnl:'0',lastExecutionAt:now}]};
 const html=renderDashboardPage(v);assert.match(html,/&lt;img/);assert.doesNotMatch(html,/<img/);
 assert.throws(()=>renderDashboardPage({...v,synthetic:false}),/Synthetic/);
});
test('HTML route requires server-side auth and rejects query parameters and writes',async()=>{
 const token='A'.repeat(43),env={DEV_DASHBOARD_MODE:'synthetic',DEV_DASHBOARD_CONFIG:{synthetic:true,accountId:'a',token}};
 const url='https://fixture/synthetic/dashboard/page';
 for(const [req,code] of [[new Request(url),401],[new Request(url+'?token='+token),404],[new Request(url,{method:'POST'}),405],[new Request(url,{headers:{Authorization:'Bearer '+token}}),503]]){
  const res=await worker.fetch(req,env);assert.equal(res.status,code);assert.equal(res.headers.get('Cache-Control'),'no-store');assert.ok(!(await res.text()).includes(token));
 }
});

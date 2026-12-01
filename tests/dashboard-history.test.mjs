import test from 'node:test';
import assert from 'node:assert/strict';
import {historyOptions,readDashboardHistory} from '../cloudflare/dashboard-history.mjs';
import {renderHistoryPage} from '../cloudflare/dashboard-page.mjs';
test('history limits, duplicate/unknown parameters and cursor shape validated',()=>{
 const parse=s=>historyOptions(new URLSearchParams(s));
 assert.deepEqual(parse(''),{limit:20});
 assert.deepEqual(parse('limit=2&before=8&revision=9'),{limit:2,before:8,revision:9});
 for(const s of ['limit=0','limit=51','limit=1&limit=2','account=b','before=2','revision=2','before=3&revision=2','before=0&revision=1','limit=01','revision=9007199254740992&before=1'])assert.throws(()=>parse(s),/Invalid/);
});
test('history account marker checked before query',async()=>{
 const db={prepare:sql=>{assert.match(sql,/dev_ledger_account/);return {first:async()=>({account_id:'b'})};}};
 await assert.rejects(readDashboardHistory(db,{synthetic:true,accountId:'a',now:1,options:{limit:20}}),/scope/);
});
test('history page distinguishes streams, escapes rows and pins pagination links',()=>{
 const v={version:'synthetic-dashboard-history-v1',synthetic:true,readOnly:true,revision:10,limit:2,next:{before:4,revision:10},rows:[{source:'manual',symbol:'<img>',tf:'5m',side:'buy',time:1,price:'1',quantity:'2',notional:'2',fee:'0',feeAsset:'USDT',feeQuote:'0',dca:0,version:2}]};
 const html=renderHistoryPage(v);
 assert.match(html,/Ручное исполнение/);assert.match(html,/&lt;img&gt;/);assert.doesNotMatch(html,/<img|<script/);
 assert.match(html,/limit=2&amp;before=4&amp;revision=10/);
 assert.match(renderHistoryPage({...v,rows:[],next:null}),/нет исполнений/);
 assert.throws(()=>renderHistoryPage({...v,synthetic:false}),/Synthetic/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {ARCHIVE_ROWS,ARCHIVE_END} from '../cloudflare/telegram-rating-archive.mjs';
import {createTelegramCommandReader} from '../cloudflare/telegram-command-read.mjs';
import {firstArchivedActive11} from '../scripts/active11-weekly-rating.mjs';
const now=Date.UTC(2026,11,1),policy={maxTickAgeMs:120000,candleGraceMs:60000,pendingAgeMs:60000,dailyGraceMs:60000,dailyEnabled:false,sourceWindowMs:86400000};
function db(account='a',{fail=false}={}){
 return {prepare(sql){return {async first(){assert.match(sql,/dev_ledger_account/);return {account_id:account};},bind(){return this;}};},async batch(){
  if(fail)throw Error('private error');
  return [[{mode:'live'}],[{minute:now/60000,failures:2}],[{minute:now/60000-1}],[{market_time:now-60000}],[],[],[]].map(results=>({results}));
 }};
}
const reader=(over={})=>createTelegramCommandReader({synthetic:true,accountId:'a',ledgerDb:db(),monitorDb:db(),healthPolicy:policy,...over});
test('pinned worker-safe rating projection matches recalculated archive exactly',()=>{
 const r=firstArchivedActive11().report;
 assert.equal(ARCHIVE_END,r.window.end);
 assert.deepEqual(ARCHIVE_ROWS,r.rows.map(x=>({symbol:x.symbol,tf:x.tf,rank:x.rank,score:x.score,netReturn:x.values.netReturn,drawdown:x.values.drawdown,minCycles:x.minCycles})));
});
test('rating labels stale historical data and all eleven pairs',async()=>{
 const x=await reader()({command:'rating',now});
 assert.match(x.text,/Данные устарели/);assert.match(x.text,/ATOMUSDT/);assert.match(x.text,/TRXUSDT/);assert.match(x.text,/не торговый сигнал/);
 await assert.rejects(reader()({command:'rating',now:ARCHIVE_END}),/not yet verified/);
});
test('status shows missing models and failure counts, not live claims',async()=>{
 const x=await reader()({command:'status',now});
 assert.match(x.text,/Отсутствуют: 11/);assert.match(x.text,/Ошибки последнего запуска: 2/);assert.match(x.text,/Рабочий бот и доставка не проверены/);
});
test('scope mismatch and unavailable storage do not expose data or raw errors',async()=>{
 await assert.rejects(reader({ledgerDb:db('b')})({command:'rating',now}),/scope/);
 await assert.rejects(reader({monitorDb:db('b')})({command:'health',now}),/scope/);
 const x=await reader({monitorDb:db('a',{fail:true})})({command:'health',now});
 assert.match(x.text,/недоступна/);assert.doesNotMatch(x.text,/private error/);
});

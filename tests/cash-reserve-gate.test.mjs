import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {BudgetStore} from '../cloudflare/budget-store.mjs';
import {CashStore} from '../cloudflare/cash-store.mjs';
import {createTelegramLedgerReader} from '../cloudflare/telegram-ledger-read.mjs';
const schema=['trade-ledger-schema.sql','budget-store-schema.sql','cash-store-schema.sql'].map(f=>readFileSync(new URL('../cloudflare/'+f,import.meta.url),'utf8')).join('\n');
function port(db,intercept){return {prepare(sql){let args=[];return {bind(...v){args=v;return this;},async all(){return {results:db.prepare(sql).all(...args)};},async first(){return db.prepare(sql).get(...args)??null;},async run(){if(intercept)await intercept(sql);const r=db.prepare(sql).run(...args);return {meta:{changes:Number(r.changes),last_row_id:Number(r.lastInsertRowid)}};}};}};}
const cmd=(kind,opId,expectedRevision,o={})=>({kind,opId,actor:'test',recordedAt:10,expectedRevision,confirmed:true,...o});
const init=cmd('init','init',null,{cashGuardMaxAgeMs:100,settings:{policy:'equal-slots-v1',capital:'800',freeCash:'800',maxCycles:1,feeRate:'0.001'}});
const reserve=cmd('reserve','r',0,{id:'c',symbol:'ADAUSDT',tickSize:'0.01',exitFeeRate:'0.001'});
async function fixture(t,{opening='800',clock=()=>10,initializeCash=true,intercept}={}){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());db.exec(schema);
 const b=new BudgetStore(port(db,intercept),{clock}),c=new CashStore(port(db));await b.apply(init);
 if(initializeCash)await c.write(cmd('opening','o',0,{time:0,cash:opening,noOpeningPositions:true}));
 return {db,b,c};
}
const obs=(free='800',locked='0',rev=1,id='obs')=>cmd('observe',id,rev,{time:5,free,locked,completeHistory:true});
test('no cash opening or observation means no new reservation',async t=>{
 const {b,c}=await fixture(t,{initializeCash:false});
 assert.deepEqual((await b.apply(reserve)).flags,['NO_CASH_OPENING']);
 await c.write(cmd('opening','o',0,{time:0,cash:'800',noOpeningPositions:true}));
 assert.ok((await b.apply(reserve)).flags.includes('NO_BALANCE_OBSERVATION'));
 assert.equal((await b.snapshot()).summary.active,0);
});
test('confirmed fresh cash supports full ladder and replay remains idempotent',async t=>{
 const {b,c,db}=await fixture(t);await c.write(obs());
 assert.equal((await b.apply(reserve)).status,'stored');
 const restored=new BudgetStore(port(db),{clock:()=>10});
 assert.equal((await restored.apply(reserve)).status,'duplicate');
 assert.equal((await restored.snapshot()).state.cashGuardMaxAgeMs,100);
});
test('mismatched or stale cash does not authorize reservation',async t=>{
 let now=10;const {b,c}=await fixture(t,{clock:()=>now});
 await c.write(obs('799'));assert.ok((await b.apply(reserve)).flags.includes('CASH_MISMATCH'));
 await c.write(obs('800','0',2,'obs2'));now=106;
 assert.ok((await b.apply(reserve)).flags.includes('STALE_OBSERVATION'));
});
test('locked cash cannot cover full reserve despite matching total',async t=>{
 const {b,c}=await fixture(t);await c.write(obs('500','300'));
 assert.equal((await b.apply(reserve)).reason,'INSUFFICIENT_RECONCILED_CASH');
});
test('concurrent cash change invalidates guard before atomic reservation',async t=>{
 let c,armed=false;const f=await fixture(t,{intercept:async sql=>{
   if(armed&&sql.includes('INSERT INTO dev_budget_audit')){armed=false;await c.write(cmd('flow','w',2,{flow:{id:'w',kind:'withdrawal',time:6,amount:'300',confirmed:true}}));}
 }});c=f.c;await c.write(obs());armed=true;
 const result=await f.b.apply(reserve);
 assert.equal(result.reason,'CASH_RECONCILIATION_REQUIRED');assert.ok(result.flags.includes('NO_BALANCE_OBSERVATION'));
 assert.equal((await f.b.snapshot()).summary.active,0);
});
test('actual manual fill remains recordable even after cash observation goes stale',async t=>{
 let now=10;const {b,c}=await fixture(t,{clock:()=>now});await c.write(obs());await b.apply(reserve);now=500;
 const e={source:'manual',confirmed:true,id:'b',cycleId:'c',symbol:'ADAUSDT',tf:'5m',baseAsset:'ADA',quoteAsset:'USDT',time:6,side:'buy',price:'105',quantity:'0.2',fee:'0.021',feeAsset:'USDT',dca:0};
 assert.equal((await b.apply(cmd('fill','fill',1,{id:'c',execution:e}))).status,'stored');
 assert.equal((await b.snapshot()).summary.cycles[0].averageEntry,'105');
});
test('cash guard cannot be disabled by settings change',async t=>{
 const {b,c}=await fixture(t);await b.apply(cmd('change','change',0,{settings:{cashGuardMaxAgeMs:null,capital:'900'}}));
 const state=(await b.snapshot()).state;assert.equal(state.cashGuardMaxAgeMs,100);
 assert.equal((await b.apply({...reserve,expectedRevision:1})).reason,'CASH_RECONCILIATION_REQUIRED');
});


test('capital preview uses actual held funds and the three journal revisions without writes',async t=>{
 const {b,c}=await fixture(t);await c.write(obs());await b.apply(reserve);
 const before=await b.snapshot(),cashBefore=await c.load();
 const p=await c.previewCapital({capital:'1600',now:10});
 assert.equal(p.budgetRevision,1);assert.equal(p.ledgerRevision,0);assert.equal(p.cashRevision,2);
 assert.equal(p.unchangedFreeCash,'800');assert.equal(p.nextPlan.orders[0].nominal,'50');
 assert.equal(p.tradeAuthorized,false);assert.ok(p.reasons.includes('MAX_ACTIVE_CYCLES'));
 const low=await c.previewCapital({capital:'50',now:10});assert.equal(low.after.available,'0');assert.ok(low.afterCash.flags.includes('BUDGET_DEFICIT'));
 assert.deepEqual(await b.snapshot(),before);assert.deepEqual(await c.load(),cashBefore);
 const stale=await c.previewCapital({capital:'800',now:106});assert.ok(stale.afterCash.flags.includes('STALE_OBSERVATION'));
 assert.equal(stale.afterCash.conservativeNewCash,'0');
});
test('capital preview recognizes overfilled position rather than the planned reserve',async t=>{
 const {b,c}=await fixture(t);await c.write(obs());await b.apply(reserve);
 const e={source:'manual',confirmed:true,id:'b',cycleId:'c',symbol:'ADAUSDT',tf:'5m',baseAsset:'ADA',quoteAsset:'USDT',time:6,side:'buy',price:'105',quantity:'8',fee:'0.84',feeAsset:'USDT',dca:0};
 await b.apply(cmd('fill','fill',1,{id:'c',execution:e}));
 const p=await c.previewCapital({capital:'1600',now:10});
 assert.equal(p.ledgerRevision,1);assert.ok(Number(p.after.held)>800);assert.ok(Number(p.after.deficit)>0);
 assert.equal(p.afterCash.conservativeNewCash,'0');assert.ok(p.reasons.includes('RECONCILIATION_REQUIRED'));
});


function confirmFrom(p,opId,extra={}){
 return cmd('confirmCapital',opId,p.budgetRevision,{capital:p.proposedCapital,previousCapital:p.previousCapital,
  expectedLedgerRevision:p.ledgerRevision,expectedCashRevision:p.cashRevision,...extra});
}
test('confirmed allocated capital preserves actual cash, open plan and history, and is idempotent',async t=>{
 const {b,c}=await fixture(t);await c.write(obs());await b.apply(reserve);
 const before=await b.snapshot(),cashBefore=await c.load(),ledgerBefore=await b.ledger.snapshot();
 const p=await c.previewCapital({capital:'50',now:10}),change=confirmFrom(p,'lower');
 const result=await b.apply(change,{serverTimestamp:true});assert.equal(result.status,'stored');
 assert.equal(result.state.settings.capital,'50');assert.equal(result.state.settings.freeCash,'800');
 assert.deepEqual(result.state.reservations,before.state.reservations);assert.ok(Number(result.summary.deficit)>0);
 assert.deepEqual(await c.load(),cashBefore);assert.deepEqual(await b.ledger.snapshot(),ledgerBefore);
 assert.equal((await b.apply({...change,recordedAt:11},{serverTimestamp:true})).status,'duplicate');
 await assert.rejects(b.apply({...change,capital:'60'},{serverTimestamp:true}),/Conflicting budget operation/);
 assert.equal((await b.apply({...reserve,opId:'another',id:'d',symbol:'BTCUSDT',expectedRevision:2})).reason,'RECONCILIATION_REQUIRED');
});
test('capital confirmation rejects stale budget, ledger and cash, missing confirmation, and cash CAS race',async t=>{
 let c,armed=false;
 const f=await fixture(t,{intercept:async sql=>{
  if(armed&&sql.includes('INSERT INTO dev_budget_audit')){armed=false;await c.write(obs('800','0',2,'race-observation'));}
 }});c=f.c;const b=f.b;await c.write(obs());
 const p=await c.previewCapital({capital:'900',now:10}),change=confirmFrom(p,'change');
 for(const [extra,pattern] of [[{expectedRevision:1},/Stale budget/],[{expectedLedgerRevision:1},/Stale ledger/],
  [{expectedCashRevision:1},/Stale cash/],[{previousCapital:'799'},/Stale previous capital/],[{confirmed:false},/confirmation required/]]){
  await assert.rejects(b.apply({...change,...extra}),pattern);
 }
 armed=true;await assert.rejects(b.apply(change),/Stale cash/);assert.equal((await b.snapshot()).state.settings.capital,'800');
 const fresh=await c.previewCapital({capital:'900',now:10});assert.equal((await b.apply(confirmFrom(fresh,'fresh'))).status,'stored');
 assert.equal((await b.snapshot()).state.settings.freeCash,'800');
});


function telegramReader(db,accountId='a'){
 db.exec("CREATE TABLE IF NOT EXISTS dev_ledger_account(singleton INTEGER PRIMARY KEY,account_id TEXT NOT NULL); INSERT OR IGNORE INTO dev_ledger_account VALUES(1,'a');");
 return createTelegramLedgerReader(port(db),{synthetic:true,accountId});
}
test('Telegram balance distinguishes recorded balance, reserve and allocation; read-only',async t=>{
 const {db,b,c}=await fixture(t);await c.write(obs());await b.apply(reserve);
 const read=telegramReader(db),before=await b.snapshot(),cashBefore=await c.load();
 const result=await read({command:'balance',now:10});
 assert.match(result.text,/Выделенный капитал: 800 USDT/);
 assert.match(result.text,/Удержано под циклы: 520\.05078125 USDT/);
 assert.match(result.text,/Последний записанный свободный остаток: 800 USDT/);
 assert.match(result.text,/Сверка журнала: пройдена/);
 assert.match(result.text,/Консервативный остаток для новых циклов: 279\.94921875 USDT/);
 assert.deepEqual(await b.snapshot(),before);assert.deepEqual(await c.load(),cashBefore);
});
test('Telegram stale or missing observation cannot display verified available cash',async t=>{
 const {db,c}=await fixture(t),read=telegramReader(db);
 assert.match((await read({command:'balance',now:10})).text,/наблюдение остатка отсутствует/);
 await c.write(obs());
 const stale=(await read({command:'balance',now:106})).text;
 assert.match(stale,/Сверка журнала: не пройдена/);assert.match(stale,/Консервативный остаток для новых циклов: 0 USDT/);
});
test('Telegram settings allowlisted, scope mismatch and unknown commands fail closed',async t=>{
 const {db,b}=await fixture(t),read=telegramReader(db);
 const before=await b.snapshot(),result=await read({command:'settings',now:10});
 assert.match(result.text,/Лимит циклов: 1/);assert.match(result.text,/Расчётная комиссия: 0\.1%/);
 assert.match(result.text,/только чтение/);assert.deepEqual(await b.snapshot(),before);
 await assert.rejects(telegramReader(db,'other')({command:'balance',now:10}),/scope/);
 await assert.rejects(read({command:'buy',now:10}),/Unsupported/);
 assert.throws(()=>createTelegramLedgerReader(port(db),{synthetic:false,accountId:'a'}),/synthetic/);
});

test('Telegram positions show manual execution and distinguish model and reserve-only cycles',async t=>{
 const {db,b,c}=await fixture(t);await c.write(obs());await b.apply(reserve);
 const read=telegramReader(db);
 assert.match((await read({command:'positions',now:10})).text,/Резервы без исполнения: 1/);
 const e={source:'manual',confirmed:true,id:'b',cycleId:'c',symbol:'ADAUSDT',tf:'5m',baseAsset:'ADA',quoteAsset:'USDT',time:6,side:'buy',price:'100',quantity:'0.2',fee:'0.02',feeAsset:'USDT',dca:0};
 await b.apply(cmd('fill','fill',1,{id:'c',execution:e}));
 await b.apply(cmd('complete','done',2,{id:'c',step:0}));
 const before=await b.snapshot();
 const pos=(await read({command:'positions',now:10})).text;
 assert.match(pos,/Ручная: ADAUSDT/);assert.match(pos,/Количество: 0\.2/);assert.match(pos,/Расчётный DCA1: 95 USDT/);
 assert.match(pos,/Расчётный TP \(не ордер\):/);assert.match(pos,/нереализованный PnL недоступны/);
 assert.deepEqual(await b.snapshot(),before);
});
test('Telegram stats separate source streams and include partial realized PnL and fees',async t=>{
 const {db,b,c}=await fixture(t);await c.write(obs());await b.apply(reserve);
 const e={source:'manual',confirmed:true,id:'b',cycleId:'c',symbol:'ADAUSDT',tf:'5m',baseAsset:'ADA',quoteAsset:'USDT',time:6,side:'buy',price:'100',quantity:'0.2',fee:'0.02',feeAsset:'USDT',dca:0};
 await b.apply(cmd('fill','fill',1,{id:'c',execution:e}));
 await b.apply(cmd('fill','sell',2,{id:'c',execution:{...e,id:'s',time:7,side:'sell',price:'110',quantity:'0.1',fee:'0.011',dca:null}}));
 await b.ledger.write(cmd('fill','model-buy',0,{execution:{...e,source:'model',id:'mb',cycleId:'m'}}));
 const read=telegramReader(db),s=(await read({command:'stats',now:10})).text;
 assert.match(s,/Ручные подтверждённые исполнения:/);assert.match(s,/Реализованный PnL \(включая частичные продажи\): 0\.979 USDT/);
 assert.match(s,/Комиссии в эквиваленте USDT: 0\.031 USDT/);
 assert.match(s,/Модельные исполнения \(не реальные сделки\):\nЦиклов закрыто: 0 \| Открыто: 1/);
 assert.match((await read({command:'positions',now:10})).text,/Модельная: ADAUSDT/);
 await assert.rejects(read({command:'stats',now:5}),/Execution time/);
});
test('Telegram empty journal does not imply live account is empty',async t=>{
 const {db}=await fixture(t),read=telegramReader(db);
 assert.match((await read({command:'positions',now:10})).text,/В журнале нет открытых позиций/);
 const s=(await read({command:'stats',now:10})).text;
 assert.equal((s.match(/Нет исполнений в этом разделе/g)??[]).length,2);
});

// Actual workerd + isolated D1, no outbound network allowed.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {BudgetStore} from '../cloudflare/budget-store.mjs';
import {CashStore} from '../cloudflare/cash-store.mjs';
const {Miniflare}=createRequire(import.meta.url)('miniflare');
const root=fileURLToPath(new URL('../',import.meta.url));
const secret='A'.repeat(43),accountId='fixture-account';
const config={synthetic:true,secret,accountId,ownerUserId:101,ownerChatId:101,botUsername:'FixtureBot',maxUpdateAgeMs:60000,
 botScope:'fixture',limit:9,windowMs:60000,healthPolicy:{maxTickAgeMs:120000,candleGraceMs:60000,pendingAgeMs:60000,dailyGraceMs:60000,dailyEnabled:false,sourceWindowMs:86400000}};
let outbound=0;
const mf=new Miniflare({host:'127.0.0.1',port:0,logRequests:false,modules:true,modulesRoot:root,
 scriptPath:root+'cloudflare/development-telegram.mjs',compatibilityDate:'2026-07-30',
 bindings:{DEV_TELEGRAM_MODE:'synthetic',DEV_TELEGRAM_CONFIG:config},
 d1Databases:{DEV_TELEGRAM_LEDGER_DB:'ledger',DEV_TELEGRAM_MONITOR_DB:'monitor'},
 outboundService:()=>{outbound++;return new Response(null,{status:500});}});
async function schema(db,names){
 for(const name of names){
  const statements=readFileSync(new URL('../cloudflare/'+name+'.sql',import.meta.url),'utf8').split(/(?=^CREATE )/m).filter(s=>s.startsWith('CREATE ')).map(s=>s.trim());
  await db.batch(statements.map(sql=>db.prepare(sql)));
 }
 await db.prepare('INSERT INTO dev_ledger_account VALUES(1,?)').bind(accountId).run();
}
const now=Date.now();
const update=(id,text,over={})=>({update_id:id,message:{text,date:Math.floor(Date.now()/1000),chat:{type:'private',id:101},from:{id:101,is_bot:false},...over}});
async function call(update,token=secret){
 const res=await mf.dispatchFetch('http://fixture/synthetic/telegram/update',{method:'POST',headers:{'Content-Type':'application/json','X-Telegram-Bot-Api-Secret-Token':token},body:JSON.stringify(update)});
 assert.equal(res.headers.get('Cache-Control'),'no-store');
 return {code:res.status,...await res.json()};
}
try{
 const ledger=await mf.getD1Database('DEV_TELEGRAM_LEDGER_DB'),monitor=await mf.getD1Database('DEV_TELEGRAM_MONITOR_DB');
 await schema(ledger,['trade-ledger-schema','development-ledger-account-schema','budget-store-schema','cash-store-schema','telegram-claim-schema']);
 await schema(monitor,['trade-ledger-schema','development-ledger-account-schema','schema','operational-telemetry-schema']);
 const b=new BudgetStore(ledger),c=new CashStore(ledger);
 const cmd=(kind,opId,expectedRevision,fields)=>({kind,opId,expectedRevision,actor:'synthetic',recordedAt:now,confirmed:true,...fields});
 await b.apply(cmd('init','init',null,{cashGuardMaxAgeMs:3600000,settings:{policy:'equal-slots-v1',capital:'800',freeCash:'800',maxCycles:1,feeRate:'0.001'}}));
 await c.write(cmd('opening','opening',0,{time:now,cash:'800',noOpeningPositions:true}));
 await c.write(cmd('observe','obs',1,{time:now,free:'800',locked:'0',completeHistory:true}));
 const before=await b.snapshot(),cashBefore=await c.load();
 assert.equal((await call(update(1,'/balance'),'B'.repeat(43))).code,401);
 assert.equal((await call(update(1,'/balance',{from:{id:999,is_bot:false}}))).status,'ignored');
 assert.equal((await ledger.prepare('SELECT COUNT(*) n FROM dev_telegram_claims').first()).n,0);
 const commands=[['help','/balance'],['balance','800 USDT'],['settings','Лимит циклов: 1'],['positions','В журнале нет открытых позиций'],['stats','Модельные исполнения'],['rating','Исторический рейтинг'],['health','Диагностика тестового стенда'],['status','Статус тестового стенда']];
 for(let i=0;i<commands.length;i++){
  const [command,expected]=commands[i],r=await call(update(i+1,'/'+command));
  assert.equal(r.code,200);assert.equal(r.status,'prepared');assert.equal(r.reply.chatId,101);assert.equal(r.reply.parseMode,null);
  assert.ok(r.reply.text.includes(expected));assert.ok(!r.reply.text.includes(secret));
 }
 const duplicates=await Promise.all([call(update(9,'/help')),call(update(9,'/help'))]);
 assert.deepEqual(duplicates.map(x=>x.status).sort(),['duplicate','prepared']);
 assert.equal((await call(update(10,'/balance'))).status,'rate-limited');
 assert.equal((await call(update(10,'/balance'))).status,'duplicate');
 assert.equal((await ledger.prepare('SELECT COUNT(*) n FROM dev_telegram_claims').first()).n,10);
 assert.deepEqual(await b.snapshot(),before);assert.deepEqual(await c.load(),cashBefore);
 assert.equal((await monitor.prepare('SELECT COUNT(*) n FROM alerts').first()).n,0);assert.equal(outbound,0);
 console.log('Telegram synthetic ingress: eight commands, unauthorized, duplicate race, rolling limit, unchanged ledger and zero outbound');
}finally{await mf.dispose();}

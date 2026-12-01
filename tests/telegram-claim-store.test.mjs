import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {TelegramClaimStore} from '../cloudflare/telegram-claim-store.mjs';
import {handleReadOnlyUpdate} from '../cloudflare/telegram-readonly.mjs';
const schema=readFileSync(new URL('../cloudflare/telegram-claim-schema.sql',import.meta.url),'utf8');
const policy={synthetic:true,botScope:'fixture',limit:2,windowMs:1000};
function port(db){return {prepare(sql){let args=[];return {bind(...v){args=v;return this;},
 async run(){return {meta:{changes:Number(db.prepare(sql).run(...args).changes)}};},
 async first(){return db.prepare(sql).get(...args)??null;}};}};}
const store=(db,over={})=>new TelegramClaimStore(port(db),{...policy,...over});
function fixture(t){const db=new DatabaseSync(':memory:');t.after(()=>db.close());db.exec(schema);return db;}
test('concurrent requests cannot exceed rolling quota, duplicate IDs consumed even when rejected',async t=>{
 const db=fixture(t),s=store(db),other=store(db);
 const results=await Promise.all([1,2,3,4].map((updateId,i)=>(i%2?s:other).claim({updateId,now:10000})));
 assert.equal(results.filter(x=>x==='claimed').length,2);assert.equal(results.filter(x=>x==='rate-limited').length,2);
 for(let updateId=1;updateId<=4;updateId++)assert.equal(await s.claim({updateId,now:12000}),'duplicate');
 assert.equal(await s.claim({updateId:5,now:11000}),'claimed');
});
test('dedup survives reopening SQLite file and scopes are independent',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'dca-telegram-')),path=join(dir,'db.sqlite');let db=new DatabaseSync(path);
 try{db.exec(schema);await store(db).claim({updateId:7,now:10000});db.close();db=new DatabaseSync(path);
 assert.equal(await store(db).claim({updateId:7,now:20000}),'duplicate');
 assert.equal(await store(db,{botScope:'other'}).claim({updateId:7,now:10000}),'claimed');
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
test('rolling limit has exact boundary and clock rollback fails conservatively',async t=>{
 const s=store(fixture(t),{limit:1});
 assert.equal(await s.claim({updateId:1,now:10000}),'claimed');
 assert.equal(await s.claim({updateId:2,now:9999}),'rate-limited');
 assert.equal(await s.claim({updateId:3,now:10999}),'rate-limited');
 assert.equal(await s.claim({updateId:4,now:11000}),'claimed');
});
test('policy and malformed claim fail closed',async t=>{
 const db=fixture(t);
 for(const p of [{synthetic:false},{botScope:''},{limit:0},{windowMs:999},{limit:101}])assert.throws(()=>store(db,p),/policy/);
 for(const raw of [{updateId:-1,now:1},{updateId:1.5,now:1},{updateId:1,now:NaN}])await assert.rejects(store(db).claim(raw),/Invalid/);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM dev_telegram_claims').get().n,0);
});
test('authorized boundary marks before read; duplicate or throttled requests do not read',async t=>{
 const db=fixture(t),s=store(db,{limit:1}),secret='A'.repeat(43),now=1800000000000;
 let reads=0;
 const input={config:{synthetic:true,secret,ownerUserId:101,ownerChatId:101,botUsername:'FixtureBot',maxUpdateAgeMs:60000},
 headerSecret:secret,now,update:{update_id:1,message:{text:'/balance',date:now/1000,chat:{type:'private',id:101},from:{id:101,is_bot:false}}},
 claim:x=>s.claim(x),read:async()=>{reads++;throw Error('unavailable');}};
 assert.equal((await handleReadOnlyUpdate(input)).status,'unavailable');
 assert.equal((await handleReadOnlyUpdate(input)).status,'duplicate');
 input.update.update_id=2;assert.equal((await handleReadOnlyUpdate(input)).status,'rate-limited');assert.equal(reads,1);
 input.update.update_id=3;input.headerSecret='B'.repeat(43);assert.equal((await handleReadOnlyUpdate(input)).status,'ignored');
 assert.equal(db.prepare('SELECT COUNT(*) n FROM dev_telegram_claims').get().n,2);
});

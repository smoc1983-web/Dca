import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DashboardRate} from '../cloudflare/dashboard-rate.mjs';
const schema=readFileSync(new URL('../cloudflare/dashboard-rate-schema.sql',import.meta.url),'utf8');
const policy={windowMs:1000,readLimit:2,issueLimit:1};
const port=db=>({prepare(sql){let args=[];return {bind(...v){args=v;return this;},async run(){return {meta:{changes:Number(db.prepare(sql).run(...args).changes)}};}};}});
const store=(db,over={})=>new DashboardRate(port(db),{synthetic:true,accountId:'a',policy,...over});
function fixture(t){const db=new DatabaseSync(':memory:');t.after(()=>db.close());db.exec(schema);return db;}
test('concurrent reads share account quota and do not consume issuance quota',async t=>{
 const db=fixture(t),a=store(db),b=store(db);
 const res=await Promise.all(Array.from({length:6},(_,i)=>(i%2?a:b).admit({bucket:'read',now:10000})));
 assert.equal(res.filter(x=>x.allowed).length,2);
 assert.equal(res.filter(x=>!x.allowed&&x.retryAfterSeconds===1).length,4);
 assert.equal((await a.admit({bucket:'issue',now:10000})).allowed,true);
 assert.equal((await b.admit({bucket:'issue',now:10000})).allowed,false);
 assert.equal((await store(db,{accountId:'b'}).admit({bucket:'read',now:10000})).allowed,true);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM dev_dashboard_rate').get().n,3);
});
test('exact boundary resets fixed window and rollback before start cannot refill',async t=>{
 const db=fixture(t),s=store(db,{policy:{...policy,readLimit:1}});
 assert.equal((await s.admit({bucket:'read',now:10000})).allowed,true);
 for(const now of [9999,10000,10999])assert.equal((await s.admit({bucket:'read',now})).allowed,false);
 assert.equal((await s.admit({bucket:'read',now:11000})).allowed,true);
 assert.equal((await s.admit({bucket:'read',now:10000})).allowed,false);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM dev_dashboard_rate').get().n,1);
});
test('quota survives reopen of SQLite database',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'dca-rate-')),file=join(dir,'quota.sqlite');let db=new DatabaseSync(file);
 try{db.exec(schema);await store(db).admit({bucket:'issue',now:10000});db.close();db=new DatabaseSync(file);
 assert.equal((await store(db).admit({bucket:'issue',now:10001})).allowed,false);
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
test('missing policy, invalid time and unavailable table fail closed',async t=>{
 const db=fixture(t);
 for(const over of [{synthetic:false},{accountId:''},{policy:null},{policy:{...policy,readLimit:0}},{policy:{...policy,windowMs:999}}])assert.throws(()=>store(db,over),/policy/);
 await assert.rejects(store(db).admit({bucket:'other',now:1}),/Invalid/);
 await assert.rejects(store(db).admit({bucket:'read',now:NaN}),/Invalid/);
 db.exec('DROP TABLE dev_dashboard_rate');
 await assert.rejects(store(db).admit({bucket:'read',now:1}));
});

test('server API quota is separate, shared by its readers and never admits issuance',async t=>{
 const db=fixture(t),browser=store(db),api=store(db,{channel:'api',policy:{windowMs:1000,readLimit:2}});
 const api2=store(db,{channel:'api',policy:{windowMs:1000,readLimit:2}});
 await assert.rejects(api.admit({bucket:'issue',now:10000}),/Invalid/);
 const results=await Promise.all([api,api2,api,api2].map(x=>x.admit({bucket:'read',now:10000})));
 assert.equal(results.filter(x=>x.allowed).length,2);
 assert.equal((await browser.admit({bucket:'read',now:10000})).allowed,true);
 assert.equal((await browser.admit({bucket:'issue',now:10000})).allowed,true);
 assert.equal(db.prepare('SELECT used FROM dev_dashboard_api_rate').get().used,2);
 assert.equal((await api.admit({bucket:'read',now:9999})).allowed,false);
 assert.equal((await api.admit({bucket:'read',now:11000})).allowed,true);
 assert.throws(()=>store(db,{channel:'arbitrary'}),/policy/);
});

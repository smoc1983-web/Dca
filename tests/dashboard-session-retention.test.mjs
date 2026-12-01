import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {sessionHash,registerSession,sessionActive,revokeSession,purgeExpiredSessions} from '../cloudflare/dashboard-browser-security.mjs';
import {CapitalConfirmation,purgeExpiredConfirmations} from '../cloudflare/capital-confirm.mjs';
const schema=name=>readFileSync(new URL('../cloudflare/'+name+'.sql',import.meta.url),'utf8');
function fixture(t){
 const db=new DatabaseSync(':memory:');t.after(()=>db.close());
 for(const n of ['trade-ledger-schema','development-ledger-account-schema','dashboard-browser-security-schema','capital-confirm-schema'])db.exec(schema(n));
 db.prepare('INSERT INTO dev_ledger_account VALUES(1,?)').run('a');
 const port={prepare(sql){let args=[];return {bind(...v){args=v;return this;},async run(){return {meta:{changes:Number(db.prepare(sql).run(...args).changes)}};},async first(){return db.prepare(sql).get(...args)??null;}};}};
 return {db,port};
}
test('active session registration, expiry, account isolation and logout are fail closed',async t=>{
 const {db,port}=fixture(t);
 assert.equal(await sessionActive(port,'a','cookie',100),false);
 await registerSession(port,'a','cookie',100,200);
 await registerSession(port,'a','other',100,300);
 assert.equal(await sessionActive(port,'a','cookie',99),false);
 assert.equal(await sessionActive(port,'a','cookie',199),true);
 assert.equal(await sessionActive(port,'b','cookie',199),false);
 assert.equal(await sessionActive(port,'a','cookie',200),false);
 assert.equal(await purgeExpiredSessions(port,'a',200),1);
 assert.equal(await sessionActive(port,'a','cookie',150),false);
 await revokeSession(port,'a','other');
 assert.equal(await sessionActive(port,'a','other',150),false);
 assert.equal(db.prepare('SELECT COUNT(*) n FROM dev_dashboard_active_session').get().n,0);
});
test('bounded cleanup deletes only expired rows for one account and never live challenges',async t=>{
 const {db,port}=fixture(t);
 const session=db.prepare('INSERT INTO dev_dashboard_active_session VALUES(?,?,?,?)');
 const challenge=db.prepare('INSERT INTO dev_capital_confirmation VALUES(?,?,?,?,?,?,?)');
 for(let i=0;i<40;i++){session.run('a','s'+i,0,100);challenge.run('a','c'+i,'h',0,100,i%2,'{}');}
 session.run('b','x',0,100);session.run('a','live',0,101);
 challenge.run('b','x','h',0,100,0,'{}');challenge.run('a','live','h',0,101,0,'{}');
 assert.equal(await purgeExpiredSessions(port,'a',100),32);
 assert.equal(await purgeExpiredConfirmations(port,'a',100),32);
 assert.equal(await purgeExpiredSessions(port,'a',100),8);
 assert.equal(await purgeExpiredConfirmations(port,'a',100),8);
 assert.deepEqual(db.prepare('SELECT account_id,session_hash FROM dev_dashboard_active_session ORDER BY account_id').all().map(r=>[r.account_id,r.session_hash]),[['a','live'],['b','x']]);
 assert.deepEqual(db.prepare('SELECT account_id,scope FROM dev_capital_confirmation ORDER BY account_id').all().map(r=>[r.account_id,r.scope]),[['a','live'],['b','x']]);
});
test('logout between challenge read and atomic consume refuses confirmation',async t=>{
 const {db,port}=fixture(t),value='cookie',h=await sessionHash(value),scope='web-'+h.slice(0,48),code='a'.repeat(32);
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(code))),b=>b.toString(16).padStart(2,'0')).join('');
 await registerSession(port,'a',value,100,300);
 db.prepare('INSERT INTO dev_capital_confirmation VALUES(?,?,?,?,?,?,?)').run('a',scope,digest,100,200,0,'{}');
 const racePort={prepare(sql){const stmt=port.prepare(sql);return {bind(...v){stmt.bind(...v);return this;},async first(){const result=await stmt.first();if(sql.startsWith('SELECT payload,'))await revokeSession(port,'a',value);return result;},run(){return stmt.run();}};}};
 const store=new CapitalConfirmation(racePort,{synthetic:true,accountId:'a',scope,sessionHash:h,ttlMs:10000});
 assert.match((await store.confirm({code,now:150})).text,/недействительно/);
 assert.equal(db.prepare('SELECT consumed FROM dev_capital_confirmation').get().consumed,0);
 assert.throws(()=>new CapitalConfirmation(port,{synthetic:true,accountId:'a',scope,ttlMs:10000}),/scope/);
});

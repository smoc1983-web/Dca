import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {exerciseQuota} from './fixtures/crosscheck-quota-cases.mjs';
test('persistent synthetic quota: duplicate slots, concurrent caps, rolling windows, cooldown, halt, fail closed',async t=>{
 const sqlite=new DatabaseSync(':memory:');t.after(()=>sqlite.close());
 sqlite.exec(readFileSync(new URL('../cloudflare/crosscheck-quota-schema.sql',import.meta.url),'utf8'));
 const port={prepare(sql){let args=[];return {bind(...x){args=x;return this;},async run(){return {meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}};}};},async batch(statements){sqlite.exec('BEGIN');try{const r=[];for(const s of statements)r.push(await s.run());sqlite.exec('COMMIT');return r;}catch(e){sqlite.exec('ROLLBACK');throw e;}}};
 await exerciseQuota(port);
});

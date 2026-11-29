import test from 'node:test';import {DatabaseSync} from 'node:sqlite';import {readFileSync} from 'node:fs';
import {exerciseCrosscheck} from './fixtures/crosscheck-run-cases.mjs';
test('synthetic crosscheck: one dispatch per claim, no stale match after failure, halt and fail closed',async t=>{
 const sqlite=new DatabaseSync(':memory:');t.after(()=>sqlite.close());
 for(const schema of ['crosscheck-quota','crosscheck-cache'])sqlite.exec(readFileSync(new URL('../cloudflare/'+schema+'-schema.sql',import.meta.url),'utf8'));
 const port={prepare(sql){let args=[];return {bind(...x){args=x;return this;},async first(){return sqlite.prepare(sql).get(...args);},async all(){return {results:sqlite.prepare(sql).all(...args)};},async run(){return {meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}};}};},async batch(statements){sqlite.exec('BEGIN');try{const r=[];for(const s of statements)r.push(await s.run());sqlite.exec('COMMIT');return r;}catch(e){sqlite.exec('ROLLBACK');throw e;}}};
 await exerciseCrosscheck(port);
});

import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {exerciseCache} from '../tests/fixtures/crosscheck-cache-cases.mjs';
const {Miniflare}=createRequire(import.meta.url)('miniflare');
const mf=new Miniflare({modules:true,script:'export default {}',d1Databases:['DB']});
try{
 const db=await mf.getD1Database('DB');
 const schema=readFileSync(new URL('../cloudflare/crosscheck-cache-schema.sql',import.meta.url),'utf8');
 // Trigger is one statement containing an internal semicolon.
 const [tables,trigger]=schema.split(/(?=CREATE TRIGGER)/);
 await db.batch([...tables.trim().split(/;\r?\n/).filter(s=>s.trim()),trigger.trim()].map(s=>db.prepare(s.trim())));
 await exerciseCache(db);
 console.log('Crosscheck cache: immutable synthetic closed candles and missing/mismatch detection passed');
}finally{await mf.dispose();}

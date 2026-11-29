import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {exerciseQuota} from '../tests/fixtures/crosscheck-quota-cases.mjs';
const {Miniflare}=createRequire(import.meta.url)('miniflare');
const mf=new Miniflare({modules:true,script:'export default {}',d1Databases:['DB']});
try{
 const db=await mf.getD1Database('DB');
 await db.batch(readFileSync(new URL('../cloudflare/crosscheck-quota-schema.sql',import.meta.url),'utf8').trim().split(/;\r?\n/).map(s=>s.trim()).filter(Boolean).map(s=>db.prepare(s)));
 await exerciseQuota(db);
 console.log('Crosscheck quota: synthetic Miniflare D1 concurrent reservations, cooldown, halt and fail closed passed');
}finally{await mf.dispose();}

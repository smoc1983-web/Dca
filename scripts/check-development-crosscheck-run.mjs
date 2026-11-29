import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {exerciseCrosscheck} from '../tests/fixtures/crosscheck-run-cases.mjs';
const {Miniflare}=createRequire(import.meta.url)('miniflare');
const mf=new Miniflare({modules:true,script:'export default {}',d1Databases:['DB']});
try{
 const db=await mf.getD1Database('DB');
 for(const name of ['crosscheck-quota','crosscheck-cache']){
  const schema=readFileSync(new URL('../cloudflare/'+name+'-schema.sql',import.meta.url),'utf8');
  const [tables,trigger]=schema.split(/(?=CREATE TRIGGER)/);
  await db.batch([...tables.trim().split(/;\r?\n/).filter(s=>s.trim()),...(trigger?[trigger]:[])].map(s=>db.prepare(s.trim())));
 }
 await exerciseCrosscheck(db);
 console.log('Synthetic crosscheck orchestration: quota, cache, no retries, halt and fail closed passed');
}finally{await mf.dispose();}

import assert from 'node:assert/strict';
import {CrosscheckQuota,QUOTA_CAPS} from '../../cloudflare/crosscheck-quota.mjs';
const minute=60000,day=1440*minute,now=Date.UTC(2026,10,29);
const extra=(id,at=now)=>({synthetic:true,id:'extra:'+id,symbol:'ADAUSDT',kind:'extra',now:at});
const scheduled={synthetic:true,id:'ADAUSDT:'+(now/minute+2),symbol:'ADAUSDT',kind:'scheduled',now:now+2*minute};
const settle=(id,outcome,at=now,retryAfterMs)=>({synthetic:true,id:'extra:'+id,now:at,outcome,...(retryAfterMs===undefined?{}:{retryAfterMs})});
export async function exerciseQuota(db){
 const q=new CrosscheckQuota(db),claim=x=>q.reserve(x);
 const clear=()=>db.batch([db.prepare('DELETE FROM dev_crosscheck_attempts'),db.prepare('UPDATE dev_crosscheck_guard SET blocked_until=0,halted=0,last_observed=0 WHERE id=1')]);
 assert.equal((await claim(scheduled)).status,'reserved');
 assert.equal((await new CrosscheckQuota(db).reserve(scheduled)).status,'not-reserved');
 await assert.rejects(claim({...scheduled,now:scheduled.now+minute}),/slot/);
 await assert.rejects(claim({...extra('excluded'),symbol:'BCHUSDT'}),/claim/);
 await assert.rejects(claim({...extra('live'),synthetic:false}),/claim/);
 await clear();
 const race=await Promise.all(Array.from({length:20},(_,i)=>claim(extra('race-'+i))));
 assert.equal(race.filter(x=>x.status==='reserved').length,8);
 assert.equal((await claim(extra('expired',now+minute))).status,'reserved');
 assert.equal((await claim(extra('backward',now))).status,'not-reserved');
 await clear();
 // Counts include all outcomes; dense historical fixtures are intentionally synthetic.
 async function seed(kind,n,start){
  await db.prepare(`WITH RECURSIVE nums(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM nums WHERE i+1<?)
   INSERT INTO dev_crosscheck_attempts(id,symbol,kind,reserved_at,outcome,settled_at)
   SELECT ?||i,'ADAUSDT',?,?+i*1000,'failed',?+i*1000 FROM nums`).bind(n,kind,kind,start,start).run();
 }
 await seed('extra',QUOTA_CAPS.extra,now-day+3*minute);
 assert.equal((await claim(extra('cap'))).status,'not-reserved');
 assert.equal((await claim(scheduled)).status,'reserved');
 await clear();
 // At exactly 24h the oldest attempt expires; one millisecond earlier it still counts.
 await seed('extra',QUOTA_CAPS.extra,now-day);
 assert.equal((await claim(extra('one-ms-before',now-1))).status,'not-reserved');
 assert.equal((await claim(extra('exact-boundary',now))).status,'reserved');
 assert.equal((await claim(extra('cap-again',now))).status,'not-reserved');
 await clear();
 // Scheduled cap independently of the overall and extra caps.
 await seed('scheduled',QUOTA_CAPS.scheduled,now-day+3*minute);
 assert.equal((await claim(scheduled)).status,'not-reserved');
 assert.equal((await claim(extra('remaining-extra',scheduled.now))).status,'reserved');
 await clear();
 await seed('scheduled',QUOTA_CAPS.scheduled,now-day+3*minute);
 await seed('extra',QUOTA_CAPS.extra,now-day+3*minute);
 assert.equal((await claim(scheduled)).status,'not-reserved');
 assert.equal((await claim(extra('full'))).status,'not-reserved');
 assert.equal((await claim(extra('new-day',now+day))).status,'reserved');
 await clear();
 assert.equal((await claim(extra('429'))).status,'reserved');
 assert.equal((await q.settle(settle('429','rate-limited',now,2*minute))).status,'settled');
 assert.equal((await q.settle(settle('429','ok'))).status,'not-settled');
 assert.equal((await claim(extra('during',now+minute))).status,'not-reserved');
 assert.equal((await new CrosscheckQuota(db).reserve(extra('after',now+2*minute))).status,'reserved');
 assert.equal((await q.settle(settle('after','denied',now+2*minute))).status,'settled');
 assert.equal((await claim(extra('halted',now+2*day))).status,'not-reserved');
 await clear();
 assert.equal((await claim(extra('unknown'))).status,'reserved');
 assert.equal((await q.settle(settle('unknown','uncertain'))).status,'settled');
 assert.equal((await claim(extra('unknown',now+day))).status,'not-reserved');
 await db.prepare('DROP TABLE dev_crosscheck_guard').run();
 assert.equal((await claim(extra('storage-fail',now+day))).status,'unavailable');
}

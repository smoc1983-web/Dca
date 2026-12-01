import test from 'node:test';
import assert from 'node:assert/strict';
import {firstArchivedActive11,combineActive11} from '../scripts/active11-weekly-rating.mjs';
import {weeklyWindow,archivePlan,DAY,PROFILE} from '../scripts/weekly-market-rating.mjs';
import {makeActive11Snapshot,appendActive11Snapshot,compareActive11Snapshots,active11HistoryView} from '../scripts/active11-weekly-history.mjs';
import {digest} from '../scripts/market-rating-view.mjs';
const first=()=>makeActive11Snapshot(firstArchivedActive11());
// Synthetic subsequent window: explicitly not an actual new market replay or CI result.
function later({changeEligibility=false,changeReturn=false}={}){
 const source=firstArchivedActive11(),old=source.report,now=old.calculatedAt+7*DAY;
 const window=weeklyWindow(old.window.end+7*DAY,now),h='a'.repeat(64);
 const inputs=old.rows.map(row=>({version:PROFILE,window,observation:{symbol:row.symbol,tf:row.tf,
  start:window.start,end:window.end,dataSha256:h,costs:row.costs.map(c=>({...c,
    ...(changeEligibility&&row.symbol==='ATOMUSDT'?{cycles:19,stops:0}:{}),
    ...(changeReturn&&row.symbol==='ATOMUSDT'?{netReturn:c.netReturn+1,realizedPnl:c.realizedPnl+8}:{})}))},
  provenance:{symbol:row.symbol,tf:row.tf,dataSha256:h,archiveManifestSha256:h,retrievedAt:now,
   archives:archivePlan(window).map(a=>({name:row.symbol+'-5m-'+a.period+'.zip',start:a.start,end:a.end,
    rows:(a.end-a.start)/300000,sha256:h,csvSha256:h}))}}));
 return makeActive11Snapshot({...source,sourceSnapshotId:h,sourceVerification:{...source.sourceVerification,verifiedAt:now},
  report:combineActive11(inputs,window,now)});
}
test('first archived history is reproducible and stale based on market cutoff',()=>{
 const s=first(),history=appendActive11Snapshot([],s);
 assert.deepEqual(first(),s);assert.deepEqual(appendActive11Snapshot(history,s),history);
 const v=active11HistoryView(history,{now:s.end+8*DAY});assert.equal(v.latest.freshness,'stale');
 assert.equal(v.comparison,null);assert.equal(v.latest.rows.length,11);assert.equal(v.recommendationAllowed,false);
});
test('new week compares percentage points without altering ranks or settings',()=>{
 const p=first(),c=later({changeReturn:true}),history=appendActive11Snapshot([p],c);
 const v=active11HistoryView(history,{now:c.result.sourceVerification.verifiedAt});
 assert.equal(v.comparison.weeksBetween,1);assert.equal(v.comparison.rankComparable,true);
 assert.ok(Math.abs(v.comparison.rows.find(x=>x.symbol==='ATOMUSDT').returnChangePercentagePoints-1)<1e-10);
 assert.equal(v.changesMarketSelection,false);
});
test('changed eligible set disables rank and score deltas but retains metrics',()=>{
 const c=compareActive11Snapshots(first(),later({changeEligibility:true}));
 assert.equal(c.rankComparable,false);assert.ok(c.rows.every(x=>x.rankChange===null&&x.scoreChange===null));
 assert.ok(c.rows.every(x=>Number.isFinite(x.returnChangePercentagePoints)));
});
test('conflicts, old cutoffs, corrupt or legacy snapshots fail closed',()=>{
 const p=first(),c=later(),other=later({changeReturn:true});
 assert.throws(()=>appendActive11Snapshot([p,c],other),/Conflicting/);
 assert.throws(()=>appendActive11Snapshot([c],p),/Older/);
 assert.throws(()=>active11HistoryView([c,p],{now:c.result.sourceVerification.verifiedAt}),/order/);
 const corrupted=structuredClone(p);corrupted.result.report.rows[0].rank=99;
 assert.throws(()=>appendActive11Snapshot([],corrupted),/checksum/);
 const {snapshotId,...payload}=corrupted;
 assert.throws(()=>appendActive11Snapshot([],{...payload,snapshotId:digest(payload)}),/recomputation/);
 assert.throws(()=>appendActive11Snapshot([],{...p,version:'rating-snapshot-v1'}),/profile/);
});

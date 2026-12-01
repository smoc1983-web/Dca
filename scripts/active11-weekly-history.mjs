// Local append-only research history; no network, scheduler, sender or trading.
import {readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {activeRegistry,combineActive11,firstArchivedActive11,PROFILE} from './active11-weekly-rating.mjs';
import {PROFILE as SOURCE_PROFILE,DAY} from './weekly-market-rating.mjs';
import {digest,ratingView,formatRatingPreview} from './market-rating-view.mjs';
import {POLICY} from './market-rating.mjs';
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const positive=x=>Number.isSafeInteger(x)&&x>0;
// Recompute all ranks and metrics from the included cost observations on every read.
// Verification IDs are caller-supplied evidence references, not signatures or proof of authenticity.
function validateResult(input){
 const {report:r,sourceVerification:v}=input??{};
 if(!r||r.profile!==PROFILE||r.universe!==11||digest(r.policy)!==digest(POLICY)||
   r.recommendationAllowed!==false||r.changesMarketSelection!==false||
   input.newCandleReplayPerformed!==false||input.sourceAuthenticityIndependentlyVerified!==false||
   !hash(input.sourceSnapshotId)||!v||! /^[a-f0-9]{40}$/.test(v.commit)||!positive(v.run)||!positive(v.job)||
   !positive(v.verifiedAt)||r.calculatedAt!==v.verifiedAt||!hash(r.reportSha256)||
   !Array.isArray(r.rows)||r.rows.length!==11||!Array.isArray(r.provenance)||r.provenance.length!==11)
  throw Error('Invalid active11 research result');
 const window={...r.window,warmupStart:r.warmupStart};
 const records=r.rows.map(row=>({version:SOURCE_PROFILE,window,observation:{
  symbol:row.symbol,tf:row.tf,start:window.start,end:window.end,dataSha256:row.dataSha256,costs:row.costs
 },provenance:r.provenance.find(p=>p.symbol===row.symbol)}));
 const rebuilt=combineActive11(records,window,v.verifiedAt);
 if(digest(rebuilt)!==digest(r))throw Error('Active11 report recomputation mismatch');
 return r;
}
export function makeActive11Snapshot(result){
 const r=validateResult(result);
 const payload={version:'active11-weekly-snapshot-v1',result:structuredClone(result),
  end:r.window.end,recommendationAllowed:false,changesMarketSelection:false};
 return {...payload,snapshotId:digest(payload)};
}
function check(s){
 const {snapshotId,...payload}=s??{};
 if(s?.version!=='active11-weekly-snapshot-v1'||s.recommendationAllowed!==false||
   s.changesMarketSelection!==false||!hash(snapshotId)||digest(payload)!==snapshotId)
  throw Error('Active11 snapshot checksum or profile mismatch');
 const r=validateResult(s.result);
 if(s.end!==r.window.end)throw Error('Active11 cutoff mismatch');
 return r;
}
function checkedHistory(history){
 if(!Array.isArray(history))throw Error('Invalid active11 history');
 for(let i=0;i<history.length;i++){
  check(history[i]);
  if(i&&history[i-1].end>=history[i].end)throw Error('Active11 history order invalid');
 }
 return history;
}
export function appendActive11Snapshot(history,snapshot){
 checkedHistory(history);check(snapshot);
 const prior=history.find(s=>s.end===snapshot.end);
 if(prior){
  if(prior.snapshotId!==snapshot.snapshotId)throw Error('Conflicting active11 cutoff');
  return structuredClone(history);
 }
 if(history.length&&history.at(-1).end>=snapshot.end)throw Error('Older active11 cutoff');
 return structuredClone([...history,snapshot]);
}
export function compareActive11Snapshots(previous,current){
 const p=check(previous),c=check(current);
 if(previous.end>=current.end)throw Error('Incompatible active11 cutoff');
 const eligible=r=>r.rows.filter(x=>x.status==='rated').map(x=>x.symbol).sort().join(',');
 const rankComparable=eligible(p)===eligible(c);
 return {version:'active11-weekly-change-v1',previousId:previous.snapshotId,currentId:current.snapshotId,
  previousEnd:previous.end,currentEnd:current.end,weeksBetween:(current.end-previous.end)/(7*DAY),
  rankComparable,rankReason:rankComparable?'same-eligible-universe':'eligible-universe-changed',
  recommendationAllowed:false,changesMarketSelection:false,rows:c.rows.map(x=>{
   const y=p.rows.find(z=>z.symbol===x.symbol);
   return {symbol:x.symbol,tf:x.tf,previousRank:y.rank,currentRank:x.rank,
    previousStatus:y.status,currentStatus:x.status,
    rankChange:rankComparable&&x.rank!==null&&y.rank!==null?y.rank-x.rank:null,
    scoreChange:rankComparable&&x.score!==null&&y.score!==null?x.score-y.score:null,
    returnChangePercentagePoints:x.values.netReturn-y.values.netReturn,
    drawdownChangePercentagePoints:x.values.drawdown-y.values.drawdown,
    previousFlags:y.flags,currentFlags:x.flags};
  })};
}
export function active11HistoryView(history,{now}={}){
 checkedHistory(history);
 if(!history.length)throw Error('No active11 snapshots');
 const s=history.at(-1),r=s.result.report;
 const payload={version:'rating-snapshot-v1',profile:PROFILE,policy:r.policy,window:r.window,
  verified:s.result.sourceVerification,universe:r.universe,rated:r.rated,capitalPerIndependentPair:800,
  feeRate:.001,rows:r.rows,limitations:r.limitations,recommendationAllowed:false,changesMarketSelection:false};
 const latest=ratingView({...payload,snapshotId:digest(payload)},{now,scope:'active',limit:11});
 return {version:'active11-weekly-history-view-v1',weeks:history.map(x=>({snapshotId:x.snapshotId,end:x.end,rated:x.result.report.rated})),
  latest,comparison:history.length>1?compareActive11Snapshots(history.at(-2),s):null,
  telegramPreview:formatRatingPreview(latest),recommendationAllowed:false,changesMarketSelection:false};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const [output,nowArg,previousPath,resultPath]=process.argv.slice(2);
 if(!output||!nowArg||Boolean(previousPath)!==Boolean(resultPath))
  throw Error('Usage: node scripts/active11-weekly-history.mjs output.json ISO-time [previous.json result.json]');
 const read=p=>JSON.parse(readFileSync(p,'utf8'));
 const prior=previousPath?read(previousPath).history:[];
 const snapshot=makeActive11Snapshot(resultPath?read(resultPath):firstArchivedActive11());
 const history=appendActive11Snapshot(prior,snapshot),report=active11HistoryView(history,{now:Date.parse(nowArg)});
 writeFileSync(output,JSON.stringify({history,report},null,2)+'\n',{flag:'wx'});
 console.log(report.telegramPreview);
}

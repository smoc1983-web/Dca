// Active-only research profile, independent of archived 19-pair ranking. No network or sender.
import {readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {ACTIVE_KEYS} from '../cloudflare/active-watchlist.mjs';
import {PROFILE as SOURCE_PROFILE,weeklyWindow,archivePlan} from './weekly-market-rating.mjs';
import {rankMarkets} from './market-rating.mjs';
import {buildWeeklySnapshot,FIRST_WEEKLY_VERIFICATION} from './weekly-rating-history.mjs';
export const PROFILE='rolling-year-active11-draft-v1';
const registry=JSON.parse(readFileSync(new URL('../strategy/markets.json',import.meta.url),'utf8'));
const goodHash=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const lex=(a,b)=>a<b?-1:a>b?1:0;
export function activeRegistry(){
 const markets=ACTIVE_KEYS.map(key=>{
  const m=registry.find(x=>x.symbol+':'+x.tf===key);
  if(!m||m.enabled!==true)throw Error('Active registry mismatch');
  return {symbol:m.symbol,tf:m.tf,enabled:true};
 });
 if(markets.length!==11||new Set(markets.map(m=>m.symbol)).size!==11||
    registry.filter(m=>m.enabled).length!==11)throw Error('Active registry mismatch');
 return markets;
}
// These are computed research observations, not independently authenticated raw candles.
export function combineActive11(inputs,window,now){
 const markets=activeRegistry(),checked=weeklyWindow(window?.end,now);
 if(Object.keys(checked).some(k=>checked[k]!==window[k]))throw Error('Invalid weekly window');
 if(!Array.isArray(inputs)||inputs.length!==markets.length||new Set(inputs.map(x=>x.observation?.symbol)).size!==markets.length)
  throw Error('Complete active11 universe required');
 const plan=archivePlan(checked);
 for(const x of inputs){
  const o=x.observation,p=x.provenance,m=markets.find(m=>m.symbol===o?.symbol);
  if(!m||x.version!==SOURCE_PROFILE||Object.keys(checked).some(k=>x.window?.[k]!==checked[k])||
    o.tf!==m.tf||p?.symbol!==m.symbol||p.tf!==m.tf||p.dataSha256!==o.dataSha256||!goodHash(p.dataSha256)||
    !goodHash(p.archiveManifestSha256)||!Number.isSafeInteger(p.retrievedAt)||p.retrievedAt<checked.end||p.retrievedAt>now||
    !Array.isArray(p.archives)||p.archives.length!==plan.length||
    p.archives.some((a,i)=>a.name!==m.symbol+'-5m-'+plan[i].period+'.zip'||a.start!==plan[i].start||
      a.end!==plan[i].end||a.rows!==(a.end-a.start)/300000||!goodHash(a.sha256)||!goodHash(a.csvSha256)))
   throw Error('Active11 observation provenance mismatch');
 }
 const result=rankMarkets({markets,observations:inputs.map(x=>x.observation),window:{start:checked.start,end:checked.end},calculatedAt:now});
 if(result.rows.length!==11||result.rows.some(r=>r.status==='missing-data'))throw Error('Incomplete active11 result');
 const report={...result,profile:PROFILE,warmupStart:checked.warmupStart,
  provenance:inputs.map(x=>x.provenance).sort((a,b)=>lex(a.symbol,b.symbol)),
  limitations:[...result.limitations,'ROLLING_WINDOW_RESET_TO_CASH','ACTIVE11_RANKS_NOT_COMPARABLE_TO_19_PAIR_RANKS','OBSERVATIONS_NOT_RAW_CANDLE_REPLAY','NO_AUTOMATIC_SELECTION'],
  recommendationAllowed:false,changesMarketSelection:false};
 return {...report,reportSha256:digest(report)};
}
export function rebuildArchivedActive11({archive,summary,verified}){
 const original=buildWeeklySnapshot({archive,summary,verified});
 const symbols=new Set(activeRegistry().map(m=>m.symbol));
 const window={...original.window,warmupStart:original.warmupStart};
 const report=combineActive11(archive.records.filter(x=>symbols.has(x.observation.symbol)),window,verified.verifiedAt);
 return {report,sourceSnapshotId:original.snapshotId,sourceVerification:{...verified},
  newCandleReplayPerformed:false,sourceAuthenticityIndependentlyVerified:false};
}
export function firstArchivedActive11(){
 const read=p=>JSON.parse(readFileSync(new URL(p,import.meta.url),'utf8'));
 return rebuildArchivedActive11({archive:read('../research/weekly-rating-2026-11-23-observations.json'),
  summary:read('../research/weekly-rating-2026-11-23-summary.json'),verified:FIRST_WEEKLY_VERIFICATION});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const [output]=process.argv.slice(2);
 if(!output)throw Error('Usage: node scripts/active11-weekly-rating.mjs output.json');
 const result=firstArchivedActive11();
 writeFileSync(output,JSON.stringify(result,null,2)+'\n',{flag:'wx'});
 for(const r of result.report.rows)console.log('ACTIVE11_RATING '+JSON.stringify({symbol:r.symbol,tf:r.tf,rank:r.rank,status:r.status,score:r.score,netReturn:r.values.netReturn,drawdown:r.values.drawdown,cycles:r.costs.find(c=>c.bps===2).cycles}));
}

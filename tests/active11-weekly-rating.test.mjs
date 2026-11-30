import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {activeRegistry,combineActive11,firstArchivedActive11,PROFILE} from '../scripts/active11-weekly-rating.mjs';
import {ACTIVE_KEYS,EXCLUDED_SYMBOLS} from '../cloudflare/active-watchlist.mjs';
import {FIRST_WEEKLY_VERIFICATION} from '../scripts/weekly-rating-history.mjs';
import {weeklyWindow} from '../scripts/weekly-market-rating.mjs';
const read=p=>JSON.parse(readFileSync(new URL(p,import.meta.url),'utf8'));
const now=FIRST_WEEKLY_VERIFICATION.verifiedAt,window=weeklyWindow(Date.UTC(2026,10,23),now);
function fixture(){
 const symbols=new Set(activeRegistry().map(m=>m.symbol));
 return read('../research/weekly-rating-2026-11-23-observations.json').records.filter(x=>symbols.has(x.observation.symbol));
}
test('active11 rebuild from previously verified archived observations, no new raw replay',()=>{
 const r=firstArchivedActive11(),report=r.report;
 assert.equal(report.profile,PROFILE);assert.equal(report.universe,11);assert.equal(report.rows.length,11);
 assert.deepEqual(report.rows.map(x=>x.symbol+':'+x.tf).sort(),[...ACTIVE_KEYS].sort());
 assert.ok(report.rows.every(x=>x.enabled&&!EXCLUDED_SYMBOLS.includes(x.symbol)));
 assert.equal(report.changesMarketSelection,false);assert.equal(report.recommendationAllowed,false);
 assert.equal(r.newCandleReplayPerformed,false);assert.equal(r.sourceAuthenticityIndependentlyVerified,false);
 assert.ok(report.limitations.includes('ACTIVE11_RANKS_NOT_COMPARABLE_TO_19_PAIR_RANKS'));
 assert.equal(report.reportSha256,firstArchivedActive11().report.reportSha256);
});
test('active11 re-ranks among eligible active pairs rather than preserving 19-pair ranks',()=>{
 const report=combineActive11(fixture(),window,now);
 assert.ok(report.rated>0);assert.equal(report.rows[0].rank,1);
 assert.ok(report.rows.every(x=>x.rank===null||x.rank<=report.rated));
 const reversed=combineActive11(fixture().reverse(),window,now);
 assert.deepEqual(reversed,report);
});
test('active11 rejects excluded, missing, duplicate and mixed-window observations',()=>{
 const f=fixture(),all=read('../research/weekly-rating-2026-11-23-observations.json').records;
 assert.throws(()=>combineActive11(f.slice(1),window,now),/universe/);
 assert.throws(()=>combineActive11([...f.slice(1),f[1]],window,now),/universe/);
 assert.throws(()=>combineActive11([...f.slice(1),all.find(x=>EXCLUDED_SYMBOLS.includes(x.observation.symbol))],window,now),/provenance/);
 f[0].provenance.archives.pop();assert.throws(()=>combineActive11(f,window,now),/provenance/);
 assert.throws(()=>combineActive11(fixture(),{...window,start:window.start+86400000},now),/window/);
});


test('archived active11 rating matches recorded exact midrank reference',()=>{
 const {report}=firstArchivedActive11();
 assert.deepEqual(report.rows.map(r=>[r.symbol,r.rank,r.score,r.minCycles]),[["ATOMUSDT",1,80.625,49],["DOTUSDT",2,64.375,32],["BTCUSDT",3,61.875,22],["ZECUSDT",4,60,121],["LDOUSDT",5,49.375,40],["UNIUSDT",6,38.75,39],["XRPUSDT",7,36.875,25],["DOGEUSDT",8,33.75,28],["LINKUSDT",9,24.375,33],["ADAUSDT",null,null,14],["TRXUSDT",null,null,17]]);
 assert.equal(report.rows.filter(r=>r.values.netReturn>0).length,7);
 assert.equal(report.rows.filter(r=>r.values.netReturn<0).length,4);
 assert.ok(report.rows.every(r=>r.costs.find(c=>c.bps===2).open));
});

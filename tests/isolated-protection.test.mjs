import test from 'node:test';
import assert from 'node:assert/strict';
import {createCollateralAccount,recordCollateralOperation} from '../cloudflare/isolated-collateral.mjs';
import {isolatedProtectionDiagnostic,isolatedProtectionPortfolio} from '../cloudflare/isolated-protection.mjs';
function fixture(){
 const raw={synthetic:true,mode:'isolated',venue:'walt-test',accountId:'a',observedAt:10,freeCollateral:'100',dcaReserve:'60',protectionCap:'30',positions:[{cycleId:'c',symbol:'BTCUSDT',leverage:3,lastDca:2,quantity:'1',averageEntry:'100',tpPrice:'103',collateral:'33.34'}]};
 const state=recordCollateralOperation(createCollateralAccount(raw),{synthetic:true,manual:true,venue:raw.venue,accountId:raw.accountId,kind:'reconcile',opId:'obs',expectedRevision:0,time:20,maxAgeMs:10,observation:{...raw,confirmed:true,complete:true,observedAt:20}}).state;
 return {synthetic:true,state,now:21,risk:{synthetic:true,venue:raw.venue,accountId:raw.accountId,expectedRevision:1,cycleId:'c',observedAt:20,markPrice:'90',stressMarkPrice:'70',lastPrice:'100',maintenanceTiers:[{upTo:'1000',rate:'0.005'}],exitFeeRate:'0.001',adverseFundingRate:'0.001',fundingPeriods:1},policy:{synthetic:true,maxAgeMs:10,targetHeadroom:'10',minimumTopup:'1',topupStep:'0.1',maxAdditionalCollateral:'30'}};
}
const calc=isolatedProtectionDiagnostic;
test('stress headroom and rounded hypothetical topup match hand calculation',()=>{const f=fixture(),before=structuredClone(f.state),r=calc(f);assert.equal(r.currentHeadroom,'22.71');assert.equal(r.stressHeadroom,'2.85');assert.equal(r.requiredTopup,'7.2');assert.equal(r.feasibleTopup,'7.2');assert.equal(r.status,'hypothetical-buffer-feasible');assert.deepEqual(f.state,before);assert.equal(r.liquidationPrice,null);assert.equal(r.recommendationAllowed,false);});
test('DCA reserve protected and no partial transfer presented as sufficient',()=>{const f=fixture();f.state.dcaReserve='95';const r=calc(f);assert.equal(r.availableProtectionReserve,'5');assert.equal(r.status,'insufficient-protection-reserve');assert.equal(r.shortfall,'2.2');assert.equal(r.feasibleTopup,null);});
test('confirmed usage and venue limit both constrain reserve',()=>{const f=fixture();f.state.confirmedAdded='27';f.policy.maxAdditionalCollateral='2.95';const r=calc(f);assert.equal(r.availableProtectionReserve,'3');assert.equal(r.maxPermittedHypothetical,'2.9');assert.equal(r.feasibleTopup,null);});
test('minimum and increment applied only when buffer is deficient',()=>{const f=fixture();f.policy.targetHeadroom='3';f.policy.minimumTopup='1.05';assert.equal(calc(f).requiredTopup,'1.1');f.policy.targetHeadroom='2';const r=calc(f);assert.equal(r.status,'buffer-met');assert.equal(r.requiredTopup,'0');assert.equal(r.feasibleTopup,null);});
test('current maintenance breach is not a rescue calculation',()=>{const f=fixture();f.risk.markPrice='60';f.risk.stressMarkPrice='55';const r=calc(f);assert.equal(r.status,'current-model-breach');assert.equal(r.feasibleTopup,null);});
test('unknown tier and missing risk data block',()=>{const f=fixture();f.risk.maintenanceTiers=[{upTo:'80',rate:'0.005'}];assert.deepEqual(calc(f).reasons,['maintenance-tier-unknown']);delete f.risk.maintenanceTiers;assert.equal(calc(f).status,'blocked');});
test('scope revision and freshness checked',()=>{for(const patch of [{venue:'other'},{accountId:'b'},{expectedRevision:0},{observedAt:19},{observedAt:22}]){const f=fixture();Object.assign(f.risk,patch);assert.equal(calc(f).status,'blocked');}const f=fixture();f.now=31;assert.equal(calc(f).status,'blocked');});
test('pending and unconfirmed account never pass',()=>{const f=fixture();f.state.requests.push({status:'uncertain',amount:'1',confirmed:'0'});assert.equal(calc(f).status,'blocked');const g=fixture();delete g.state.reconciliation;assert.equal(calc(g).status,'blocked');});
test('risk policy must be explicit and synthetic, no defaults',()=>{for(const patch of [{synthetic:false},{targetHeadroom:undefined},{topupStep:'0'},{maxAgeMs:0},{maxAdditionalCollateral:undefined}]){const f=fixture();Object.assign(f.policy,patch);assert.equal(calc(f).status,'blocked');}});

function portfolioFixture(){
 const f=fixture(),p={...f.state.positions[0],cycleId:'d',symbol:'ADAUSDT'};
 f.state.positions.push(p);
 f.risks=[{...f.risk,maxAdditionalCollateral:'30'},{...f.risk,cycleId:'d',maxAdditionalCollateral:'30'}];
 return f;
}
test('joint protection does not count shared reserve twice',()=>{
 const f=portfolioFixture();f.state.protectionCap='10';
 const before=structuredClone(f.state),r=isolatedProtectionPortfolio(f);
 assert.equal(r.requiredTotal,'14.4');assert.equal(r.availableProtectionReserve,'10');assert.equal(r.shortfall,'4.4');
 assert.equal(r.jointBufferFeasible,false);assert.ok(r.reasons.includes('shared-protection-reserve-insufficient'));
 assert.equal(r.cycles.every(x=>x.status==='hypothetical-buffer-feasible'),true);
 assert.deepEqual(f.state,before);assert.equal(r.recommendationAllowed,false);assert.equal(r.liquidationPrice,null);
 f.state.protectionCap='30';assert.equal(isolatedProtectionPortfolio(f).jointBufferFeasible,true);
});
test('portfolio fails closed on incomplete duplicate or asynchronous observations',()=>{
 for(const edit of [f=>f.risks.pop(),f=>f.risks[1].cycleId='c',f=>f.risks[1].observedAt=21,
  f=>f.risks[1].expectedRevision=0,f=>delete f.risks[1].maxAdditionalCollateral]){
  const f=portfolioFixture();edit(f);const r=isolatedProtectionPortfolio(f);
  assert.equal(r.status,'blocked');assert.equal(r.jointBufferFeasible,false);assert.equal(r.requiredTotal,null);
 }
});
test('portfolio respects per-cycle cap and never implies rescue after maintenance breach',()=>{
 const f=portfolioFixture();f.risks[1].maxAdditionalCollateral='1';
 assert.ok(isolatedProtectionPortfolio(f).reasons.includes('individual-limit-exceeded'));
 f.risks[1].markPrice='60';f.risks[1].stressMarkPrice='55';
 const r=isolatedProtectionPortfolio(f);assert.equal(r.status,'current-model-breach');assert.equal(r.jointBufferFeasible,false);
});

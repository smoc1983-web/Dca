import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as entry from '../cloudflare/development-dashboard-stand.mjs';
import {standConfig,STAND_ACCOUNT} from '../cloudflare/dashboard-stand-config.mjs';
const stand=entry.default;
const config={synthetic:true,accountId:STAND_ACCOUNT,ownerId:'test-owner',origin:'https://dashboard.fixture',signingKey:'A'.repeat(43),gatewayToken:'B'.repeat(43),ttlSeconds:60,settingsEnabled:false,modelLevelsEnabled:false};
function fixture(c=config){return {DEV_BROWSER_STAND:'isolated-dashboard-v1',DEV_BROWSER_MODE:'synthetic',DEV_BROWSER_ORIGIN:config.origin,DEV_BROWSER_CONFIG_JSON:JSON.stringify(c),DEV_BROWSER_DB:{},DEV_BROWSER_MONITOR_DB:{}};}
test('stand requires isolated configuration, distinct bindings, explicit flags and matching scope',async()=>{
 assert.deepEqual(await standConfig(fixture()),config);
 for(const env of [{...fixture(),DEV_BROWSER_STAND:'production'},{...fixture(),DEV_BROWSER_CONFIG_JSON:'{'},{...fixture(),DEV_BROWSER_ORIGIN:'https://other.fixture'},fixture({...config,accountId:'live'}),fixture({...config,chartFixtures:{}}),fixture({...config,settingsEnabled:undefined}),fixture({...config,signingKey:config.gatewayToken})]){
  const res=await stand.fetch(new Request(config.origin+'/synthetic/browser/page'),env);
  assert.equal(res.status,503);assert.equal(res.headers.get('Cache-Control'),'no-store');assert.deepEqual(await res.json(),{status:'unavailable'});
 }
 const same=fixture();same.DEV_BROWSER_MONITOR_DB=same.DEV_BROWSER_DB;
 await assert.rejects(standConfig(same),/Isolated/);
});
test('template has no production entrypoint, routes, cron, usable database identifiers or secrets',()=>{
 const c=JSON.parse(readFileSync(new URL('../cloudflare/wrangler.dashboard-test.example.json',import.meta.url),'utf8'));
 assert.equal(c.name,'dca800-dashboard-test');assert.equal(c.main,'development-dashboard-stand.mjs');
 assert.equal(c.workers_dev,false);assert.equal(c.preview_urls,false);assert.deepEqual(c.triggers.crons,[]);assert.equal(c.routes,undefined);
 assert.deepEqual(c.d1_databases.map(x=>x.binding),['DEV_BROWSER_DB','DEV_BROWSER_MONITOR_DB']);
 assert.ok(c.d1_databases.every(x=>x.database_id.startsWith('REPLACE_')));
 assert.notEqual(c.d1_databases[0].database_id,c.d1_databases[1].database_id);
 assert.equal(c.vars.DEV_BROWSER_CONFIG_JSON,undefined);assert.equal(stand.scheduled,undefined);assert.deepEqual(Object.keys(entry),['default']);
});

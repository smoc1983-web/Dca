import test from 'node:test';
import assert from 'node:assert/strict';
import {browserForm,csrfFor,sessionHash} from '../cloudflare/dashboard-browser-security.mjs';
import {renderSettingsPage} from '../cloudflare/dashboard-page.mjs';
const origin='https://fixture.test';
const token=await csrfFor('signed-cookie');
const req=(body,over={})=>new Request(origin+'/synthetic/browser/settings',{method:'POST',body,headers:{Origin:origin,'Content-Type':'application/x-www-form-urlencoded',...over}});
test('CSRF is session scoped and domain separated from revocation hash',async()=>{
 assert.notEqual(token,await csrfFor('different-cookie'));assert.notEqual(token,await sessionHash('signed-cookie'));
 assert.match(token,/^[a-f0-9]{64}$/);
});
test('browser forms enforce exact origin, fields, size and CSRF',async()=>{
 const good='csrf='+token+'&action=preview&value=1000';
 assert.deepEqual(await browserForm(req(good),origin,token,['action','value']),{action:'preview',value:'1000'});
 for(const r of [req(good,{Origin:'https://other.test'}),req(good,{'Content-Type':'text/plain'}),req(good+'&value=2000'),req(good+'&unknown=1'),req(good.replace(token,'0'.repeat(64))),req(good+'&x='+ 'x'.repeat(513))]){
  assert.equal(await browserForm(r,origin,token,['action','value']),null);
 }
});
test('settings forms never show confirm without preview and escape status',()=>{
 const html=renderSettingsPage({csrf:token,capital:'800',message:'<script>bad</script>'});
 assert.match(html,/Текущий капитал: 800 USDT/);assert.doesNotMatch(html,/<script>|Подтвердить изменение/);assert.match(html,/&lt;script&gt;/);
 assert.throws(()=>renderSettingsPage({csrf:'invalid',capital:'800'}));
});

test('settings preview exposes exact values and distinct POST actions without leaking code in navigation',()=>{
 const preview={code:'b'.repeat(32),expiresAt:Date.UTC(2026,11,1),preview:{previousCapital:'800',proposedCapital:'1000',after:{held:'520.05078125',deficit:'0'},unchangedFreeCash:'279.94921875',afterCash:{conservativeNewCash:'0'},nextPlan:{total:'650.0634765625'},reasons:['CASH_RECONCILIATION_REQUIRED']}};
 const html=renderSettingsPage({csrf:token,capital:'800',preview});
 assert.match(html,/520\.05078125 USDT/);assert.match(html,/650\.0634765625 USDT/);
 assert.equal((html.match(/method="post" action="\/synthetic\/browser\/settings"/g)??[]).length,2);
 assert.match(html,/name="action" value="preview"/);assert.match(html,/name="action" value="confirm"/);
 assert.match(html,/name="value" value="b{32}"/);assert.doesNotMatch(html,/href="[^"]*b{32}/);
 assert.match(html,/inputmode="decimal" maxlength="21" required/);
});

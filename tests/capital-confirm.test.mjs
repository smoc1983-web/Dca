import test from 'node:test';
import assert from 'node:assert/strict';
import {CapitalConfirmation} from '../cloudflare/capital-confirm.mjs';
import {handleReadOnlyUpdate} from '../cloudflare/telegram-readonly.mjs';
test('capital confirmation requires explicit synthetic scoped policy and rejects invalid code before storage',async()=>{
 const p={synthetic:true,accountId:'a',scope:'tg-101',ttlMs:60000};
 for(const over of [{synthetic:false},{accountId:''},{scope:''},{ttlMs:0},{ttlMs:300001}])assert.throws(()=>new CapitalConfirmation({}, {...p,...over}),/policy/);
 const s=new CapitalConfirmation({},p);assert.match((await s.confirm({code:'invalid',now:1})).text,/недействительно/);
 for(const capital of ['-1','1e3','1,5','01','1.123456789','1000000000000'])await assert.rejects(s.preview({capital,now:1}),/Invalid/);
});
test('deposit adapter called only when enabled and owner claim succeeds',async()=>{
 const now=1800000000000,secret='A'.repeat(43),config={synthetic:true,secret,ownerUserId:101,ownerChatId:101,botUsername:'FixtureBot',maxUpdateAgeMs:60000,depositEnabled:true};
 let calls=0;
 const input={config,headerSecret:secret,now,update:{update_id:1,message:{text:'/deposit 1000',date:now/1000,chat:{type:'private',id:101},from:{id:101,is_bot:false}}},claim:async()=> 'claimed',read:async()=>{throw Error('unexpected');},deposit:async x=>{calls++;assert.equal(x.argument,'1000');return {synthetic:true,text:'preview'};}};
 assert.equal((await handleReadOnlyUpdate({...input,config:{...config,depositEnabled:false}})).status,'ignored');
 assert.equal((await handleReadOnlyUpdate({...input,headerSecret:'B'.repeat(43)})).status,'ignored');
 assert.equal((await handleReadOnlyUpdate({...input,claim:async()=> 'duplicate'})).status,'duplicate');
 assert.equal(calls,0);assert.equal((await handleReadOnlyUpdate(input)).status,'prepared');assert.equal(calls,1);
});

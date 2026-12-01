import test from 'node:test';
import assert from 'node:assert/strict';
import {handleReadOnlyUpdate,READ_COMMANDS} from '../cloudflare/telegram-readonly.mjs';
const now=1800000000000,secret='A'.repeat(43);
const config={synthetic:true,secret,ownerUserId:101,ownerChatId:101,botUsername:'DcaFixtureBot',maxUpdateAgeMs:60000};
function fixture(text='/status'){
 const calls=[];
 const input={config,headerSecret:secret,now,update:{update_id:1,message:{text,date:now/1000,chat:{type:'private',id:101},from:{id:101,is_bot:false}}},
  claim:async x=>{calls.push(['claim',x]);return 'claimed';},
  read:async x=>{calls.push(['read',x]);return {synthetic:true,text:'Синтетический ответ'};}};
 return {input,calls};
}
test('owner can request only explicit read commands; no sender invoked',async()=>{
 for(const command of READ_COMMANDS){
  const {input,calls}=fixture('/'+command+'@DcaFixtureBot');
  const r=await handleReadOnlyUpdate(input);assert.equal(r.status,'prepared');assert.equal(r.reply.chatId,101);assert.equal(r.reply.parseMode,null);
  assert.equal(calls[0][0],'claim');assert.equal(calls.length,command==='help'?1:2);
  if(command!=='help')assert.equal(calls[1][1].command,command);
 }
});
test('wrong secret, foreign user/chat, group, bot, forwarded and stale updates never read or claim',async()=>{
 for(const edit of [f=>f.headerSecret='B'.repeat(43),f=>f.update.message.from.id=999,
  f=>f.update.message.chat.id=999,f=>f.update.message.chat.type='group',f=>f.update.message.from.is_bot=true,
  f=>f.update.message.forward_origin={},f=>f.update.message.date-=61,f=>f.update.message.date++,
  f=>f.update.edited_message={},f=>f.config={...config,synthetic:false}]){
  const {input,calls}=fixture();edit(input);assert.equal((await handleReadOnlyUpdate(input)).status,'ignored');assert.deepEqual(calls,[]);
 }
});
test('unknown command shows only help; no write commands, args, or foreign bot routing',async()=>{
 const x=fixture('/buy');assert.match((await handleReadOnlyUpdate(x.input)).reply.text,/только чтение/);assert.equal(x.calls.length,1);
 for(const text of ['/settings 1000','/balance@OtherBot','/status\n','/STATUS','hello']){
  const f=fixture(text);assert.equal((await handleReadOnlyUpdate(f.input)).status,'ignored');assert.deepEqual(f.calls,[]);
 }
});
test('duplicate or rate limit stops before reading',async()=>{
 for(const status of ['duplicate','rate-limited','unexpected']){
  const {input,calls}=fixture();input.claim=async()=>status;
  const r=await handleReadOnlyUpdate(input);assert.equal(r.status,status==='unexpected'?'unavailable':status);assert.equal(r.reply,null);assert.deepEqual(calls,[]);
 }
});
test('reader and claim failures do not expose secrets, errors or raw data',async()=>{
 for(const read of [async()=>{throw Error(secret);},async()=>({secret}),async()=>({synthetic:false,text:secret}),async()=>({synthetic:true,text:'a'.repeat(3901)})]){
  const {input}=fixture();input.read=read;assert.deepEqual(await handleReadOnlyUpdate(input),{status:'unavailable',reply:null});
 }
 const {input,calls}=fixture();input.claim=async()=>{throw Error(secret);};assert.deepEqual(await handleReadOnlyUpdate(input),{status:'unavailable',reply:null});assert.deepEqual(calls,[]);
});

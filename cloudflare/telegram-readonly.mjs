// Synthetic-only command boundary. No sender, network, webhook registration or trading.
import {isSyntheticToken,matchesToken} from './synthetic-bearer.mjs';
export const READ_COMMANDS=Object.freeze(['status','positions','balance','stats','rating','health','settings','help']);
const labels=Object.freeze({status:'Статус',positions:'Позиции',balance:'Баланс',stats:'Статистика',rating:'Рейтинг',health:'Диагностика',settings:'Настройки',help:'Помощь'});
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const positive=n=>integer(n)&&n>0;
const maxAge=3600000;
const ignore=()=>({status:'ignored',reply:null});
const unavailable=()=>({status:'unavailable',reply:null});
const help='DCA800 — тестовый режим, только чтение.\n'+READ_COMMANDS.map(c=>'/'+c+' — '+labels[c]).join('\n');
function validConfig(c){
 return c?.synthetic===true&&isSyntheticToken(c.secret)&&positive(c.ownerUserId)&&
  positive(c.ownerChatId)&&c.ownerChatId===c.ownerUserId&&
  typeof c.botUsername==='string'&&/^[A-Za-z0-9_]{5,32}$/.test(c.botUsername)&&
  positive(c.maxUpdateAgeMs)&&c.maxUpdateAgeMs<=maxAge;
}
function authorizedMessage(update,c,now,depositEnabled){
 if(!integer(update?.update_id)||!update.message||update.edited_message||update.callback_query)return null;
 const m=update.message;
 if(m?.chat?.type!=='private'||m.chat.id!==c.ownerChatId||m.from?.id!==c.ownerUserId||
  m.from?.is_bot!==false||m.sender_chat||m.forward_origin||m.is_automatic_forward||
  !positive(m.date)||!Number.isSafeInteger(m.date*1000)||m.date*1000>now||
  now-m.date*1000>c.maxUpdateAgeMs||typeof m.text!=='string'||m.text.length>128)return null;
 if(depositEnabled){
  const d=m.text.match(/^\/deposit(?:@([A-Za-z0-9_]{5,32}))?(?: (.*))?$/);
  if(d&&d[0]===m.text&&(!d[1]||d[1].toLowerCase()===c.botUsername.toLowerCase()))return {command:'deposit',argument:d[2]??'',updateId:update.update_id};
 }
 const match=m.text.match(/^\/([a-z]+)(?:@([A-Za-z0-9_]{5,32}))?$/);
 if(!match||match[0]!==m.text||match[2]&&match[2].toLowerCase()!==c.botUsername.toLowerCase())return null;
 return {command:READ_COMMANDS.includes(match[1])?match[1]:null,updateId:update.update_id};
}
// claim must be atomic, durable, scoped to this bot, and enforce dedup/rate policy.
// It runs only after secret and owner checks. Mark-before-read: no retries assumed after failure.
export async function handleReadOnlyUpdate({config,headerSecret,update,now,claim,read,deposit}={}){
 if(!validConfig(config)||!integer(now)||!isSyntheticToken(headerSecret)||
  typeof claim!=='function'||typeof read!=='function')return ignore();
 try{
  if(!await matchesToken(headerSecret,config.secret))return ignore();
  const accepted=authorizedMessage(update,config,now,config.depositEnabled===true&&typeof deposit==='function');
  if(!accepted)return ignore();
  const claimed=await claim({updateId:accepted.updateId,now});
  if(claimed==='duplicate'||claimed==='rate-limited')return {status:claimed,reply:null};
  if(claimed!=='claimed')return unavailable();
  const command=accepted.command;
  if(command===null||command==='help')return {status:'prepared',reply:{chatId:config.ownerChatId,text:help+(config.depositEnabled===true&&typeof deposit==='function'?'\n/deposit — расчёт и подтверждение выделенного капитала':''),parseMode:null},synthetic:true};
  // Reader returns pre-rendered plain text from a trusted, account-scoped adapter.
  // Never serialize arbitrary database records or errors here.
  const data=command==='deposit'?await deposit({argument:accepted.argument,now}):await read({command,now});
  if(data?.synthetic!==true||typeof data.text!=='string'||!data.text.trim()||data.text.length>3900)
   return unavailable();
  return {status:'prepared',reply:{chatId:config.ownerChatId,text:'DCA800 — тестовый режим\n'+data.text,parseMode:null},synthetic:true};
 }catch{return unavailable();}
}

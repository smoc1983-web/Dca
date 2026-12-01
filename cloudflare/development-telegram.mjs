// Isolated HTTP rehearsal only. Never register as a real Telegram webhook.
// Prepared replies are test JSON, not Telegram Bot API instructions.
import {isSyntheticToken,matchesToken} from './synthetic-bearer.mjs';
import {handleReadOnlyUpdate} from './telegram-readonly.mjs';
import {createTelegramDeposit} from './capital-confirm.mjs';
import {TelegramClaimStore} from './telegram-claim-store.mjs';
import {createTelegramCommandReader} from './telegram-command-read.mjs';
const reply=(status,code=200,extra={})=>Response.json(typeof status==='string'?{status}:status,{status:code,headers:{'Cache-Control':'no-store',...extra}});
const LIMIT=8192;
async function body(request){
 if(request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()!=='application/json'||!request.body)throw Error('JSON required');
 const reader=request.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
 let n=0,text='';
 try{
  for(;;){
   const {done,value}=await reader.read();if(done)break;
   n+=value.byteLength;if(n>LIMIT){await reader.cancel();throw Error('Body limit');}
   text+=decoder.decode(value,{stream:true});
  }
  const parsed=JSON.parse(text+decoder.decode());
  if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw Error('Invalid update');
  return parsed;
 }finally{reader.releaseLock();}
}
export default {
 async fetch(request,env){
  const url=new URL(request.url);
  if(env.DEV_TELEGRAM_MODE!=='synthetic'||url.pathname!=='/synthetic/telegram/update'||url.search)return reply('not-found',404);
  if(request.method!=='POST')return reply('method-not-allowed',405,{Allow:'POST'});
  const config=env.DEV_TELEGRAM_CONFIG,secret=request.headers.get('X-Telegram-Bot-Api-Secret-Token');
  if(config?.synthetic!==true||!isSyntheticToken(config.secret))return reply('unavailable',503);
  try{
   if(!isSyntheticToken(secret)||!await matchesToken(secret,config.secret))return reply('unauthorized',401);
   let update;
   try{update=await body(request);}catch{return reply('invalid-update',400);}
   const ledgerDb=env.DEV_TELEGRAM_LEDGER_DB,monitorDb=env.DEV_TELEGRAM_MONITOR_DB;
   const read=createTelegramCommandReader({synthetic:true,accountId:config.accountId,ledgerDb,monitorDb,healthPolicy:config.healthPolicy});
   const store=new TelegramClaimStore(ledgerDb,{synthetic:true,botScope:config.botScope,limit:config.limit,windowMs:config.windowMs});
   const claim=async raw=>{
    const marker=await ledgerDb.prepare('SELECT account_id FROM dev_ledger_account WHERE singleton=1').first();
    if(marker?.account_id!==config.accountId)throw Error('Account scope unavailable');
    return store.claim(raw);
   };
   const deposit=config.depositEnabled===true?createTelegramDeposit(ledgerDb,config):undefined;
   const result=await handleReadOnlyUpdate({config,headerSecret:secret,update,now:Date.now(),claim,read,deposit});
   return result.status==='unavailable'?reply('unavailable',503):reply(result);
  }catch{return reply('unavailable',503);}
 }
};

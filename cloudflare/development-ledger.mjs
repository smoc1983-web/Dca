// HTTP entry for synthetic accounts. Never select a DB using request data.
import {isSyntheticToken,matchesToken,readBearer} from './synthetic-bearer.mjs';
import {BudgetStore} from './budget-store.mjs';
import {CashStore} from './cash-store.mjs';
import {units} from './ledger-decimal.mjs';
import {LedgerWriteConflict,LedgerWriteValidation,TradeLedgerStore,normalizeLedgerOperation} from './trade-store.mjs';

const accountId=/^[A-Za-z0-9_-]{1,64}$/;
const bindingName=/^DEV_LEDGER_DB_[A-Z0-9_]{1,24}$/;
const reply=(data,status=200,extra={})=>Response.json(data,{status,headers:{'Cache-Control':'no-store',...extra}});
const unavailable=()=>reply({status:'unavailable'},503);

function accountDirectory(accounts){
 if(!Array.isArray(accounts)||!accounts.length||accounts.length>16)return null;
 const ids=new Set(),bindings=new Set(),tokens=new Set();
 for(const account of accounts){
  if(typeof account?.id!=='string'||!accountId.test(account.id)||typeof account.binding!=='string'||
     !bindingName.test(account.binding)||!isSyntheticToken(account.token)||
     (account.canWrite!==undefined&&typeof account.canWrite!=='boolean')||
     (account.budgeted!==undefined&&typeof account.budgeted!=='boolean')||
     ids.has(account.id)||bindings.has(account.binding)||tokens.has(account.token))return null;
  ids.add(account.id);
  bindings.add(account.binding);
  tokens.add(account.token);
 }
 return accounts;
}

const writeKeys=new Set(['kind','opId','execution','expectedVersion','reason','expectedBudgetRevision']);
const reviewKeys=new Set(['opId','cycleId','expectedBudgetRevision','expectedLedgerRevision','expectedCashRevision','ordersReviewed']);
const previewKeys=new Set(['opId','capital']);
const confirmKeys=new Set(['opId','capital','previousCapital','expectedBudgetRevision','expectedLedgerRevision','expectedCashRevision','confirmed']);
const maxBodyBytes=8192;
const revision=value=>Number.isSafeInteger(value)&&value>=0;

async function readCommand(request){
 if(request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase()!=='application/json'||!request.body)
  throw new LedgerWriteValidation('JSON required');
 const reader=request.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
 let text='',size=0;
 try{
  for(;;){
   const {done,value}=await reader.read();
   if(done)break;
   size+=value.byteLength;
   if(size>maxBodyBytes){await reader.cancel();throw Error('Body limit');}
   text+=decoder.decode(value,{stream:true});
  }
  text+=decoder.decode();
  const body=JSON.parse(text);
  if(!body||Array.isArray(body)||typeof body!=='object'||typeof body.opId!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(body.opId))
   throw Error('Invalid command');
  return body;
 }catch{throw new LedgerWriteValidation('Invalid command');}
 finally{reader.releaseLock();}
}

function manualCommand(body,account,now){
 try{
  if(Object.keys(body).some(k=>!writeKeys.has(k))||
     !['fill','correct'].includes(body.kind)||
     (body.kind==='fill'&&(Object.hasOwn(body,'expectedVersion')||Object.hasOwn(body,'reason')))||
     body.execution?.source!=='manual'||body.execution.confirmed!==true||
     !Number.isSafeInteger(body.execution.time)||body.execution.time>now)
   throw Error('Invalid manual request');
  const {expectedBudgetRevision,...fields}=body;
  const command={...fields,opId:'http:'+body.opId,actor:account.id,recordedAt:now};
  if(account.budgeted===true){
   if(!revision(expectedBudgetRevision))throw Error('Invalid budget revision');
   const normalized=normalizeLedgerOperation(command);
   return {...normalized,id:normalized.execution.cycleId,expectedRevision:expectedBudgetRevision,confirmed:true};
  }
  if(Object.hasOwn(body,'expectedBudgetRevision'))throw Error('Unexpected budget revision');
  return command;
 }catch{throw new LedgerWriteValidation('Invalid manual request');}
}

function correctionReview(body,account,now){
 const {opId,cycleId,expectedBudgetRevision,expectedLedgerRevision,expectedCashRevision,ordersReviewed}=body;
 if(Object.keys(body).some(k=>!reviewKeys.has(k))||typeof cycleId!=='string'||!cycleId.trim()||cycleId.length>128||
    ![expectedBudgetRevision,expectedLedgerRevision,expectedCashRevision].every(revision)||ordersReviewed!==true)
  throw new LedgerWriteValidation('Invalid correction review');
 return {kind:'reviewCorrection',id:cycleId,opId:'http:'+opId,actor:account.id,recordedAt:now,confirmed:true,ordersReviewed,
  expectedRevision:expectedBudgetRevision,expectedLedgerRevision,expectedCashRevision};
}

function capitalConfirmation(body,account,now){
 const {opId,capital,previousCapital,expectedBudgetRevision,expectedLedgerRevision,expectedCashRevision,confirmed}=body;
 try{
  if(Object.keys(body).some(k=>!confirmKeys.has(k))||confirmed!==true||
     ![expectedBudgetRevision,expectedLedgerRevision,expectedCashRevision].every(revision)||
     typeof capital!=='string'||typeof previousCapital!=='string'||units(capital)<0n||units(previousCapital)<0n)
   throw Error('Invalid confirmation');
 }catch{throw new LedgerWriteValidation('Invalid capital confirmation');}
 return {kind:'confirmCapital',opId:'http:'+opId,actor:account.id,recordedAt:now,confirmed:true,
  capital,previousCapital,expectedRevision:expectedBudgetRevision,expectedLedgerRevision,expectedCashRevision};
}

function executionPage(params){
 const options={};
 for(const [name,value] of params){
  if(!['limit','before','revision'].includes(name)||Object.hasOwn(options,name)||!/^\d{1,16}$/.test(value))
   throw new LedgerWriteValidation('Invalid ledger page');
  options[name]=Number(value);
 }
 return options;
}

export default {
 async fetch(request,env){
  const url=new URL(request.url);
  const ledger=url.pathname==='/ledger';
  const paged=url.pathname==='/ledger/executions';
  const budget=url.pathname==='/ledger/budget';
  const review=url.pathname==='/ledger/budget/review-correction';
  const preview=url.pathname==='/ledger/budget/preview-capital';
  const confirm=url.pathname==='/ledger/budget/confirm-capital';
  if(env.DEV_LEDGER_MODE!=='synthetic'||(!ledger&&!paged&&!budget&&!review&&!preview&&!confirm)||(!paged&&url.search))
   return reply({status:'not-found'},404);
  const allowed=ledger?['GET','POST']:(review||preview||confirm)?['POST']:['GET'];
  if(!allowed.includes(request.method))return reply({status:'method-not-allowed'},405,{Allow:allowed.join(', ')});
  const accounts=accountDirectory(env.DEV_LEDGER_ACCOUNTS);
  if(!accounts)return unavailable();
  const candidate=readBearer(request);
  const matches=candidate?await Promise.all(accounts.map(a=>matchesToken(candidate,a.token))):[];
  const account=accounts[matches.indexOf(true)];
  if(!account)return reply({status:'unauthorized'},401,{'WWW-Authenticate':'Bearer'});
  if(request.method==='POST'&&account.canWrite!==true)return reply({status:'forbidden'},403);
  if((budget||review||preview||confirm)&&account.budgeted!==true)return reply({status:'not-found'},404);
  try{
   const db=env[account.binding];
   const marker=await db.prepare('SELECT account_id FROM dev_ledger_account WHERE singleton=1').first();
   if(marker?.account_id!==account.id)return unavailable();
   if(budget){
    const status=await new CashStore(db).reconciliationStatus();
    return reply({status:'available',accountId:account.id,...status});
   }
   if(request.method==='POST'){
    const body=await readCommand(request),now=Date.now();
    if(preview){
     try{if(Object.keys(body).some(k=>!previewKeys.has(k))||typeof body.capital!=='string'||units(body.capital)<0n)throw Error('Invalid capital');}
     catch{throw new LedgerWriteValidation('Invalid capital preview');}
     const result=await new CashStore(db).previewCapital({capital:body.capital,now});
     return reply({status:'available',accountId:account.id,...result});
    }
    const command=confirm?capitalConfirmation(body,account,now):review?correctionReview(body,account,now):manualCommand(body,account,now);
    if(account.budgeted===true){
     const {status,state}=await new BudgetStore(db).apply(command,{serverTimestamp:true});
     return reply({status,budgetRevision:state.revision},status==='stored'?201:200);
    }
    const store=new TradeLedgerStore(db);
    const result=await store.write(command,{serverTimestamp:true});
    return reply(result,result.status==='stored'?201:200);
   }
   const store=new TradeLedgerStore(db);
   if(paged){
    try{
     const page=await store.pageExecutions(executionPage(url.searchParams));
     return reply({status:'available',accountId:account.id,...page});
    }catch(error){
     if(error instanceof LedgerWriteValidation)return reply({status:'invalid-page'},400);
     throw error;
    }
   }
   const {revision,executions,cycles}=await store.snapshot();
   return reply({status:'available',accountId:account.id,revision,executions,cycles});
  }catch(error){
   if(error instanceof LedgerWriteValidation)return reply({status:confirm?'invalid-confirmation':preview?'invalid-preview':review?'invalid-review':'invalid-execution'},400);
   if(error instanceof LedgerWriteConflict)return reply({status:'conflict'},409);
   return unavailable();
  }
 }
};

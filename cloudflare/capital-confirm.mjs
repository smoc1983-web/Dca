// Shared synthetic capital allocation confirmation. Never moves cash or executes orders.
import {CashStore} from './cash-store.mjs';
import {BudgetStore} from './budget-store.mjs';
import {LedgerWriteConflict} from './trade-store.mjs';
import {units,decimalString} from './ledger-decimal.mjs';
const id=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(s);
const validTime=n=>Number.isSafeInteger(n)&&n>=0&&n<=8640000000000000;
const hex=b=>Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');
const digest=async s=>hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))));
const amount=s=>typeof s==='string'&&/^(0|[1-9]\d{0,11})(\.\d{1,8})?$/.test(s);
const generic={synthetic:true,text:'Подтверждение недействительно, истекло или уже использовано. Запросите новый расчёт.'};
// Bounded, account-scoped expiry cleanup. Audit journals are never touched.
export async function purgeExpiredConfirmations(db,accountId,now){
 if(!id(accountId)||!validTime(now))throw Error('Invalid cleanup scope');
 const r=await db.prepare('DELETE FROM dev_capital_confirmation WHERE rowid IN (SELECT rowid FROM dev_capital_confirmation WHERE account_id=? AND expires_at<=? ORDER BY expires_at LIMIT 32)').bind(accountId,now).run();
 return r.meta.changes;
}
export class CapitalConfirmation{
 constructor(db,{synthetic,accountId,scope,ttlMs,sessionHash}={}){
  if(synthetic!==true||!id(accountId)||!id(scope)||!Number.isSafeInteger(ttlMs)||ttlMs<10000||ttlMs>300000)throw Error('Explicit synthetic confirmation policy required');
  if(scope.startsWith('web-')?(typeof sessionHash!=='string'||! /^[a-f0-9]{64}$/.test(sessionHash)||scope!=='web-'+sessionHash.slice(0,48)):sessionHash!==undefined)throw Error('Invalid browser confirmation scope');
  this.db=db;this.accountId=accountId;this.scope=scope;this.ttlMs=ttlMs;this.sessionHash=sessionHash;
 }
 // Only trusted server config controls this fixed SQL fragment.
 guard(now){
  return this.sessionHash?{sql:'EXISTS(SELECT 1 FROM dev_dashboard_active_session WHERE account_id=? AND session_hash=? AND issued_at<=? AND expires_at>?)',args:[this.accountId,this.sessionHash,now,now]}:{sql:'1=1',args:[]};
 }
 async marker(){
  const m=await this.db.prepare('SELECT account_id FROM dev_ledger_account WHERE singleton=1').first();
  if(m?.account_id!==this.accountId)throw Error('Account scope unavailable');
 }
 async preview({capital,now}){
  if(!amount(capital)||!validTime(now)||!validTime(now+this.ttlMs))throw Error('Invalid capital preview');
  await this.marker();
  await purgeExpiredConfirmations(this.db,this.accountId,now);
  const v=await new CashStore(this.db).previewCapital({capital:decimalString(units(capital)),now});
  const code=hex(crypto.getRandomValues(new Uint8Array(16))),hash=await digest(code);
  const payload={capital:v.proposedCapital,previousCapital:v.previousCapital,expectedRevision:v.budgetRevision,expectedLedgerRevision:v.ledgerRevision,expectedCashRevision:v.cashRevision};
  const guard=this.guard(now);
  const result=await this.db.prepare('INSERT INTO dev_capital_confirmation(account_id,scope,code_hash,issued_at,expires_at,consumed,payload) SELECT ?,?,?,?,?,0,? WHERE '+guard.sql+' ON CONFLICT(account_id,scope) DO UPDATE SET code_hash=excluded.code_hash,issued_at=excluded.issued_at,expires_at=excluded.expires_at,consumed=0,payload=excluded.payload WHERE excluded.issued_at>=dev_capital_confirmation.issued_at')
   .bind(this.accountId,this.scope,hash,now,now+this.ttlMs,JSON.stringify(payload),...guard.args).run();
  if(result.meta.changes!==1)throw Error('Confirmation unavailable');
  return {synthetic:true,code,preview:v,expiresAt:now+this.ttlMs};
 }
 async confirm({code,now}){
  if(typeof code!=='string'||!/^[a-f0-9]{32}$/.test(code)||!validTime(now))return generic;
  await this.marker();
  const hash=await digest(code);
  const row=await this.db.prepare('SELECT payload,issued_at,expires_at,consumed FROM dev_capital_confirmation WHERE account_id=? AND scope=? AND code_hash=?').bind(this.accountId,this.scope,hash).first();
  if(!row||row.consumed!==0||now<row.issued_at||now>=row.expires_at)return generic;
  const guard=this.guard(now);
  const result=await this.db.prepare('UPDATE dev_capital_confirmation SET consumed=1 WHERE account_id=? AND scope=? AND code_hash=? AND consumed=0 AND issued_at<=? AND expires_at>? AND '+guard.sql).bind(this.accountId,this.scope,hash,now,now,...guard.args).run();
  if(result.meta.changes!==1)return generic;
  // Consume before write: any uncertain result requires a fresh preview, not automatic retry.
  try{
   const result=await new BudgetStore(this.db).apply({...JSON.parse(row.payload),kind:'confirmCapital',opId:'capital-confirm:'+hash,actor:'synthetic-'+this.scope,recordedAt:now,confirmed:true},{serverTimestamp:true});
   return {synthetic:true,text:'Выделенный капитал подтверждён: '+result.state.settings.capital+' USDT. Баланс и существующие резервы не изменены.',budgetRevision:result.state.revision};
  }catch(e){if(e instanceof LedgerWriteConflict)return {synthetic:true,text:'Журнал изменился. Запросите новый расчёт.'};throw e;}
 }
}
export function createTelegramDeposit(db,config){
 const scope='tg-'+config.ownerUserId;
 const store=new CapitalConfirmation(db,{synthetic:config.synthetic,accountId:config.accountId,scope,ttlMs:config.depositTtlMs});
 return async ({argument,now})=>{
  if(argument.startsWith('confirm '))return store.confirm({code:argument.slice(8),now});
  if(!amount(argument))return {synthetic:true,text:'Используйте /deposit 1000 или /deposit confirm КОД. Сумма — выделенный капитал USDT.'};
  const {code,preview:v,expiresAt}=await store.preview({capital:argument,now});
  return {synthetic:true,text:['Предварительный расчёт, ничего не изменено.',
   'Капитал: '+v.previousCapital+' → '+v.proposedCapital+' USDT',
   'Удержано: '+v.after.held+' USDT; дефицит: '+v.after.deficit+' USDT',
   'Учётный свободный пул неизменен: '+v.unchangedFreeCash+' USDT',
   'Консервативный остаток: '+v.afterCash.conservativeNewCash+' USDT',
   'Резерв нового цикла: '+(v.nextPlan?.total??'нет')+' USDT',
   'Новые циклы: '+(v.reasons.length?'ограничены ('+v.reasons.join(', ')+')':'расчёт без выявленных ограничений'),
   'Существующие планы неизменны. Это не пополнение баланса и не разрешение на сделку.',
   'Для подтверждения до '+new Date(expiresAt).toISOString()+': /deposit confirm '+code].join('\n')};
 };
}

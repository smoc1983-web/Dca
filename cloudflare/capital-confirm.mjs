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
export class CapitalConfirmation{
 constructor(db,{synthetic,accountId,scope,ttlMs}={}){
  if(synthetic!==true||!id(accountId)||!id(scope)||!Number.isSafeInteger(ttlMs)||ttlMs<10000||ttlMs>300000)throw Error('Explicit synthetic confirmation policy required');
  this.db=db;this.accountId=accountId;this.scope=scope;this.ttlMs=ttlMs;
 }
 async marker(){
  const m=await this.db.prepare('SELECT account_id FROM dev_ledger_account WHERE singleton=1').first();
  if(m?.account_id!==this.accountId)throw Error('Account scope unavailable');
 }
 async preview({capital,now}){
  if(!amount(capital)||!validTime(now)||!validTime(now+this.ttlMs))throw Error('Invalid capital preview');
  await this.marker();
  const v=await new CashStore(this.db).previewCapital({capital:decimalString(units(capital)),now});
  const code=hex(crypto.getRandomValues(new Uint8Array(16))),hash=await digest(code);
  const payload={capital:v.proposedCapital,previousCapital:v.previousCapital,expectedRevision:v.budgetRevision,expectedLedgerRevision:v.ledgerRevision,expectedCashRevision:v.cashRevision};
  const result=await this.db.prepare('INSERT INTO dev_capital_confirmation(account_id,scope,code_hash,issued_at,expires_at,consumed,payload) VALUES(?,?,?,?,?,0,?) ON CONFLICT(account_id,scope) DO UPDATE SET code_hash=excluded.code_hash,issued_at=excluded.issued_at,expires_at=excluded.expires_at,consumed=0,payload=excluded.payload WHERE excluded.issued_at>=dev_capital_confirmation.issued_at')
   .bind(this.accountId,this.scope,hash,now,now+this.ttlMs,JSON.stringify(payload)).run();
  if(result.meta.changes!==1)throw Error('Confirmation unavailable');
  return {synthetic:true,code,preview:v,expiresAt:now+this.ttlMs};
 }
 async confirm({code,now}){
  if(typeof code!=='string'||!/^[a-f0-9]{32}$/.test(code)||!validTime(now))return generic;
  await this.marker();
  const hash=await digest(code);
  const row=await this.db.prepare('SELECT payload,issued_at,expires_at,consumed FROM dev_capital_confirmation WHERE account_id=? AND scope=? AND code_hash=?').bind(this.accountId,this.scope,hash).first();
  if(!row||row.consumed!==0||now<row.issued_at||now>=row.expires_at)return generic;
  const result=await this.db.prepare('UPDATE dev_capital_confirmation SET consumed=1 WHERE account_id=? AND scope=? AND code_hash=? AND consumed=0 AND issued_at<=? AND expires_at>?').bind(this.accountId,this.scope,hash,now,now).run();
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

// Synthetic account-bound read adapter; no exchange balance fetch, orders or settings writes.
import {CashStore,projectCashAudit} from './cash-store.mjs';
import {historyOutsideCashInterval} from './cash-reconcile.mjs';
import {units,decimalString} from './ledger-decimal.mjs';
const date=t=>new Date(t).toISOString();
const amount=x=>decimalString(units(x))+' USDT';
const data=text=>({synthetic:true,text});
const validTime=n=>Number.isSafeInteger(n)&&n>=0&&n<=8640000000000000;
export function createTelegramLedgerReader(db,{synthetic,accountId}={}){
 if(synthetic!==true||typeof accountId!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(accountId))
  throw Error('Explicit synthetic account required');
 const store=new CashStore(db);
 return async function read({command,now}={}){
  if(!['balance','settings'].includes(command)||!validTime(now))throw Error('Unsupported ledger read');
  // Database binding and expected marker are trusted configuration, not Telegram input.
  const owner=await db.prepare('SELECT account_id FROM dev_ledger_account WHERE singleton=1').first();
  if(owner?.account_id!==accountId)throw Error('Account scope unavailable');
  const {cash,ledger,budget,summary}=await store.reconciliationSnapshot();
  const state=budget.state;
  if(!state)return data('Бюджет не настроен. Данные недоступны.');
  const settings=state.settings;
  const lines=command==='settings'?[
   'Настройки спотового бюджета — только чтение',
   'Выделенный капитал: '+amount(settings.capital),
   'Лимит циклов: '+settings.maxCycles,
   'Политика: равные слоты',
   'Расчётная комиссия: '+decimalString(units(settings.feeRate)*100n)+'%',
   'Плечо спотового бюджета: ×1',
   'Маржинальный режим не подключён.',
   'Существующие планы не пересчитываются автоматически.',
   'Версия настроек: '+state.settingsVersion
  ]:[
   'Баланс USDT — данные журнала, не запрос к бирже',
   'Выделенный капитал: '+amount(settings.capital),
   'Удержано под циклы: '+amount(summary.held),
   'Свободно по внутреннему бюджету: '+amount(summary.available),
   'Дефицит бюджета: '+amount(summary.deficit),
   'Активные резервы: '+summary.active+' / '+settings.maxCycles
  ];
  if(command==='balance'){
   const at=cash.observation?.time;
   let report=null;
   if(cash.opening&&Number.isSafeInteger(state.cashGuardMaxAgeMs)&&state.cashGuardMaxAgeMs>0&&
      !historyOutsideCashInterval(cash,ledger.executions.map(x=>x.execution),now))
    report=projectCashAudit({cash,ledger,budget:summary,now,maxAgeMs:state.cashGuardMaxAgeMs});
   if(cash.observation&&validTime(at)&&at<=now){
    lines.push('Последний записанный свободный остаток: '+amount(cash.observation.free),
     'Последний записанный заблокированный остаток: '+amount(cash.observation.locked),
     'Время наблюдения: '+date(at));
   }else lines.push('Подтверждённое наблюдение остатка отсутствует.');
   if(report)lines.push('Резерв оставшихся DCA и комиссий: '+amount(report.remainingReserve));
   lines.push(report?.reconciled===true?'Сверка журнала: пройдена.':'Сверка журнала: не пройдена. Остаток не подтверждён как актуальный.',
    'Консервативный остаток для новых циклов: '+amount(report?.reconciled===true?report.conservativeNewCash:'0'));
  }
  lines.push('Ревизии бюджет / сделки / деньги: '+state.revision+' / '+ledger.revision+' / '+cash.revision,
   'Реальные сделки и настройки не изменяются.');
  return data(lines.join('\n'));
 };
}

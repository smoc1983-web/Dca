// Synthetic account-bound read adapter; no exchange balance fetch, orders or settings writes.
import {CashStore,projectCashAudit} from './cash-store.mjs';
import {historyOutsideCashInterval} from './cash-reconcile.mjs';
import {units,decimalString,add} from './ledger-decimal.mjs';
const date=t=>new Date(t).toISOString();
const amount=x=>decimalString(units(x))+' USDT';
const data=text=>({synthetic:true,text});
const validTime=n=>Number.isSafeInteger(n)&&n>=0&&n<=8640000000000000;
export function createTelegramLedgerReader(db,{synthetic,accountId}={}){
 if(synthetic!==true||typeof accountId!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(accountId))
  throw Error('Explicit synthetic account required');
 const store=new CashStore(db);
 return async function read({command,now}={}){
  if(!['balance','settings','positions','stats'].includes(command)||!validTime(now))throw Error('Unsupported ledger read');
  // Database binding and expected marker are trusted configuration, not Telegram input.
  const owner=await db.prepare('SELECT account_id FROM dev_ledger_account WHERE singleton=1').first();
  if(owner?.account_id!==accountId)throw Error('Account scope unavailable');
  const {cash,ledger,budget,summary}=await store.reconciliationSnapshot();
  if(command==='positions'||command==='stats'){
   // No fresh exchange quotes; do not infer unrealized PnL or open orders.
   if(ledger.executions.some(x=>!validTime(x.execution.time)||x.execution.time>now))
    throw Error('Execution time unavailable');
   return data(command==='positions'?positionsText(ledger,summary,now):statsText(ledger,now));
  }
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

const safeSymbol=s=>typeof s==='string'&&/^[A-Z0-9]{1,24}USDT$/.test(s)?s:'Неизвестная пара';
const decimal=x=>x===null?'—':decimalString(units(x));
const sum=(cycles,key)=>decimalString(cycles.reduce((n,c)=>add(n,units(c.exact[key])),0n));
function positionsText(ledger,summary,now){
 const lines=['Позиции — спотовый журнал, не текущие позиции биржи',
  'Снимок: '+date(now),'Ревизия сделок: '+ledger.revision];
 const manual=ledger.cycles.filter(c=>c.source==='manual'&&c.closedAt===null);
 const model=ledger.cycles.filter(c=>c.source==='model'&&c.closedAt===null);
 const reserveOnly=(summary?.cycles??[]).filter(c=>c.status==='awaiting_fill').length;
 lines.push('Открытые ручные циклы: '+manual.length,'Резервы без исполнения: '+reserveOnly,
  'Открытые модельные циклы в журнале: '+model.length);
 if(!manual.length&&!model.length)lines.push('В журнале нет открытых позиций.');
 let shown=0;
 for(const c of [...manual,...model]){
  const linked=c.source==='manual'?summary?.cycles.find(p=>p.cycleId===c.cycleId&&p.symbol===c.symbol):null;
  const row=[(c.source==='manual'?'Ручная: ':'Модельная: ')+safeSymbol(c.symbol),
   'Количество: '+decimal(c.exact.quantity)+' | Средняя: '+decimal(c.exact.averageEntry),
   'Себестоимость остатка: '+amount(c.exact.cost)+' | Реализовано: '+amount(c.exact.realized),
   'Последнее исполнение: '+date(c.lastTime)];
  if(c.source==='manual'){
   if(!linked)row.push('План DCA не связан или недоступен.');
   else{
    row.push('DCA: подтверждено '+linked.steps.filter(s=>s.number>0&&s.status==='complete').length+' из 5',
     'Оставшийся резерв: '+amount(linked.remainingReserve));
    if(linked.nextDca&&!summary.flags.length&&!linked.flags.length&&units(summary.deficit)===0n)
     row.push('Расчётный DCA'+linked.nextDca.number+': '+amount(linked.nextDca.price));
    else row.push('Следующий уровень DCA не подтверждён.');
    if(linked.tp)row.push('Расчётный TP (не ордер): '+amount(linked.tp.price));
    if(summary.flags.length||linked.flags.length)row.push('Требуется сверка плана.');
   }
  }
  // Reserve space for counts, limitations and truncation notice; never cut a position mid-row.
  if([...lines,'',...row].join('\n').length>3400)break;
  lines.push('',...row);shown++;
 }
 if(shown<manual.length+model.length)lines.push('Показано '+shown+' из '+(manual.length+model.length)+' открытых циклов.');
 lines.push('Текущая цена и нереализованный PnL недоступны. Расчётные уровни не являются сигналом или размещёнными ордерами.');
 return lines.join('\n');
}
function statsText(ledger,now){
 const lines=['Статистика спотового журнала за всю записанную историю','Снимок: '+date(now),'Ревизия сделок: '+ledger.revision];
 for(const source of ['manual','model']){
  const cycles=ledger.cycles.filter(c=>c.source===source),closed=cycles.filter(c=>c.closedAt!==null);
  const wins=closed.filter(c=>units(c.exact.realized)>0n).length;
  lines.push('',source==='manual'?'Ручные подтверждённые исполнения:':'Модельные исполнения (не реальные сделки):',
   'Циклов закрыто: '+closed.length+' | Открыто: '+(cycles.length-closed.length),
   'Прибыльных закрытых: '+wins+' / '+closed.length,
   'Исполнений: '+cycles.reduce((n,c)=>n+c.executions,0),
   'Реализованный PnL (включая частичные продажи): '+amount(sum(cycles,'realized')),
   'Комиссии в эквиваленте USDT: '+amount(sum(cycles,'feesQuote')));
  if(!cycles.length)lines.push('Нет исполнений в этом разделе.');
 }
 lines.push('PnL уже учитывает комиссии по методике журнала. Не вычитать их повторно. Нереализованный PnL без котировки не рассчитан.');
 return lines.join('\n');
}

// Synthetic read-only router. Separate trusted bindings, no sender or network.
import {createTelegramLedgerReader} from './telegram-ledger-read.mjs';
import {readHealth} from './health-read.mjs';
import {SourceMetrics} from './source-metrics.mjs';
import {ACTIVE_KEYS} from './active-watchlist.mjs';
import {ARCHIVE_ROWS,ARCHIVE_START,ARCHIVE_END,ARCHIVE_VERIFIED} from './telegram-rating-archive.mjs';
const DAY=86400000;
const time=n=>Number.isSafeInteger(n)&&n>=0&&n<=8640000000000000;
const count=n=>Number.isSafeInteger(n)&&n>=0?n:'—';
const date=n=>time(n)?new Date(n).toISOString():'нет данных';
const data=lines=>({synthetic:true,text:lines.join('\n')});
const labels=Object.freeze({'control-missing':'нет режима','tick-stale':'просрочен запуск','tick-had-failures':'ошибки последнего запуска','active-models-missing':'нет активных моделей','candles-overdue':'задержка свечей','model-state-unreadable':'ошибка чтения моделей','pending-backlog':'очередь ожидает','old-signal-still-sending':'зависшая отправка','delivery-needs-review':'неопределённая доставка','held-alerts-need-review':'удержанные уведомления','daily-summary-unconfirmed':'сводка не подтверждена','storage-unavailable':'хранилище недоступно'});
function rating(now){
 if(now<ARCHIVE_VERIFIED)throw Error('Historical report not yet verified');
 if(ARCHIVE_ROWS.length!==11||new Set(ARCHIVE_ROWS.map(r=>r.symbol+':'+r.tf)).size!==11||
   ACTIVE_KEYS.some(k=>!ARCHIVE_ROWS.some(r=>r.symbol+':'+r.tf===k)))throw Error('Historical registry mismatch');
 return data(['Исторический рейтинг 11 пар — не торговый сигнал',
  'Период UTC: '+date(ARCHIVE_START).slice(0,10)+' — '+date(ARCHIVE_END).slice(0,10)+' (конец исключён)',
  now-ARCHIVE_END>7*DAY?'Данные устарели; новый срез не проверен.':'Исторический срез в пределах проектного срока.',
  ...ARCHIVE_ROWS.map(r=>(r.rank??'—')+'. '+r.symbol+' '+r.tf+' | '+(r.score===null?'мало циклов':r.score.toFixed(2)+' балла')+' | PnL '+r.netReturn.toFixed(2)+'% | DD '+r.drawdown.toFixed(2)+'%'),
  'Спот, 800 USDT на независимую пару. Веса предварительные. Состав не меняется.']);
}
export function createTelegramCommandReader({synthetic,accountId,ledgerDb,monitorDb,healthPolicy}={}){
 if(synthetic!==true||typeof accountId!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(accountId)||
  !ledgerDb||!monitorDb||!healthPolicy||!['maxTickAgeMs','candleGraceMs','pendingAgeMs','dailyGraceMs'].every(k=>Number.isSafeInteger(healthPolicy[k])&&healthPolicy[k]>=0&&healthPolicy[k]<=7*DAY)||
  typeof healthPolicy.dailyEnabled!=='boolean'||!Number.isSafeInteger(healthPolicy.sourceWindowMs)||healthPolicy.sourceWindowMs<1||healthPolicy.sourceWindowMs>7*DAY)throw Error('Explicit synthetic reader configuration required');
 const ledgerRead=createTelegramLedgerReader(ledgerDb,{synthetic,accountId});
 const policy=Object.freeze({...healthPolicy});
 async function verify(db){
  const marker=await db.prepare('SELECT account_id FROM dev_ledger_account WHERE singleton=1').first();
  if(marker?.account_id!==accountId)throw Error('Account scope unavailable');
 }
 return async ({command,now}={})=>{
  if(!time(now))throw Error('Invalid read time');
  if(['balance','positions','stats','settings'].includes(command))return ledgerRead({command,now});
  await verify(ledgerDb);
  if(command==='rating')return rating(now);
  if(!['health','status'].includes(command))throw Error('Unsupported read command');
  await verify(monitorDb);
  const h=await readHealth(monitorDb,{...policy,now,activeOnly:true});
  if(h.status==='unavailable')return data(['Тестовая диагностика недоступна.','Состояние рабочего бота не проверено.']);
  const mode=['live','paused','dry','test'].includes(h.mode)?h.mode:'неизвестен';
  const lines=[command==='status'?'Статус тестового стенда':'Диагностика тестового стенда',
   'Состояние: '+(h.status==='healthy'?'без выявленных проблем':'требует внимания'),
   'Режим стенда: '+mode,'Последний успешный запуск UTC: '+date(h.tick.lastSuccessMinute===null?null:h.tick.lastSuccessMinute*60000),
   'Последний рыночный timestamp UTC: '+date(h.tick.lastMarketTimestamp),
   'Ошибки последнего запуска: '+count(h.tick.latest?.failures),
   'Активных ключей по конфигурации: '+ACTIVE_KEYS.length,
   'Отсутствуют: '+count(h.models.missing?.length)+' | Задержаны: '+count(h.models.delayed.length)+' | Не читаются: '+count(h.models.unreadable.length),
   'Очередь: pending '+count(h.queue.pending.count)+' / sending '+count(h.queue.sending.count)+' / uncertain '+count(h.queue.uncertain.count),
   'Удержано уведомлений: '+count(h.heldCount)];
  if(h.checks.length)lines.push('Проверки: '+h.checks.map(k=>labels[k]??'неизвестная проверка').join('; '));
  if(command==='health'){
   const source=await new SourceMetrics(monitorDb).read({now,windowMs:policy.sourceWindowMs});
   lines.push('Измерения источников: '+(source.status==='available'?'есть':source.status==='no-samples'?'нет наблюдений':'недоступны'));
   if(source.status==='available'){
    const sums=new Map();
    for(const x of source.samples){
     if(!['binance-vision','binance-primary','binance-gcp','telegram'].includes(x.source)||!Number.isSafeInteger(x.count)||x.count<0)continue;
     const a=sums.get(x.source)??{ok:0,error:0};a[x.outcome==='ok'?'ok':'error']+=x.count;sums.set(x.source,a);
    }
    for(const [k,v] of sums)lines.push(k+': OK '+v.ok+', ошибок '+v.error);
   }
  }
  lines.push('Это изолированный стенд. Рабочий бот и доставка не проверены.');
  return data(lines);
 };
}

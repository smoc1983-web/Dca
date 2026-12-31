import {flows, model, profile, step, update} from '../cloudflare/zec-citadel.mjs';
import {advance,candle,message,newState} from '../cloudflare/watchlist-engine.mjs';
import {readFile,writeFile,rename} from 'node:fs/promises';

async function json(url) {
  const response = await fetch(url,{signal:AbortSignal.timeout(30000),redirect:'error'});
  if (!response.ok) throw Error('HTTP '+response.status);
  return response.json();
}
const replay = process.argv[2] === '--replay';
const local = replay && process.argv[3];
const read = async path => JSON.parse(await readFile(path,'utf8'));
const file = 'zec-shadow.json';
let book = model();
if (!replay) {
  try { book = await read(file); } catch (e) { if (e.code !== 'ENOENT') throw e; }
}
const now = Date.now();
const end = Math.floor(now/step)*step;
const start = replay ? 1790582400000 : book.state.lastTime === null ? end-201*step : book.state.lastTime+step;
const until = replay ? start+8999*step : end;
if (start >= until) { console.log('Нет новых закрытых свечей'); process.exit(0); }
const rows = [];
for (let time=start; time<until; time+=1000*step) {
  const page = local ? await read(local+'/z'+rows.length/1000) :
    await json('https://data-api.binance.vision/api/v3/klines?symbol=ZECUSDT&interval=15m&limit=1000&startTime='+time);
  if (!Array.isArray(page) || page[0]?.[0] !== time) throw Error('Missing Binance history');
  rows.push(...page.filter(r=>r[0]<until));
}
if (rows.length !== (until-start)/step) throw Error('Incomplete candles');
let bundle;
try {
  bundle = local ? await read(local+'/h90') :
    await json('https://vt3hue.trade/api/bundle?symbol=ZECUSDT&tf=15m&from='+start);
} catch (error) {
  if (replay) throw error;
  console.error('Citadel unavailable',error.message);
}
const flow = flows(bundle);
const baseline = newState(profile);
function stats() { return {peak:800,drawdown:0,events:{}}; }
const filtered = stats(), original = stats();
function record(stats,state,bar,event) {
  const equity = state.cash+state.qty*bar.close;
  stats.peak = Math.max(stats.peak,equity);
  stats.drawdown = Math.max(stats.drawdown,1-equity/stats.peak);
  stats.equity = equity;
  stats.qty = state.qty;
  if (event) stats.events[event.kind] = (stats.events[event.kind]??0)+1;
}
let missing = 0;
for (const row of rows) {
  const bar = candle(row);
  const {event,delta} = update(book,row,flow,now);
  if (delta === null) missing++;
  if (replay) {
    const base = advance(baseline,bar,{...profile,exitOnly:baseline.changes<199},'15m');
    record(original,baseline,bar,base.event);
    record(filtered,book.state,bar,event);
  } else {
    if (delta === null) console.warn('Нет сверенного объёма Citadel, покупки закрыты',bar.time);
    if (event) console.log(new Date(bar.closeTime).toISOString(),message('15m',event,profile));
  }
}
if (replay) console.log({start,until,missing,original,filtered});
else {
  await writeFile(file+'.tmp',JSON.stringify(book));
  await rename(file+'.tmp',file);
  console.log('Симуляция ZECUSDT',book.state.lastTime,book.state.qty);
}

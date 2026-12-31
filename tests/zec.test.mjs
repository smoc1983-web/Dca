import test from 'node:test';
import assert from 'node:assert/strict';
import {model,flows,step,update} from '../cloudflare/zec-citadel.mjs';

const data = (spot,symbol='ZECUSDT') => flows({symbol,tf:'15m',spot});
const bar = (p,buy=6) => [0,p,p,p,p,10,step-1,0,1,buy];
function ready(open=true) {
  const book=model();
  Object.assign(book.state,{changes:200,previousClose:100,gain:0.1,loss:0.2,rsi:33,
    ema:100,emas:Array(5).fill(100)});
  if (open) Object.assign(book.state,{qty:1,average:100,cash:700,cycleEquity:800,lastEntry:100,invested:100});
  return book;
}
test('ZEC only, exact closed candle, no duplicate',()=>{
  const b=ready(false), f=data([[0,10,6]]);
  assert.equal(update(b,bar(98),f,step-1),null);
  assert.equal(update(b,bar(98),f,step).event.id,'ZECUSDT:15m:0:START');
  assert.equal(update(b,bar(98),f,step),null);
  assert.throws(()=>update({...b,symbol:'TRXUSDT'},bar(90),f,step));
});
test('unverified volume blocks entries and adds',()=>{
  for (const f of [flows(null),data([[0,10,6]],'BTCUSDT'),data([[step,10,6]]),
    data([[0,10,6],[0,10,6]]),data([[0,10,7]]),data([[0,10,12]])]) {
    for (const open of [true,false]) assert.equal(update(ready(open),bar(90),f,step).event,null);
  }
});
test('delta must be positive for DCA',()=>{
  for (const buy of [4,5,6]) assert.equal(update(ready(),bar(94,buy),data([[0,10,buy]]),step).event?.kind,buy===6?'DCA1':undefined);
});
test('no Citadel required to exit',()=>{
  assert.equal(update(ready(),bar(104),flows(null),step).event.kind,'TP');
  const b=ready();
  Object.assign(b.state,{cash:300,qty:5});
  assert.equal(update(b,bar(30),flows(null),step).event.kind,'STOP');
});

import {DEFAULTS, advance, candle, newState} from './watchlist-engine.mjs';

export const step = 900000;
export const profile = Object.freeze({...DEFAULTS, symbol:'ZECUSDT', tick:0.1,
  minQty:0.001, minNotional:5, slippageBps:5});

export function flows(bundle) {
  const result = new Map();
  if (bundle?.symbol !== profile.symbol || bundle.tf !== '15m' || !Array.isArray(bundle.spot)) return result;
  for (const row of bundle.spot) {
    if (!Array.isArray(row)) continue;
    const [time, volume, buy] = row;
    if (!Number.isSafeInteger(time) || time % step) continue;
    const valid = !result.has(time) && Number.isFinite(volume) && volume > 0 &&
      Number.isFinite(buy) && buy >= 0 && buy <= volume;
    result.set(time, valid ? {volume,buy,delta:2*buy-volume} : null);
  }
  return result;
}

export function model() {
  return {symbol:profile.symbol, tf:'15m', state:newState(profile)};
}

export function update(book, row, flow, now) {
  if (book.symbol !== profile.symbol || book.tf !== '15m') throw Error('Wrong model');
  const bar = candle(row);
  if (!Number.isSafeInteger(now) || !Number.isSafeInteger(bar.time) || bar.time % step ||
      bar.closeTime !== bar.time+step-1 || bar.low > Math.min(bar.open,bar.close) ||
      bar.high < Math.max(bar.open,bar.close)) throw Error('Invalid 15m bar');
  if (bar.closeTime >= now || bar.time <= (book.state.lastTime ?? -1)) return null;
  const point = flow.get(bar.time);
  // Reject partial or stale volume snapshots even if their timestamps match.
  const confirmed = point && Math.abs(point.volume-Number(row[5])) < 1e-6 &&
    Math.abs(point.buy-Number(row[9])) < 1e-6;
  const delta = confirmed ? point.delta : null;
  const allow = delta > 0 && book.state.changes >= profile.emaLength-1;
  // availableAllocation applies to both START and DCA. Exits remain unconditional.
  const result = advance(book.state,bar,{...profile,availableAllocation:allow ? Infinity : 0},book.tf);
  return {...result,delta};
}

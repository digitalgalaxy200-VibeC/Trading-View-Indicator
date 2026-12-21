import { Candle } from '../types';
import { Setup, Trend, toHourly } from './strategyEngine';

/**
 * What the app itself can see for each item on the trader's own checklist.
 * Hints only: they never tick a box, block an alert or change a trade.
 */
export type CheckId = 'fib' | 'fvg' | 'ob' | 'dir15';
export interface Hint { id: CheckId; ok: boolean | null; text: string } // null = could not be worked out

export const CHECKS: { id: CheckId; label: string }[] = [
  { id: 'fib', label: 'Entry is past 50% of the 1h Fibonacci' },
  { id: 'fvg', label: 'There is momentum (fair value gap)' },
  { id: 'ob', label: 'There is an order block' },
  { id: 'dir15', label: '15m direction confirmed' },
];

const p4 = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 });

/** Time of the latest confirmed swing high / low (`size` candles each side). */
function lastSwings(c: Candle[], size: number): { high: number | null; low: number | null } {
  let high: number | null = null, low: number | null = null;
  for (let i = c.length - 1 - size; i >= size && (high === null || low === null); i--) {
    let isHigh = true, isLow = true;
    for (let j = i - size; j <= i + size; j++) {
      if (j === i) continue;
      if (c[j].high >= c[i].high) isHigh = false;
      if (c[j].low <= c[i].low) isLow = false;
    }
    if (isHigh && high === null) high = c[i].time;
    if (isLow && low === null) low = c[i].time;
  }
  return { high, low };
}

/** How far the entry has pulled back into the latest 1h swing range (0% = at the far end of the move). */
export function fibHint(candles: Candle[], bull: boolean, entry: number, swing: number): Hint {
  const s = lastSwings(toHourly(candles), swing);
  if (s.high === null || s.low === null) return { id: 'fib', ok: null, text: 'Not enough 1h history to measure this' };
  const range = candles.filter(c => c.time >= Math.min(s.high!, s.low!));
  const hi = Math.max(...range.map(c => c.high)), lo = Math.min(...range.map(c => c.low));
  if (!(hi > lo)) return { id: 'fib', ok: null, text: 'Not enough 1h history to measure this' };
  const pct = (bull ? hi - entry : entry - lo) / (hi - lo) * 100;
  return { id: 'fib', ok: pct > 50, text: `Entry is at ${pct.toFixed(0)}% of the latest 1h range (${p4(lo)} to ${p4(hi)})` };
}

/** Largest 3-candle gap left by the move, in the trade direction, that price has not fully closed. */
export function fvgHint(candles: Candle[], bull: boolean, startTime: number): Hint {
  const from = candles.findIndex(c => c.time >= startTime);
  if (from < 0) return { id: 'fvg', ok: null, text: 'Not enough 15m history to check this' };
  let best: { lo: number; hi: number } | null = null, filled = 0;
  for (let i = Math.max(2, from + 1); i < candles.length; i++) {
    const a = candles[i - 2], c = candles[i];
    const lo = bull ? a.high : c.high, hi = bull ? c.low : a.low;
    if (!(hi > lo)) continue;
    const later = candles.slice(i + 1);
    if (later.some(k => bull ? k.low <= lo : k.high >= hi)) { filled++; continue; }
    if (!best || hi - lo > best.hi - best.lo) best = { lo, hi };
  }
  if (best) return { id: 'fvg', ok: true, text: `Open 15m gap from ${p4(best.lo)} to ${p4(best.hi)}` };
  return { id: 'fvg', ok: false, text: filled ? '15m gap found, but price has already closed it' : 'No 15m gap in this move' };
}

/** Last opposite-colour 15m candle at the start of the move. */
export function orderBlockHint(candles: Candle[], bull: boolean, startTime: number, entry: number): Hint {
  const start = candles.findIndex(c => c.time >= startTime);
  if (start < 0) return { id: 'ob', ok: null, text: 'Not enough 15m history to check this' };
  for (let i = start; i >= Math.max(0, start - 5); i--) {
    const c = candles[i];
    if (bull ? c.close >= c.open : c.close <= c.open) continue;
    const inside = entry >= c.low && entry <= c.high;
    return { id: 'ob', ok: inside, text: `Likely 15m order block from ${p4(c.low)} to ${p4(c.high)}. The entry is ${inside ? 'inside it' : entry > c.high ? 'above it' : 'below it'}` };
  }
  return { id: 'ob', ok: false, text: 'No clear 15m order block at the start of the move' };
}

export function dir15Hint(trend: Trend, bull: boolean): Hint {
  const word = trend === 'bullish' ? 'up (higher highs and higher lows)' : trend === 'bearish' ? 'down (lower highs and lower lows)' : 'not clear';
  return { id: 'dir15', ok: trend === (bull ? 'bullish' : 'bearish'), text: `The 15m direction is ${word}` };
}

export function checklistHints(candles: Candle[], trend15: Trend, setup: Pick<Setup, 'direction' | 'entry' | 'startTime'>, swing1h: number): Hint[] {
  const bull = setup.direction === 'bullish';
  return [
    fibHint(candles, bull, setup.entry, swing1h),
    fvgHint(candles, bull, setup.startTime),
    orderBlockHint(candles, bull, setup.startTime, setup.entry),
    dir15Hint(trend15, bull),
  ];
}

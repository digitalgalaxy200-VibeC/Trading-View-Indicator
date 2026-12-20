/**
 * ══════════════════════════════════════════════════════════════════════════
 *  15m Continuation Strategy (alerts only, never places trades)
 * ──────────────────────────────────────────────────────────────────────────
 *  Pure logic, no I/O: the live system and the backtest both run this file.
 *
 *  BUY (sells are the mirror):
 *   1. Trend   The last swing high is higher than the one before (HH), and the
 *              low that started the current move is higher than the last swing
 *              low before that high (HL).
 *   2. Break   A 15m candle CLOSES above the last swing high.
 *   3. Measure From the starting low (lowest low between the broken swing high
 *              and the break candle) to the NEW high made after the break. The
 *              high keeps updating, with live prices, until the entry is reached.
 *   4. Entry   70% pullback of that move.
 *   5. Stop    Just below the starting low (buffer = % of the move).
 *   6. Targets 1:1 and 2:1 from entry (2.5:1 is also tracked on paper).
 *   7. Cancel  A 15m candle closes below the starting low before entry,
 *              or a newer valid break replaces the setup.
 *
 *  1h trend: the same HH+HL / LL+LH rule on 1h candles built from the closed
 *  candles. Every setup is tagged with it. With htfFilter on, a 15m setup
 *  that does not agree with the 1h trend is HELD: no alert and no entry
 *  until the 1h trend agrees. If price reaches the entry first, it is
 *  cancelled.
 *
 *  One trade per pair: while a paper trade on a symbol is still open (any
 *  target not yet settled), no new setup starts on that symbol.
 *
 *  Swings: a candle whose high (low) beats `swingSize` candles on each side.
 *  It is only known `swingSize` candles later.
 *
 *  Live:     onPrice() on every tick, onCandleClose() when a candle closes.
 *  History:  processHistoricalCandle() does both from candle data.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { Candle, Direction, SwingPoint } from '../types';
import { detectNewPivot } from './pivotDetector';

export interface StrategyParams {
  swingSize: number;      // candles each side (PIVOT_LENGTH)
  entryRetrace: number;   // 0.70 = 70% pullback
  stopBuffer: number;     // 0.02 = stop sits 2% of the move beyond the starting low
  /**
   * Spread as a fraction of price (0.00025 = 0.025%). Prices from Deriv are
   * treated as mid: a buy fills when the ASK reaches the entry and exits on the
   * BID (sells: the mirror). Entry/stop/target are limit/stop prices, so a win
   * is exactly +1R or +2R and a loss -1R; the spread decides which trades fill
   * and which levels get hit. 0 = no spread.
   */
  spread?: number;
  /** If true, the 1h trend must agree before a setup can alert or enter (see htfMode). Default false (tag only). */
  htfFilter?: boolean;
  /**
   * How the 1h trend is used when htfFilter is on:
   *  'hold'   (default, live) a 15m setup in either direction starts; if the 1h does not agree it is held until it does.
   *  'strict' 1h first: only 15m setups in the 1h direction start (15m still needs HH+HL / LL+LH);
   *           a waiting setup is cancelled if the 1h trend changes.
   *  'early'  1h first: in the 1h direction, the first 15m close beyond the last 15m swing starts a setup
   *           (no 15m HH+HL needed); cancelled if the 1h trend changes.
   */
  htfMode?: 'hold' | 'strict' | 'early';
  /** Swing size for the 1h trend (1h candles each side). Default: same as swingSize. */
  htfSwing?: number;
}

/** Paper targets tracked for every trade: 1:1, 2:1, 2.5:1. Each is settled separately. */
export const TARGET_RR = [1, 2, 2.5] as const;
export type TargetNo = 1 | 2 | 3;
export const TARGET_NOS: TargetNo[] = [1, 2, 3];
export const targetLabel = (k: TargetNo) => `${TARGET_RR[k - 1]}:1`;

/** Half the spread at this price. */
const half = (price: number, p: StrategyParams) => (price * (p.spread ?? 0)) / 2;
/** Price the trader would buy at (ask) / sell at (bid), from a mid price. */
const ask = (mid: number, p: StrategyParams) => mid + half(mid, p);
const bid = (mid: number, p: StrategyParams) => mid - half(mid, p);
/** Price at which a trader in this direction gets filled when entering / exiting. */
const enterPx = (dir: Direction, mid: number, p: StrategyParams) => dir === 'bullish' ? ask(mid, p) : bid(mid, p);
const exitPx = (dir: Direction, mid: number, p: StrategyParams) => dir === 'bullish' ? bid(mid, p) : ask(mid, p);

export type Trend = 'bullish' | 'bearish' | 'ranging';

export interface Setup {
  id: string;
  symbol: string;
  direction: Direction;
  brokenSwing: SwingPoint;   // the swing high (low) that was broken
  breakTime: number;         // open time of the 15m candle that closed through it
  breakClose: number;
  startPrice: number;        // the low (high) that started the move
  startTime: number;
  extremePrice: number;      // the new high (low) after the break, updated until entry
  extremeTime: number;
  entry: number;
  stop: number;
  target1: number;           // 1:1
  target2: number;           // 2:1
  target3: number;           // 2.5:1
  htfTrend: Trend;           // 1h trend when the break happened (updated when a held setup is released)
  waitingHtf: boolean;       // held: the 15m setup is valid but the 1h trend does not agree yet
}

export type TradeResult = 'open' | 'win' | 'loss';

/** Paper tracking only: what would have happened. Nothing is ever ordered. */
export interface PaperTrade {
  setupId: string;
  symbol: string;
  direction: Direction;
  entry: number;
  stop: number;
  target1: number;
  target2: number;
  target3: number;
  entryTime: number;
  entryCandleTime: number;   // open time of the 15m candle in which entry was reached
  result1: TradeResult;      // 1:1 outcome
  result2: TradeResult;      // 2:1 outcome
  result3: TradeResult;      // 2.5:1 outcome
  closedTime1: number | null;
  closedTime2: number | null;
  closedTime3: number | null;
  htfTrend: Trend;           // 1h trend when the break happened
}

const tgt = (t: PaperTrade, k: TargetNo) => t[`target${k}` as 'target1'];
const res = (t: PaperTrade, k: TargetNo) => t[`result${k}` as 'result1'];
const isOpen = (t: PaperTrade) => TARGET_NOS.some(k => res(t, k) === 'open');

export interface StrategyState {
  symbol: string;
  candles: Candle[];          // closed 15m candles, oldest first
  swingHighs: SwingPoint[];   // confirmed, oldest first
  swingLows: SwingPoint[];
  brokenSwingTimes: number[]; // swings already broken (each breaks only once)
  trend: Trend;
  htfTrend: Trend;            // 1h trend, built from the closed candles
  setup: Setup | null;        // waiting for entry
  openTrades: PaperTrade[];
  currentCandleTime: number | null; // open time of the candle being formed (live)
}

export type StrategyAction =
  | { kind: 'SWING'; swing: SwingPoint }
  | { kind: 'BREAK'; direction: Direction; swing: SwingPoint; time: number; close: number; valid: boolean; reason: string }
  | { kind: 'SETUP_READY'; setup: Setup }
  | { kind: 'SETUP_HELD'; setup: Setup }   // valid on 15m, waiting for the 1h trend to agree
  | { kind: 'SETUP_CANCELLED'; setup: Setup; reason: string; time: number }
  | { kind: 'ENTRY_REACHED'; setup: Setup; trade: PaperTrade; price: number; time: number }
  | { kind: 'TRADE_RESULT'; trade: PaperTrade; target: TargetNo; result: 'win' | 'loss'; price: number; time: number };

const MAX_CANDLES = 600;
const MAX_SWINGS = 20;

export function createStrategyState(symbol: string): StrategyState {
  return {
    symbol,
    candles: [],
    swingHighs: [],
    swingLows: [],
    brokenSwingTimes: [],
    trend: 'ranging',
    htfTrend: 'ranging',
    setup: null,
    openTrades: [],
    currentCandleTime: null,
  };
}

// ── Levels ────────────────────────────────────────────────────────────────

export function computeLevels(
  direction: Direction, startPrice: number, extremePrice: number, p: StrategyParams
): { entry: number; stop: number; target1: number; target2: number; target3: number } {
  const range = Math.abs(extremePrice - startPrice);
  const s = direction === 'bullish' ? 1 : -1;
  const entry = extremePrice - s * range * p.entryRetrace;
  const stop = startPrice - s * range * p.stopBuffer;
  const risk = Math.abs(entry - stop);
  const [r1, r2, r3] = TARGET_RR;
  return {
    entry, stop,
    target1: entry + s * r1 * risk, target2: entry + s * r2 * risk,
    target3: entry + s * r3 * risk,
  };
}

function applyLevels(setup: Setup, p: StrategyParams): void {
  Object.assign(setup, computeLevels(setup.direction, setup.startPrice, setup.extremePrice, p));
}

// ── Live: every price tick ────────────────────────────────────────────────

/**
 * Call on every live price. `candleTime` is the open time of the 15m candle
 * this price belongs to.
 */
export function onPrice(
  state: StrategyState, price: number, time: number, candleTime: number, p: StrategyParams
): StrategyAction[] {
  const actions: StrategyAction[] = [];
  state.currentCandleTime = candleTime;

  // 1) Waiting setup: extend the new high (low), then check the entry
  const su = state.setup;
  if (su) {
    const bull = su.direction === 'bullish';
    if (bull ? price > su.extremePrice : price < su.extremePrice) {
      su.extremePrice = price;
      su.extremeTime = time;
      applyLevels(su, p);
    }
    const fillPx = enterPx(su.direction, price, p);
    if ((bull ? fillPx <= su.entry : fillPx >= su.entry) && su.waitingHtf) {
      actions.push({ kind: 'SETUP_CANCELLED', setup: { ...su }, time, reason: 'Price reached the entry before the 1h trend agreed' });
      state.setup = null;
    } else if (bull ? fillPx <= su.entry : fillPx >= su.entry) {
      const trade: PaperTrade = {
        setupId: su.id, symbol: su.symbol, direction: su.direction,
        entry: su.entry, stop: su.stop,
        target1: su.target1, target2: su.target2, target3: su.target3,
        entryTime: time, entryCandleTime: candleTime,
        result1: 'open', result2: 'open', result3: 'open',
        closedTime1: null, closedTime2: null, closedTime3: null,
        htfTrend: su.htfTrend,
      };
      state.openTrades.push(trade);
      state.setup = null;
      actions.push({ kind: 'ENTRY_REACHED', setup: { ...su }, trade, price, time });
      // The entry tick itself can't be at stop or target, so stop here.
      return actions;
    }
  }

  // 2) Open paper trades, in true tick order
  for (const t of state.openTrades) {
    const bull = t.direction === 'bullish';
    const px = exitPx(t.direction, price, p);
    const stopHit = bull ? px <= t.stop : px >= t.stop;
    if (stopHit) {
      for (const k of TARGET_NOS) resolve(t, k, 'loss', t.stop, time, actions);
      continue;
    }
    for (const k of TARGET_NOS) if (bull ? px >= tgt(t, k) : px <= tgt(t, k)) resolve(t, k, 'win', tgt(t, k), time, actions);
  }
  state.openTrades = state.openTrades.filter(isOpen);

  return actions;
}

function resolve(t: PaperTrade, target: TargetNo, result: 'win' | 'loss', price: number, time: number, actions: StrategyAction[]) {
  if (res(t, target) !== 'open') return;
  (t as any)[`result${target}`] = result;
  (t as any)[`closedTime${target}`] = time;
  actions.push({ kind: 'TRADE_RESULT', trade: t, target, result, price, time });
}

/**
 * Whole-candle check for paper trades entered in an EARLIER candle.
 * If one candle reaches both the stop and a target, it counts as a loss
 * (we can't know which came first).
 */
export function resolveTradesOnCandle(state: StrategyState, c: Candle, p: StrategyParams): StrategyAction[] {
  const actions: StrategyAction[] = [];
  for (const t of state.openTrades) {
    if (t.entryCandleTime >= c.time) continue; // entry candle: handled by ticks
    const bull = t.direction === 'bullish';
    const lo = exitPx(t.direction, c.low, p), hi = exitPx(t.direction, c.high, p);
    const stopHit = bull ? lo <= t.stop : hi >= t.stop;
    if (stopHit) {
      for (const k of TARGET_NOS) resolve(t, k, 'loss', t.stop, c.time, actions);
      continue;
    }
    for (const k of TARGET_NOS) if (bull ? hi >= tgt(t, k) : lo <= tgt(t, k)) resolve(t, k, 'win', tgt(t, k), c.time, actions);
  }
  state.openTrades = state.openTrades.filter(isOpen);
  return actions;
}

// ── Every closed 15m candle ───────────────────────────────────────────────

export function onCandleClose(state: StrategyState, c: Candle, p: StrategyParams): StrategyAction[] {
  const actions: StrategyAction[] = [];
  const last = state.candles[state.candles.length - 1];
  if (last && c.time <= last.time) return actions; // duplicate
  state.candles.push(c);
  if (state.candles.length > MAX_CANDLES) state.candles.splice(0, state.candles.length - MAX_CANDLES);

  // Paper trades not settled by ticks (e.g. a missed tick)
  actions.push(...resolveTradesOnCandle(state, c, p));

  // 1h trend, from the closed candles (used to tag, and optionally filter, new setups)
  state.htfTrend = computeHtfTrend(state.candles, p.htfSwing ?? p.swingSize);

  // 1) Waiting setup: keep the extreme in sync with the candle, then the cancel rule
  const su = state.setup;
  if (su) {
    const bull = su.direction === 'bullish';
    const candleExtreme = bull ? c.high : c.low;
    if (bull ? candleExtreme > su.extremePrice : candleExtreme < su.extremePrice) {
      su.extremePrice = candleExtreme;
      su.extremeTime = c.time;
      applyLevels(su, p);
    }
    if (bull ? c.close < su.startPrice : c.close > su.startPrice) {
      actions.push({
        kind: 'SETUP_CANCELLED', setup: { ...su }, time: c.time,
        reason: `A candle closed ${bull ? 'below' : 'above'} the starting ${bull ? 'low' : 'high'} before entry`,
      });
      state.setup = null;
    }
  }

  // 1b) Held setup: release it once the 1h trend agrees
  if (state.setup && state.setup.waitingHtf && state.htfTrend === state.setup.direction) {
    state.setup.waitingHtf = false;
    state.setup.htfTrend = state.htfTrend;
    actions.push({ kind: 'SETUP_READY', setup: { ...state.setup } });
  }

  // 1c) 1h-first modes: a waiting setup is cancelled when the 1h trend no longer agrees
  if (state.setup && p.htfFilter && (p.htfMode ?? 'hold') !== 'hold' && state.htfTrend !== state.setup.direction) {
    actions.push({ kind: 'SETUP_CANCELLED', setup: { ...state.setup }, time: c.time, reason: `The 1h trend changed to ${state.htfTrend}` });
    state.setup = null;
  }

  // 2) New confirmed swing?
  const pivot = detectNewPivot(state.candles, p.swingSize);
  if (pivot) {
    const list = pivot.type === 'high' ? state.swingHighs : state.swingLows;
    if (!list.length || list[list.length - 1].time !== pivot.time) {
      list.push(pivot);
      if (list.length > MAX_SWINGS) list.shift();
      actions.push({ kind: 'SWING', swing: pivot });
    }
  }

  // 3) Break on candle close
  const bull = checkBreak(state, c, 'bullish', p);
  if (bull) actions.push(...bull);
  else {
    const bear = checkBreak(state, c, 'bearish', p);
    if (bear) actions.push(...bear);
  }

  state.trend = computeTrend(state);
  return actions;
}

function checkBreak(state: StrategyState, c: Candle, dir: Direction, p: StrategyParams): StrategyAction[] | null {
  const bull = dir === 'bullish';
  const swings = bull ? state.swingHighs : state.swingLows;
  const opposite = bull ? state.swingLows : state.swingHighs;
  const swing = swings[swings.length - 1];
  if (!swing || state.brokenSwingTimes.includes(swing.time)) return null;
  if (bull ? !(c.close > swing.price) : !(c.close < swing.price)) return null;

  state.brokenSwingTimes.push(swing.time);
  if (state.brokenSwingTimes.length > MAX_SWINGS * 2) state.brokenSwingTimes.shift();

  const actions: StrategyAction[] = [];
  const word = bull ? 'high' : 'low';

  // Starting low (high): extreme between the broken swing and the break candle
  const span = state.candles.filter(k => k.time >= swing.time && k.time <= c.time);
  let start = span[0];
  for (const k of span) if (bull ? k.low < start.low : k.high > start.high) start = k;
  const startPrice = bull ? start.low : start.high;

  // Trend check: HH + HL (sells: LL + LH)
  const prevSwing = swings[swings.length - 2];
  const prevOpp = [...opposite].reverse().find(s => s.time < swing.time);
  let reason = '';
  const mode = p.htfFilter ? (p.htfMode ?? 'hold') : 'hold';
  if (state.openTrades.length) reason = `a paper trade on this pair is still open`;
  else if (mode !== 'hold' && state.htfTrend !== dir) reason = `1h trend is ${state.htfTrend}, not ${dir}`;
  else if (mode === 'early') { /* 1h direction is enough: the 15m break itself is the trigger */ }
  else if (!prevSwing) reason = `not enough swing history`;
  else if (bull ? !(swing.price > prevSwing.price) : !(swing.price < prevSwing.price)) {
    reason = `no ${bull ? 'higher high' : 'lower low'}: broken swing ${word} ${swing.price} vs previous ${prevSwing.price}`;
  } else if (!prevOpp) reason = `not enough swing history`;
  else if (bull ? !(startPrice > prevOpp.price) : !(startPrice < prevOpp.price)) {
    reason = `no ${bull ? 'higher low' : 'lower high'}: starting ${bull ? 'low' : 'high'} ${startPrice} vs previous swing ${bull ? 'low' : 'high'} ${prevOpp.price}`;
  }

  const valid = reason === '';
  actions.push({
    kind: 'BREAK', direction: dir, swing, time: c.time, close: c.close, valid,
    reason: valid ? `close ${c.close} beyond swing ${word} ${swing.price} in a ${dir} trend` : reason,
  });
  if (!valid) return actions;

  // A newer valid break replaces any waiting setup
  if (state.setup) {
    actions.push({ kind: 'SETUP_CANCELLED', setup: { ...state.setup }, time: c.time, reason: `Replaced by a newer ${dir} break` });
  }

  const setup: Setup = {
    id: `${state.symbol}-${dir}-${c.time}`,
    symbol: state.symbol,
    direction: dir,
    brokenSwing: swing,
    breakTime: c.time,
    breakClose: c.close,
    startPrice,
    startTime: start.time,
    extremePrice: bull ? c.high : c.low,
    extremeTime: c.time,
    entry: 0, stop: 0, target1: 0, target2: 0, target3: 0,
    htfTrend: state.htfTrend,
    waitingHtf: mode === 'hold' && !!p.htfFilter && state.htfTrend !== dir,
  };
  applyLevels(setup, p);
  state.setup = setup;
  actions.push({ kind: setup.waitingHtf ? 'SETUP_HELD' : 'SETUP_READY', setup: { ...setup } });
  return actions;
}

function computeTrend(state: StrategyState): Trend {
  const h = state.swingHighs, l = state.swingLows;
  if (h.length < 2 || l.length < 2) return 'ranging';
  const hh = h[h.length - 1].price > h[h.length - 2].price;
  const hl = l[l.length - 1].price > l[l.length - 2].price;
  const ll = l[l.length - 1].price < l[l.length - 2].price;
  const lh = h[h.length - 1].price < h[h.length - 2].price;
  if (hh && hl) return 'bullish';
  if (ll && lh) return 'bearish';
  return 'ranging';
}

// ── 1h trend ──────────────────────────────────────────────────────────────

const HOUR = 3_600_000;

/** Group closed candles into complete 1h candles (an unfinished last hour is left out). */
export function toHourly(candles: Candle[]): Candle[] {
  const n = candles.length;
  if (n < 2) return [];
  const step = candles[n - 1].time - candles[n - 2].time; // candle length (5m or 15m)
  const out: Candle[] = [];
  for (const c of candles) {
    const t = Math.floor(c.time / HOUR) * HOUR;
    const h = out[out.length - 1];
    if (h && h.time === t) {
      h.high = Math.max(h.high, c.high); h.low = Math.min(h.low, c.low); h.close = c.close;
    } else out.push({ ...c, time: t });
  }
  const last = out[out.length - 1];
  if (last && candles[n - 1].time + step < last.time + HOUR) out.pop();
  return out;
}

/** Same HH+HL / LL+LH rule as the 15m trend, on 1h candles and the same swing size. */
export function computeHtfTrend(candles: Candle[], swingSize: number): Trend {
  const hourly = toHourly(candles);
  const highs: SwingPoint[] = [], lows: SwingPoint[] = [];
  for (let i = swingSize; i < hourly.length - swingSize; i++) {
    let isHigh = true, isLow = true;
    for (let j = i - swingSize; j <= i + swingSize; j++) {
      if (j === i) continue;
      if (hourly[j].high >= hourly[i].high) isHigh = false;
      if (hourly[j].low <= hourly[i].low) isLow = false;
      if (!isHigh && !isLow) break;
    }
    if (isHigh) highs.push({ index: i, time: hourly[i].time, price: hourly[i].high, type: 'high' });
    if (isLow) lows.push({ index: i, time: hourly[i].time, price: hourly[i].low, type: 'low' });
  }
  return computeTrend({ swingHighs: highs, swingLows: lows } as StrategyState);
}

// ── History / backtest: one closed candle with no tick data ───────────────

/**
 * Price path assumed inside a candle when only OHLC is known:
 * up candle  open → low → high → close; down candle  open → high → low → close.
 */
export function candlePricePath(c: Candle): number[] {
  return c.close >= c.open ? [c.open, c.low, c.high, c.close] : [c.open, c.high, c.low, c.close];
}

/**
 * Run one closed candle through the same live functions:
 * earlier trades are settled on the whole candle first (stop+target in one
 * candle = loss), then the assumed price path drives entry checks, then the
 * candle close runs the structure rules.
 */
export function processHistoricalCandle(state: StrategyState, c: Candle, p: StrategyParams): StrategyAction[] {
  const actions: StrategyAction[] = [];
  actions.push(...resolveTradesOnCandle(state, c, p));
  const path = candlePricePath(c);
  const step = 1; // ms offsets keep tick times inside the candle and in order
  path.forEach((price, i) => actions.push(...onPrice(state, price, c.time + i * step, c.time, p)));
  actions.push(...onCandleClose(state, c, p));
  return actions;
}

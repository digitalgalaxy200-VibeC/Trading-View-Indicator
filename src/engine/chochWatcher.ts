/**
 * ══════════════════════════════════════════════════════════════════════════
 *  1 minute "look now" watcher (alerts only, never places trades)
 * ──────────────────────────────────────────────────────────────────────────
 *  Pure logic, no I/O. Starts when a [2/2] "Entry reached" is sent.
 *
 *  SELL (buys are the mirror):
 *   - 1m swings: a candle whose low (high) beats 2 candles on each side.
 *   - 1m trend:  "up" after a 1m close above the last swing high,
 *                "down" after a 1m close below the last swing low.
 *   - Change of character: from the touch of the 70% level on, a 1m candle
 *     CLOSES below the last 1m swing low while the 1m trend is not already
 *     down. That is the "look now" moment.
 *   - Gives up when the original 15m stop is hit (from the minute after the
 *     touch), or after 24 hours.
 *
 *  This is the same rule as the December 2026 backtest (scratchpad sim1m.ts).
 *  That backtest found no edge in entering mechanically on it: it is a
 *  prompt to look at the chart, not a trade signal.
 * ══════════════════════════════════════════════════════════════════════════
 */

import { Direction } from '../types';

export interface M1 { time: number; open: number; high: number; low: number; close: number }

export interface LookWatch {
  setupId: string;
  symbol: string;
  direction: Direction;
  entry: number;     // the 15m 70% entry
  stop: number;      // the original 15m stop
  tapTime: number;   // when the 70% level was touched (ms)
  alert?: unknown;   // the [2/2] email's content, repeated in the [3/3] (opaque here)
}

export type LookEvent =
  | { kind: 'choch'; time: number; close: number; brokenSwing: number; extreme: number }
  | { kind: 'stopped'; time: number }
  | { kind: 'expired'; time: number };

export const LOOK_MAX_MS = 24 * 3600 * 1000;
const MIN = 60000;

export class ChochWatcher {
  private cs: M1[] = [];
  private lastSH = -1;
  private lastSL = -1;
  private trend: 'up' | 'down' | '?' = '?';
  private tapIdx = -1;
  /** Open time of the last 1m candle fed in. */
  lastTime = 0;
  done: LookEvent | null = null;

  constructor(readonly w: LookWatch, private spread = 0) {}

  private half(px: number) { return (px * this.spread) / 2; }
  private stopHit(c: M1) {
    return this.w.direction === 'bearish' ? c.high + this.half(c.high) >= this.w.stop : c.low - this.half(c.low) <= this.w.stop;
  }
  private isSH(i: number) {
    const cs = this.cs;
    return i >= 2 && i + 2 < cs.length && cs[i].high > cs[i - 1].high && cs[i].high > cs[i - 2].high && cs[i].high >= cs[i + 1].high && cs[i].high >= cs[i + 2].high;
  }
  private isSL(i: number) {
    const cs = this.cs;
    return i >= 2 && i + 2 < cs.length && cs[i].low < cs[i - 1].low && cs[i].low < cs[i - 2].low && cs[i].low <= cs[i + 1].low && cs[i].low <= cs[i + 2].low;
  }

  /** Feed one CLOSED 1m candle, oldest first. Returns an event once; afterwards null. */
  feed(c: M1): LookEvent | null {
    if (this.done || c.time <= this.lastTime) return null;
    this.lastTime = c.time;
    this.cs.push(c);
    const j = this.cs.length - 1;
    const sell = this.w.direction === 'bearish';
    const tapMinute = Math.floor(this.w.tapTime / MIN) * MIN;
    if (this.tapIdx < 0 && c.time >= tapMinute) this.tapIdx = j;

    if (this.tapIdx >= 0 && j >= 4) {
      if (c.time - tapMinute > LOOK_MAX_MS) return (this.done = { kind: 'expired', time: c.time });
      if (j > this.tapIdx && this.stopHit(c)) return (this.done = { kind: 'stopped', time: c.time });
      if (sell && this.lastSL >= 0 && c.close < this.cs[this.lastSL].low && this.trend !== 'down') return (this.done = this.choch(j, this.lastSL));
      if (!sell && this.lastSH >= 0 && c.close > this.cs[this.lastSH].high && this.trend !== 'up') return (this.done = this.choch(j, this.lastSH));
    }
    if (j >= 4) {
      if (this.lastSH >= 0 && c.close > this.cs[this.lastSH].high) this.trend = 'up';
      if (this.lastSL >= 0 && c.close < this.cs[this.lastSL].low) this.trend = 'down';
      if (this.isSH(j - 2)) this.lastSH = j - 2;
      if (this.isSL(j - 2)) this.lastSL = j - 2;
    }
    if (this.cs.length > 3000) this.trim();
    return null;
  }

  private choch(j: number, swing: number): LookEvent {
    const sell = this.w.direction === 'bearish';
    let extreme = sell ? -Infinity : Infinity;
    for (let i = swing; i <= j; i++) extreme = sell ? Math.max(extreme, this.cs[i].high) : Math.min(extreme, this.cs[i].low);
    return { kind: 'choch', time: this.cs[j].time, close: this.cs[j].close, brokenSwing: sell ? this.cs[swing].low : this.cs[swing].high, extreme };
  }

  private trim() {
    const cut = 1000;
    this.cs = this.cs.slice(cut);
    this.lastSH -= cut; this.lastSL -= cut; this.tapIdx = Math.max(0, this.tapIdx - cut);
    if (this.lastSH < 0) this.lastSH = -1;
    if (this.lastSL < 0) this.lastSL = -1;
  }
}

/** Builds 1m candles from live prices. Keeps the last few hundred closed ones. */
export class MinuteCandles {
  private cur: M1 | null = null;
  readonly closed: M1[] = [];

  /** Returns the candle that just closed, if this price started a new minute. */
  onPrice(price: number, time: number): M1 | null {
    const t = Math.floor(time / MIN) * MIN;
    if (!this.cur) { this.cur = { time: t, open: price, high: price, low: price, close: price }; return null; }
    if (t < this.cur.time) return null;
    if (t === this.cur.time) {
      this.cur.high = Math.max(this.cur.high, price); this.cur.low = Math.min(this.cur.low, price); this.cur.close = price;
      return null;
    }
    const done = this.cur;
    this.closed.push(done);
    if (this.closed.length > 400) this.closed.splice(0, this.closed.length - 400);
    this.cur = { time: t, open: price, high: price, low: price, close: price };
    return done;
  }

  /** Fill in the current minute from history (the app may have started part-way through it). */
  mergeCurrent(h: M1): void {
    if (!this.cur || this.cur.time !== h.time) return;
    this.cur.open = h.open; this.cur.high = Math.max(this.cur.high, h.high); this.cur.low = Math.min(this.cur.low, h.low);
  }
}

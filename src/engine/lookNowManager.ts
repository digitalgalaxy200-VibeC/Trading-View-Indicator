import { ChochWatcher, LookEvent, LookWatch, M1, MinuteCandles, LOOK_MAX_MS } from './chochWatcher';
import { lookNowRepository } from '../db/lookNowRepository';

// Runs the 1 minute "look now" watches: live 1m candles from prices, 1m history from Deriv
// to start each watch, saved to the database so a restart picks them up again.
// Errors here are caught by the caller and must never stop the strategy.

const MIN = 60000;
const LOOKBACK_MS = 3 * 3600 * 1000;  // 1m history before the 70% touch, for the swings and the 1m trend
const STALE_MS = 5 * MIN;             // a change of character older than this (found after a restart) is not emailed

export interface LookNowDeps {
  /** 1m candles, oldest first, the still-open minute LAST. */
  fetch1m(symbol: string, count: number): Promise<M1[]>;
  /** Called once per change of character that is still fresh. Return true if the alert went out. */
  onChoch(w: LookWatch, ev: Extract<LookEvent, { kind: 'choch' }>): Promise<boolean>;
  onEnd?(w: LookWatch, ev: LookEvent, status: string): void;
  spread: number;
  now?: () => number;
}

export class LookNowManager {
  private minutes = new Map<string, MinuteCandles>();
  private watchers = new Map<string, { cw: ChochWatcher; seeded: boolean }>();
  private now: () => number;

  constructor(private d: LookNowDeps) { this.now = d.now ?? Date.now; }

  /** Every live price, for every symbol. */
  onTick(symbol: string, price: number, time: number): void {
    let mc = this.minutes.get(symbol);
    if (!mc) this.minutes.set(symbol, (mc = new MinuteCandles()));
    const closed = mc.onPrice(price, time);
    if (!closed) return;
    for (const [id, x] of this.watchers) if (x.seeded && x.cw.w.symbol === symbol) this.handle(id, x.cw.feed(closed));
  }

  /** Start watching after a [2/2]. Saved first, so a restart resumes it. */
  async start(w: LookWatch): Promise<void> {
    if (this.watchers.has(w.setupId)) return;
    lookNowRepository.start(w);
    const x = { cw: new ChochWatcher(w, this.d.spread), seeded: false };
    this.watchers.set(w.setupId, x);
    for (let attempt = 0; ; attempt++) {
      try {
        const count = Math.min(2000, Math.ceil((this.now() - (w.tapTime - LOOKBACK_MS)) / MIN) + 2);
        const hist = await this.d.fetch1m(w.symbol, count);
        const open = hist.pop();
        if (open) this.minutes.get(w.symbol)?.mergeCurrent(open);
        // History first, then any minutes closed live while we were waiting for it.
        const live = this.minutes.get(w.symbol)?.closed ?? [];
        for (const c of [...hist, ...live].sort((a, b) => a.time - b.time)) {
          if (!this.watchers.has(w.setupId)) return;
          this.handle(w.setupId, x.cw.feed(c));
        }
        x.seeded = true;
        return;
      } catch (e: any) {
        if (attempt >= 9) { console.error(`[${w.symbol}] Look now: no 1m history (${e.message}), giving up`); this.end(w.setupId, 'expired', null, null); return; }
        await new Promise(r => setTimeout(r, 30000));
      }
    }
  }

  /** After a restart: pick up watches that were still running. */
  resume(): void {
    for (const r of lookNowRepository.watching()) {
      const w: LookWatch = { setupId: r.setup_id, symbol: r.symbol, direction: r.direction as LookWatch['direction'], entry: r.entry, stop: r.stop, tapTime: r.tap_time, alert: r.alert ? JSON.parse(r.alert) : undefined };
      if (this.now() - r.tap_time > LOOK_MAX_MS) { lookNowRepository.finish(r.setup_id, 'expired', null, null); continue; }
      void this.start(w);
    }
  }

  activeCount(): number { return this.watchers.size; }

  private handle(id: string, ev: LookEvent | null): void {
    if (!ev) return;
    const x = this.watchers.get(id);
    if (!x) return;
    const w = x.cw.w;
    if (ev.kind !== 'choch') { this.end(id, ev.kind, ev.time, null); this.d.onEnd?.(w, ev, ev.kind); return; }
    // The candle closed at time + 1 minute.
    if (this.now() - (ev.time + MIN) > STALE_MS) {
      this.end(id, 'missed', ev.time, ev.close);
      this.d.onEnd?.(w, ev, 'missed');
      return;
    }
    this.watchers.delete(id);
    this.d.onChoch(w, ev)
      .then(ok => lookNowRepository.finish(id, ok ? 'sent' : 'email_failed', ev.time, ev.close))
      .catch(() => lookNowRepository.finish(id, 'email_failed', ev.time, ev.close));
  }

  private end(id: string, status: 'missed' | 'stopped' | 'expired', time: number | null, price: number | null): void {
    this.watchers.delete(id);
    lookNowRepository.finish(id, status, time, price);
  }
}

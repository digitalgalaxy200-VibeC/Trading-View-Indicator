import { Candle } from '../types';
import { priceAlertRepository, PriceAlertRow } from '../db/priceAlertRepository';

/** Which way price has to travel to reach the level. */
export const sideFor = (level: number, now: number): 'up' | 'down' => (level > now ? 'up' : 'down');

export const isReached = (a: Pick<PriceAlertRow, 'side' | 'price'>, high: number, low: number) =>
  a.side === 'up' ? high >= a.price : low <= a.price;

/** Watches live prices for the trader's own price alerts. Separate from the strategy: never touches setups or trades. */
export class PriceAlertWatcher {
  private busy = false;
  private again = false;

  /** `send` returns true when the email went out. */
  constructor(private send: (a: PriceAlertRow) => Promise<boolean>) {}

  onTick(symbol: string, price: number, time: number): void {
    let hit = false;
    for (const a of priceAlertRepository.waiting(symbol)) {
      if (isReached(a, price, price) && priceAlertRepository.markHit(a.id, time, price)) hit = true;
    }
    if (hit) void this.flush();
  }

  /** Closed candles catch a level that was touched while the app was offline. Only candles opened after the alert was set count. */
  onCandles(symbol: string, candles: Candle[]): void {
    let hit = false;
    for (const a of priceAlertRepository.waiting(symbol)) {
      const c = candles.find(k => k.time >= a.created_at && isReached(a, k.high, k.low));
      if (c && priceAlertRepository.markHit(a.id, c.time, a.price)) hit = true;
    }
    if (hit) void this.flush();
  }

  /** Emails everything reached but not sent. Also run on a timer, so a failed email is tried again (5 times at most). */
  async flush(): Promise<void> {
    if (this.busy) { this.again = true; return; }
    this.busy = true;
    try {
      do {
        this.again = false;
        for (const a of priceAlertRepository.toEmail()) {
          const ok = await this.send(a).catch(() => false);
          priceAlertRepository.emailResult(a.id, ok);
        }
      } while (this.again);
    } catch (err: any) {
      console.error('Price alert email failed:', err.message);
    } finally { this.busy = false; }
  }
}

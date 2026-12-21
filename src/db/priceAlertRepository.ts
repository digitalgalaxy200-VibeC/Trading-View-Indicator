import db from './connection';

/** A price the trader asked to be told about. Sends one email, then stops. */
export interface PriceAlertRow {
  id: number;
  symbol: string;
  price: number;
  side: 'up' | 'down';         // up: price must rise to it. down: price must fall to it
  note: string;
  created_at: number;
  hit_at: number | null;       // when price reached it (null = still waiting)
  hit_price: number | null;
  email: 'none' | 'sent' | 'failed';
  tries: number;
}

export const MAX_TRIES = 5;

export const priceAlertRepository = {
  add(symbol: string, price: number, side: 'up' | 'down', note: string, now = Date.now()): void {
    db.prepare('INSERT INTO price_alerts (symbol, price, side, note, created_at) VALUES (?, ?, ?, ?, ?)').run(symbol, price, side, note, now);
  },
  remove(id: number): void {
    db.prepare('DELETE FROM price_alerts WHERE id = ?').run(id);
  },
  /** Waiting first, then the latest ones that fired. */
  all(): PriceAlertRow[] {
    return db.prepare('SELECT * FROM price_alerts ORDER BY hit_at IS NOT NULL, COALESCE(hit_at, created_at) DESC LIMIT 200').all() as PriceAlertRow[];
  },
  waiting(symbol: string): PriceAlertRow[] {
    return db.prepare('SELECT * FROM price_alerts WHERE symbol = ? AND hit_at IS NULL').all(symbol) as PriceAlertRow[];
  },
  countWaiting(): number {
    return (db.prepare('SELECT COUNT(*) AS n FROM price_alerts WHERE hit_at IS NULL').get() as { n: number }).n;
  },
  markHit(id: number, time: number, price: number): boolean {
    return db.prepare('UPDATE price_alerts SET hit_at = ?, hit_price = ? WHERE id = ? AND hit_at IS NULL').run(time, price, id).changes === 1;
  },
  /** Reached but not emailed yet, including after a restart. */
  toEmail(): PriceAlertRow[] {
    return db.prepare("SELECT * FROM price_alerts WHERE hit_at IS NOT NULL AND email = 'none' ORDER BY hit_at").all() as PriceAlertRow[];
  },
  emailResult(id: number, ok: boolean): void {
    db.prepare("UPDATE price_alerts SET tries = tries + 1, email = CASE WHEN ? THEN 'sent' WHEN tries + 1 >= ? THEN 'failed' ELSE 'none' END WHERE id = ?").run(ok ? 1 : 0, MAX_TRIES, id);
  },
};

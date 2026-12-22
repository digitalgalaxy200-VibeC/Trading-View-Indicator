import db from './connection';

/** What happened, per symbol, for the dashboard timeline. Kept across restarts. */
export type ActivityKind = 'ready' | 'entry' | 'look' | 'cancelled' | 'win' | 'loss';

export interface ActivityRow {
  id: number;
  time: number;
  symbol: string;
  kind: ActivityKind;
  direction: string | null;
  price: number | null;
  text: string;
}

export const activityRepository = {
  insert(time: number, symbol: string, kind: ActivityKind, direction: string | null, price: number | null, text: string): void {
    db.prepare('INSERT INTO activity (time, symbol, kind, direction, price, text) VALUES (?, ?, ?, ?, ?, ?)')
      .run(time, symbol, kind, direction, price, text);
  },

  exists(symbol: string, kind: ActivityKind, time: number): boolean {
    return !!db.prepare('SELECT 1 FROM activity WHERE symbol = ? AND kind = ? AND time = ?').get(symbol, kind, time);
  },

  recent(limit = 50): ActivityRow[] {
    return db.prepare('SELECT * FROM activity ORDER BY time DESC, id DESC LIMIT ?').all(limit) as ActivityRow[];
  },
};

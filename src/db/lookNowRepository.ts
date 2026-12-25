import db from './connection';
import { LookWatch } from '../engine/chochWatcher';

/** 1 minute "look now" watches. Kept across restarts so a redeploy doesn't lose them. */
export type LookStatus = 'watching' | 'sent' | 'email_failed' | 'missed' | 'stopped' | 'expired';

export interface LookRow {
  setup_id: string; symbol: string; direction: string; entry: number; stop: number; tap_time: number;
  status: LookStatus; event_time: number | null; event_price: number | null; alert: string | null;
}

export const lookNowRepository = {
  start(w: LookWatch): void {
    db.prepare('INSERT OR IGNORE INTO look_now (setup_id, symbol, direction, entry, stop, tap_time, alert) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(w.setupId, w.symbol, w.direction, w.entry, w.stop, w.tapTime, w.alert === undefined ? null : JSON.stringify(w.alert));
  },
  finish(setupId: string, status: LookStatus, time: number | null, price: number | null): void {
    db.prepare('UPDATE look_now SET status = ?, event_time = ?, event_price = ? WHERE setup_id = ?').run(status, time, price, setupId);
  },
  watching(): LookRow[] {
    return db.prepare("SELECT * FROM look_now WHERE status = 'watching'").all() as LookRow[];
  },
  get(setupId: string): LookRow | undefined {
    return db.prepare('SELECT * FROM look_now WHERE setup_id = ?').get(setupId) as LookRow | undefined;
  },
};

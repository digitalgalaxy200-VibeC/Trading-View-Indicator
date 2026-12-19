import db from './connection';
import { PaperTrade } from '../engine/strategyEngine';

export interface PaperTradeRow {
  setup_id: string;
  symbol: string;
  direction: string;
  entry: number;
  stop: number;
  target1: number;
  target2: number;
  entry_time: number;
  result1: string;        // open | win | loss  (1:1)
  result2: string;        // open | win | loss  (2:1)
  closed_time1: number | null;
  closed_time2: number | null;
}

/** Paper trades (what would have happened) for the dashboard. Nothing is ever ordered. */
export const paperTradeRepository = {
  /** Record a trade when its entry is reached. Ignored if this setup is already recorded. */
  insert(t: PaperTrade): void {
    db.prepare(`
      INSERT OR IGNORE INTO paper_trades
        (setup_id, symbol, direction, entry, stop, target1, target2, entry_time, result1, result2)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', 'open')
    `).run(t.setupId, t.symbol, t.direction, t.entry, t.stop, t.target1, t.target2, t.entryTime);
  },

  /** Settle one target. Only changes a target that is still open. */
  settle(setupId: string, target: 1 | 2, result: 'win' | 'loss', time: number): void {
    const col = target === 1 ? 'result1' : 'result2';
    const tcol = target === 1 ? 'closed_time1' : 'closed_time2';
    db.prepare(`UPDATE paper_trades SET ${col} = ?, ${tcol} = ? WHERE setup_id = ? AND ${col} = 'open'`)
      .run(result, time, setupId);
  },

  exists(setupId: string): boolean {
    return !!db.prepare('SELECT 1 FROM paper_trades WHERE setup_id = ?').get(setupId);
  },

  all(limit = 500): PaperTradeRow[] {
    return db.prepare('SELECT * FROM paper_trades ORDER BY entry_time DESC LIMIT ?').all(limit) as PaperTradeRow[];
  },
};

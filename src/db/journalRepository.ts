import db from './connection';
import { Hint } from '../engine/checklistHints';
import { JournalTrade, MoneyKind, MoneyRow } from '../engine/journalStats';

/** The trader's own journal. Separate tables: nothing here changes the paper trades. */
export const journalRepository = {
  saveHints(setupId: string, hints: Hint[]): void {
    db.prepare('INSERT OR IGNORE INTO signal_hints (setup_id, hints) VALUES (?, ?)').run(setupId, JSON.stringify(hints));
  },
  hints(): Map<string, Hint[]> {
    const rows = db.prepare('SELECT setup_id, hints FROM signal_hints').all() as { setup_id: string; hints: string }[];
    return new Map(rows.map(r => [r.setup_id, JSON.parse(r.hints)]));
  },

  start(): number | null {
    return (db.prepare('SELECT start_balance FROM journal_account WHERE id = 1').get() as { start_balance: number } | undefined)?.start_balance ?? null;
  },
  setStart(amount: number): void {
    db.prepare('INSERT INTO journal_account (id, start_balance) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET start_balance = excluded.start_balance').run(amount);
  },

  money(): MoneyRow[] {
    return db.prepare('SELECT * FROM journal_money ORDER BY time DESC, id DESC').all() as MoneyRow[];
  },
  addMoney(kind: MoneyKind, amount: number, reason: string): void {
    db.prepare('INSERT INTO journal_money (kind, amount, reason, time) VALUES (?, ?, ?, ?)').run(kind, amount, reason, Date.now());
  },
  removeMoney(id: number): void {
    db.prepare('DELETE FROM journal_money WHERE id = ?').run(id);
  },

  trades(): JournalTrade[] {
    return (db.prepare('SELECT * FROM journal_trades').all() as any[]).map(r => ({ ...r, checks: JSON.parse(r.checks) }));
  },
  saveTrade(t: Omit<JournalTrade, 'updated_at'>): void {
    db.prepare(`
      INSERT INTO journal_trades (setup_id, symbol, direction, decision, checks, risk, rr, outcome, amount, note, updated_at)
      VALUES (@setup_id, @symbol, @direction, @decision, @checks, @risk, @rr, @outcome, @amount, @note, @updated_at)
      ON CONFLICT(setup_id) DO UPDATE SET decision = excluded.decision, checks = excluded.checks, risk = excluded.risk,
        rr = excluded.rr, outcome = excluded.outcome, amount = excluded.amount, note = excluded.note, updated_at = excluded.updated_at
    `).run({ ...t, checks: JSON.stringify(t.checks), updated_at: Date.now() });
  },
  removeTrade(setupId: string): void {
    db.prepare('DELETE FROM journal_trades WHERE setup_id = ?').run(setupId);
  },
};

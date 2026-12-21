import { CHECKS, CheckId } from './checklistHints';

/** The trader's own record of what they did. Kept apart from the paper trades. */
export type Outcome = 'open' | 'win' | 'loss' | 'even';
export interface JournalTrade {
  setup_id: string;
  symbol: string;
  direction: string;
  decision: 'took' | 'skipped';
  checks: CheckId[];
  risk: number;            // $ risked
  rr: number;              // target, as a multiple of the risk
  outcome: Outcome;
  amount: number | null;   // real $ won or lost in MT5, if it differs from the calculation
  note: string;            // reason or lesson
  updated_at: number;
}
export type MoneyKind = 'made' | 'lost' | 'deposit' | 'withdrawal';
export interface MoneyRow { id: number; kind: MoneyKind; amount: number; reason: string; time: number }

/** $ result of one trade. A win pays risk × RR and a loss costs the risk, unless the real amount was typed in. */
export function tradePnl(t: Pick<JournalTrade, 'decision' | 'outcome' | 'risk' | 'rr' | 'amount'>): number {
  if (t.decision !== 'took') return 0;
  if (t.outcome === 'win') return t.amount ?? t.risk * t.rr;
  if (t.outcome === 'loss') return -(t.amount ?? t.risk);
  return 0;
}

const group = (ts: JournalTrade[]) => {
  const closed = ts.filter(t => t.outcome !== 'open');
  const won = closed.filter(t => t.outcome === 'win').length, lost = closed.filter(t => t.outcome === 'loss').length;
  return { n: ts.length, closed: closed.length, won, lost, winRate: won + lost ? won / (won + lost) : null, pnl: closed.reduce((s, t) => s + tradePnl(t), 0) };
};

/** `paper2` gives the paper result at 2:1, so taken and skipped signals are measured the same way. */
export function journalSummary(start: number, money: MoneyRow[], trades: JournalTrade[], paper2: Map<string, string>) {
  const sum = (k: MoneyKind) => money.filter(m => m.kind === k).reduce((s, m) => s + m.amount, 0);
  const took = trades.filter(t => t.decision === 'took'), skipped = trades.filter(t => t.decision === 'skipped');
  const all = group(took);
  const paper = (ts: JournalTrade[]) => {
    const r = ts.map(t => paper2.get(t.setup_id)).filter(x => x === 'win' || x === 'loss');
    return { n: r.length, winRate: r.length ? r.filter(x => x === 'win').length / r.length : null };
  };
  const pnl = all.pnl + sum('made') - sum('lost');
  return {
    start,
    balance: start + sum('deposit') - sum('withdrawal') + pnl,
    pnl,
    tradePnl: all.pnl,
    made: sum('made'), lost: sum('lost'), deposits: sum('deposit'), withdrawals: sum('withdrawal'),
    took: all,
    skipped: skipped.length,
    paperTook: paper(took),
    paperSkipped: paper(skipped),
    byCheck: CHECKS.map(c => ({ id: c.id, label: c.label, yes: group(took.filter(t => t.checks.includes(c.id))), no: group(took.filter(t => !t.checks.includes(c.id))) })),
    bySymbol: [...new Set(took.map(t => t.symbol))].map(s => ({ symbol: s, ...group(took.filter(t => t.symbol === s)) })).sort((a, b) => b.pnl - a.pnl),
  };
}

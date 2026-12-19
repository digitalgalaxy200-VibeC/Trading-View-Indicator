/**
 * Results for closed paper trades, used by both the backtest and the dashboard.
 * Each trade is counted twice, once per target: as a 1:1 trade and as a 2:1 trade.
 * A win at 1:1 is +1R, at 2:1 is +2R; a loss is -1R. (A candle that touched both
 * the stop and a target was already counted as a loss by the engine.)
 */

export interface ClosedResult {
  result: 'win' | 'loss';
  closedTime: number;   // when the trade was settled (for drawdown order)
}

export interface PaperStats {
  trades: number;
  wins: number;
  losses: number;
  winRate: number;        // 0..1
  avgR: number;           // average R per trade (expectancy)
  totalR: number;
  maxDrawdownR: number;   // largest fall from a peak of cumulative R
  longestLosingStreak: number;
}

export function computeStats(results: ClosedResult[], rewardR: number): PaperStats {
  const sorted = [...results].sort((a, b) => a.closedTime - b.closedTime);
  let equity = 0, peak = 0, maxDD = 0, streak = 0, longest = 0, wins = 0;
  for (const r of sorted) {
    if (r.result === 'win') { equity += rewardR; wins++; streak = 0; }
    else { equity -= 1; streak++; longest = Math.max(longest, streak); }
    peak = Math.max(peak, equity);
    maxDD = Math.max(maxDD, peak - equity);
  }
  const n = sorted.length;
  return {
    trades: n,
    wins,
    losses: n - wins,
    winRate: n ? wins / n : 0,
    avgR: n ? equity / n : 0,
    totalR: equity,
    maxDrawdownR: maxDD,
    longestLosingStreak: longest,
  };
}

/** Cumulative R after each trade, in settle order (for equity charts). */
export function equityCurve(results: ClosedResult[], rewardR: number): { time: number; r: number }[] {
  let eq = 0;
  return [...results].sort((a, b) => a.closedTime - b.closedTime)
    .map(r => ({ time: r.closedTime, r: (eq += r.result === 'win' ? rewardR : -1) }));
}

// Lot size for a fixed $ risk, measured from entry to stop.
//
// Deriv's synthetic (volatility) indices on MT5 have a contract size of 1:
//   $ profit or loss = lots × price move.
// So for a $ risk:  lots = risk ÷ |entry − stop|, rounded DOWN to the lot step
// so the real risk never goes above the chosen amount.
//
// If even the smallest lot Deriv allows risks more than the chosen amount, the
// trade can't be taken at that risk: we say so and show the lowest possible risk.
//
// Minimum lots and steps below come from public tables (vindiforex, October 2026;
// fxnx, August 2026; synthetics.info, March 2026). Where they disagreed, the most
// recent table was used. They can change: check MT5 (Market Watch → right-click the
// symbol → Specification) and override with MIN_LOTS / LOT_STEPS, e.g.
// "R_75:0.001,R_10:0.5".

export interface PositionSize {
  risk: number;          // $ you chose to risk
  distance: number;      // |entry − stop| in price points
  lots: number;          // lot size for that risk, rounded down to the step
  step: number;          // lot step used
  minLot: number;        // smallest lot allowed on this symbol
  riskAtLots: number;    // $ actually risked at `lots`
  rawLots: number;       // exact lots before rounding
  belowMin: boolean;     // true: the chosen risk is below what the smallest lot risks
  minRisk: number;       // $ risked by the smallest lot (the lowest risk possible on this trade)
}

export const DEFAULT_MIN_LOTS: Record<string, number> = {
  R_10: 0.5, R_25: 0.5, R_50: 4, R_75: 0.01, R_100: 1,
  '1HZ10V': 0.5, '1HZ15V': 0.2, '1HZ25V': 0.005, '1HZ50V': 0.005, '1HZ75V': 0.05, '1HZ100V': 1,
};
export const DEFAULT_LOT_STEPS: Record<string, number> = {
  R_10: 0.01, R_25: 0.01, R_50: 0.01, R_75: 0.001, R_100: 0.01,
  '1HZ10V': 0.01, '1HZ15V': 0.01, '1HZ25V': 0.001, '1HZ50V': 0.001, '1HZ75V': 0.001, '1HZ100V': 0.01,
};
const FALLBACK_STEP = 0.001;

/** "R_75:0.001, R_10:0.5" → { R_75: 0.001, R_10: 0.5 } */
export function parseSymbolNumbers(text: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const part of text.split(',')) {
    const [sym, v] = part.split(':').map(s => s.trim());
    const n = Number(v);
    if (sym && n > 0) out[sym] = n;
  }
  return out;
}
export const parseLotSteps = parseSymbolNumbers;

export interface LotRules { steps?: Record<string, number>; minLots?: Record<string, number> }

/** Decimal places of a lot step: 0.001 → 3, 0.01 → 2, 1 → 0. */
const stepDp = (step: number) => Math.max(0, Math.round(-Math.log10(step)));

export function positionSize(symbol: string, entry: number, stop: number, risk: number, rules: LotRules = {}): PositionSize {
  const distance = Math.abs(entry - stop);
  const step = rules.steps?.[symbol] ?? DEFAULT_LOT_STEPS[symbol] ?? FALLBACK_STEP;
  const minLot = rules.minLots?.[symbol] ?? DEFAULT_MIN_LOTS[symbol] ?? step;
  const rawLots = distance > 0 ? risk / distance : 0;
  // Round down to the step. The tiny nudge stops float noise turning 0.015 into 0.014.
  const lots = Number((Math.floor(rawLots / step + 1e-9) * step).toFixed(stepDp(step)));
  const belowMin = lots + 1e-12 < minLot;
  return { risk, distance, lots, step, minLot, riskAtLots: lots * distance, rawLots, belowMin, minRisk: minLot * distance };
}

/** Same decimals as the dashboard: 2 for prices of 100 or more, 3 for 10 or more, else 4. */
export function priceFmt(n: number): string {
  const a = Math.abs(n), d = a >= 100 ? 2 : a >= 10 ? 3 : 4;
  return n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
}

export const lotFmt = (p: PositionSize, n = p.lots) => n.toFixed(stepDp(p.step));
const usd = (n: number) => '$' + n.toFixed(2);

/** Plain-text lines for emails. */
export function sizeLine(p: PositionSize): string {
  if (p.belowMin) {
    return `NOT POSSIBLE at ${usd(p.risk)} risk. The smallest lot on this pair is ${lotFmt(p, p.minLot)}, and ` +
      `${priceFmt(p.distance)} (entry to stop) × ${lotFmt(p, p.minLot)} = ${usd(p.minRisk)}. ` +
      `The lowest you can risk on this trade is ${usd(p.minRisk)}.`;
  }
  return `${lotFmt(p)} lots — entry to stop ${priceFmt(p.distance)} × ${lotFmt(p)} = ${usd(p.riskAtLots)} risk`;
}

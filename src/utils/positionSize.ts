// Lot size for a fixed $ risk, measured from entry to stop.
//
// Deriv's synthetic (volatility) indices on MT5 have a contract size of 1:
//   $ profit or loss = lots × price move.
// So for a $ risk:  lots = risk ÷ |entry − stop|, rounded DOWN to the lot step
// so the real risk never goes above the chosen amount.
//
// Lot steps and minimum lots differ per symbol and broker account. Check them in
// MT5 (Market Watch → right-click the symbol → Specification). Override steps with
// LOT_STEPS, e.g. "R_75:0.001,R_10:0.01".

export interface PositionSize {
  risk: number;          // $ you chose to risk
  distance: number;      // |entry − stop| in price points
  lots: number;          // lot size to enter, rounded down to the step (0 = too small)
  step: number;          // lot step used
  riskAtLots: number;    // $ actually risked at that lot size
  rawLots: number;       // exact lots before rounding
}

const DEFAULT_STEP = 0.001;

export function parseLotSteps(text: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const part of text.split(',')) {
    const [sym, v] = part.split(':').map(s => s.trim());
    const n = Number(v);
    if (sym && n > 0) out[sym] = n;
  }
  return out;
}

/** Decimal places of a lot step: 0.001 → 3, 0.01 → 2, 1 → 0. */
const stepDp = (step: number) => Math.max(0, Math.round(-Math.log10(step)));

export function positionSize(symbol: string, entry: number, stop: number, risk: number, steps: Record<string, number> = {}): PositionSize {
  const distance = Math.abs(entry - stop);
  const step = steps[symbol] ?? DEFAULT_STEP;
  const rawLots = distance > 0 ? risk / distance : 0;
  // Round down to the step. The tiny nudge stops float noise turning 0.015 into 0.014.
  const lots = Number((Math.floor(rawLots / step + 1e-9) * step).toFixed(stepDp(step)));
  return { risk, distance, lots, step, riskAtLots: lots * distance, rawLots };
}

/** Same decimals as the dashboard: 2 for prices of 100 or more, 3 for 10 or more, else 4. */
export function priceFmt(n: number): string {
  const a = Math.abs(n), d = a >= 100 ? 2 : a >= 10 ? 3 : 4;
  return n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
}

export const lotFmt = (p: PositionSize) => p.lots.toFixed(stepDp(p.step));

/** One line for emails: "0.014 lots — entry to stop 357.12 × 0.014 = $5.00 risk". */
export function sizeLine(p: PositionSize): string {
  if (p.lots <= 0) return `too small: $${p.risk.toFixed(2)} risk needs ${p.rawLots.toPrecision(2)} lots, below the ${p.step} lot step`;
  return `${lotFmt(p)} lots — entry to stop ${priceFmt(p.distance)} × ${lotFmt(p)} = $${p.riskAtLots.toFixed(2)} risk`;
}

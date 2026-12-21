/**
 * Deriv's own chart, opened on the right symbol and timeframe.
 * The page reads `instrument` (Deriv symbol, e.g. 1HZ25V) and `timePeriod` (e.g. 15M).
 */
export function derivChartUrl(symbol: string, timeframe = '15m'): string {
  return `https://charts.deriv.com/deriv?instrument=${encodeURIComponent(symbol)}&timePeriod=${timeframe.toUpperCase()}`;
}

const base = (dashboardUrl: string) => dashboardUrl.replace(/\/+$/, '');

/** Page that opens MT5 (app if it can, web otherwise). Emails can't open an app directly. */
export const mt5PageUrl = (dashboardUrl: string) => `${base(dashboardUrl)}/mt5`;

/** Opens the dashboard on this signal in the journal. */
export const journalUrl = (dashboardUrl: string, setupId: string) =>
  `${base(dashboardUrl)}/?trade=${encodeURIComponent(setupId)}`;

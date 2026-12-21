import { PaperTrade, Setup } from '../engine/strategyEngine';
import { CHECKS, Hint } from '../engine/checklistHints';
import { PositionSize, priceFmt, sizeLine, lotFmt } from '../utils/positionSize';

export const ZONE_REMINDER = 'Check for a demand/supply zone near the entry before you trade.';

/**
 * The two alert emails:
 *  - 'ready': a break is confirmed, with the planned levels.
 *  - 'entry': price reached the 70% entry, with the final levels.
 */
export interface StructureAlert {
  kind: 'ready' | 'entry';
  timeframe: string;      // '15m' or '5m'
  symbol: string;
  direction: 'bullish' | 'bearish';
  subject: string;
  message: string;        // plain-text version of the email
  bosPrice: number;       // the swing level that was broken
  bosTime: number;        // open time of the candle that closed through it
  startPrice: number;     // the low (high) that started the move
  extremePrice: number;   // the new high (low): so far ('ready') or final ('entry')
  entry: number;          // 70% pullback level: planned ('ready') or final ('entry')
  stop: number;
  target: number;         // 1:1
  target2: number;        // 2:1
  target3?: number;       // 2.5:1
  htfTrend?: string;      // 1h trend when the setup started
  reachedPrice?: number;  // 'entry' only: live price that reached the entry
  reachedTime?: number;   // 'entry' only
  noReadyEmail?: boolean; // 'entry' only: setup found at startup, so no "Get ready" email went out
  size?: PositionSize;    // lot size for the chosen $ risk, entry to stop
  setupId?: string;       // 'entry' only: opens this signal in the journal
  hints?: Hint[];         // 'entry' only: what the app sees for each checklist item
  rr: number;
}

const f = priceFmt;
const sizeText = (p?: PositionSize) => p ? `Lot size for $${p.risk.toFixed(2)} risk: ${sizeLine(p)}\n` +
  (p.belowMin ? '' : `(Smallest lot on this pair: ${lotFmt(p, p.minLot)}. Check it in MT5.)\n`) + '\n' : '';

/** Plain words for the 1h trend compared with the setup direction. */
export function htfWords(direction: string, htf: string | undefined): string {
  if (!htf || htf === 'ranging') return 'no clear 1h trend';
  return htf === direction ? `agrees (1h ${htf === 'bullish' ? 'uptrend' : 'downtrend'})` : `against (1h ${htf === 'bullish' ? 'uptrend' : 'downtrend'})`;
}
const utc = (t: number) => new Date(t).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';

function words(dir: 'bullish' | 'bearish') {
  const bull = dir === 'bullish';
  return {
    side: bull ? 'Buy' : 'Sell',
    dirLabel: bull ? 'Bullish' : 'Bearish',
    order: bull ? 'Buy Limit' : 'Sell Limit',
    hl: bull ? 'high' : 'low',
    startWord: bull ? 'low' : 'high',
    beyond: bull ? 'above' : 'below',
  };
}

/** Email 1: "Get ready" — break confirmed, planned levels. */
export function buildSetupAlert(setup: Setup, entryRetracePct: number, tf = '15m', size?: PositionSize): StructureAlert {
  const w = words(setup.direction);
  const subject = `[1/2] Get ready: ${setup.symbol} ${w.side.toLowerCase()} setup — planned entry ${f(setup.entry)}`;

  const message =
    `EMAIL 1 OF 2 — GET READY — ${setup.symbol} ${w.dirLabel.toLowerCase()} ${tf} break confirmed.\n\n` +
    `The ${tf} candle that opened ${utc(setup.breakTime)} closed ${w.beyond} the swing ${w.hl} at ${f(setup.brokenSwing.price)}.\n` +
    `Move: ${f(setup.startPrice)} → ${f(setup.extremePrice)} so far.\n\n` +
    `Planned entry (${entryRetracePct}%): ${f(setup.entry)}\n` +
    `Stop: ${f(setup.stop)}\n` +
    `Target 1:1: ${f(setup.target1)}\n` +
    `Target 2:1: ${f(setup.target2)}\n` +
    `Target 2.5:1: ${f(setup.target3)}\n\n` +
    sizeText(size) +
    `1h trend: ${htfWords(setup.direction, setup.htfTrend)}\n\n` +
    `These levels (and the lot size) move while price keeps making a new ${w.hl}. You'll get an "Entry reached" email with the final levels.\n` +
    `The setup is cancelled if a ${tf} candle closes ${w.beyond === 'above' ? 'below' : 'above'} ${f(setup.startPrice)} first, or a newer break replaces it.\n\n` +
    `${ZONE_REMINDER}\n\n` +
    `Alert only. Nothing has been ordered.`;

  return {
    kind: 'ready',
    timeframe: tf,
    symbol: setup.symbol,
    direction: setup.direction,
    subject,
    message,
    bosPrice: setup.brokenSwing.price,
    bosTime: setup.breakTime,
    startPrice: setup.startPrice,
    extremePrice: setup.extremePrice,
    entry: setup.entry,
    stop: setup.stop,
    target: setup.target1,
    target2: setup.target2,
    target3: setup.target3,
    htfTrend: htfWords(setup.direction, setup.htfTrend),
    size,
    rr: 1,
  };
}

/** Email 2: "Entry reached" — price is at the 70% level, final levels. */
export function buildEntryAlert(setup: Setup, trade: PaperTrade, price: number, time: number, entryRetracePct: number, tf = '15m', noReadyEmail = false, size?: PositionSize, hints: Hint[] = []): StructureAlert {
  const w = words(trade.direction);
  const subject = `[2/2] Entry reached: ${trade.symbol} ${w.side.toLowerCase()} at ${f(trade.entry)} — stop ${f(trade.stop)}` + (size ? (size.belowMin ? ` — $${size.risk.toFixed(0)} risk not possible (min $${size.minRisk.toFixed(2)})` : ` — ${lotFmt(size)} lots`) : '');

  const message =
    `EMAIL 2 OF 2 — ENTRY REACHED — ${trade.symbol} ${w.side.toLowerCase()} setup.\n\n` +
    (noReadyEmail ? `No "Get ready" email was sent for this setup: it was found while the app was starting up.\n\n` : '') +
    `Price reached the ${entryRetracePct}% level at ${utc(time)} (price ${f(price)}).\n\n` +
    `Final entry: ${f(trade.entry)}\n` +
    `Stop: ${f(trade.stop)}\n` +
    `Target 1:1: ${f(trade.target1)}\n` +
    `Target 2:1: ${f(trade.target2)}\n` +
    `Target 2.5:1: ${f(trade.target3)}\n\n` +
    sizeText(size) +
    `1h trend: ${htfWords(trade.direction, trade.htfTrend)}\n\n` +
    `Move measured: ${f(setup.startPrice)} → ${f(setup.extremePrice)} (final). Break of ${f(setup.brokenSwing.price)} on the ${tf} candle that opened ${utc(setup.breakTime)}.\n\n` +
    `Your checklist:\n` + CHECKS.map(c => {
      const h = hints.find(x => x.id === c.id);
      return `- ${c.label}${h ? ` (app: ${h.text})` : ''}\n`;
    }).join('') + '\n' +
    `Alert only. Nothing has been ordered. Check the chart and decide yourself whether to place a ${w.order}.`;

  return {
    kind: 'entry',
    setupId: trade.setupId,
    hints,
    noReadyEmail,
    timeframe: tf,
    symbol: trade.symbol,
    direction: trade.direction,
    subject,
    message,
    bosPrice: setup.brokenSwing.price,
    bosTime: setup.breakTime,
    startPrice: setup.startPrice,
    extremePrice: setup.extremePrice,
    entry: trade.entry,
    stop: trade.stop,
    target: trade.target1,
    target2: trade.target2,
    target3: trade.target3,
    htfTrend: htfWords(trade.direction, trade.htfTrend),
    reachedPrice: price,
    reachedTime: time,
    size,
    rr: 1,
  };
}

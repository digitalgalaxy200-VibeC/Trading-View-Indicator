import { LookWatch } from '../engine/chochWatcher';
import { derivChartUrl, mt5PageUrl, journalUrl } from '../utils/links';
import { PositionSize, priceFmt as f, lotFmt } from '../utils/positionSize';
import { button, esc, row, utc } from './structureEmailTemplate';

// "Look now": the 1 minute chart changed character after the 70% touch.
// A prompt to look at the chart, not a trade signal. Pure functions, so previews can render it.

export const LOOK_RR = [1, 2.5, 3, 4, 5] as const;

export interface LookNow {
  w: LookWatch;
  time: number;          // open time of the 1m candle that closed through the swing
  price: number;         // its close
  brokenSwing: number;   // the 1m swing low (high) it closed through
  extreme: number;       // 1m high (low) of the move into the change of character
  size: PositionSize | null; // lot size if entered at `price` with the 15m stop
}

const isSell = (l: LookNow) => l.w.direction === 'bearish';
const sideWord = (l: LookNow) => (isSell(l) ? 'Sell' : 'Buy');
const minutesSinceTouch = (l: LookNow) => Math.max(0, Math.round((l.time + 60000 - l.w.tapTime) / 60000));
export const lookTargets = (l: LookNow) => {
  const risk = Math.abs(l.w.stop - l.price);
  return LOOK_RR.map(rr => ({ rr, price: isSell(l) ? l.price - rr * risk : l.price + rr * risk }));
};

export const lookNowSubject = (l: LookNow) =>
  `Look now: ${l.w.symbol} ${sideWord(l).toLowerCase()} · 1 minute changed character`;

const sizeText = (p: PositionSize | null) => !p ? null : p.belowMin
  ? `Not possible at $${p.risk.toFixed(2)}: smallest lot ${lotFmt(p, p.minLot)} risks $${p.minRisk.toFixed(2)}`
  : `${lotFmt(p)} lots ($${p.riskAtLots.toFixed(2)} risk)`;

const NOTE = 'This tells you when to look. It is not tested as an entry: the backtest of entering mechanically here did not make money after the spread. Your own analysis decides. Nothing has been ordered.';

export function lookNowText(l: LookNow): string {
  const dn = isSell(l);
  return `${l.w.symbol} ${sideWord(l).toUpperCase()}: the 1 minute chart changed character ${dn ? 'down' : 'up'}, ${minutesSinceTouch(l)} min after price reached the 70% zone.\n\n` +
    `1m close: ${f(l.price)} (${utc(l.time + 60000)})\n` +
    `1m swing ${dn ? 'low' : 'high'} broken: ${f(l.brokenSwing)}\n` +
    `1m ${dn ? 'top' : 'bottom'} of the move: ${f(l.extreme)}\n` +
    `Stop (original 15m): ${f(l.w.stop)}\n` +
    `70% entry from the [2/2] email: ${f(l.w.entry)}\n` +
    (l.size ? `If entered at ${f(l.price)}: ${sizeText(l.size)}\n` : '') +
    `Targets from ${f(l.price)}: ${lookTargets(l).map(t => `${t.rr}:1 ${f(t.price)}`).join(', ')}\n\n` + NOTE;
}

export function renderLookNowHtml(l: LookNow, dashboardUrl: string, sentAt = Date.now()): string {
  const dn = isSell(l);
  const dirColor = dn ? '#ef4444' : '#10b981';
  const rows = [
    row('1m close (now)', f(l.price), '#f59e0b', true),
    row('Stop (original 15m)', f(l.w.stop), '#ef4444', true),
    ...lookTargets(l).map(t => row(`Target ${t.rr}:1`, f(t.price), '#10b981')),
    ...(l.size ? [row(`Lot size at 1m close ($${l.size.risk.toFixed(2)} risk)`, sizeText(l.size)!, l.size.belowMin ? '#f59e0b' : '#60a5fa', true)] : []),
    row(`1m swing ${dn ? 'low' : 'high'} broken`, f(l.brokenSwing)),
    row(`1m ${dn ? 'top' : 'bottom'} of the move`, f(l.extreme)),
    row('70% entry from the [2/2] email', f(l.w.entry)),
    row('Changed character at', `${utc(l.time + 60000)} · ${minutesSinceTouch(l)} min after the 70% touch`, '#fff', false, true),
  ];
  return `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:600px;margin:auto;background:#0a0e1a;padding:24px;border-radius:12px;">
    <div style="border-bottom:2px solid #1e2d45;padding-bottom:14px;margin-bottom:16px;">
      <div style="display:inline-block;font-size:13px;font-weight:800;color:#1a1203;background:#f59e0b;padding:5px 10px;border-radius:5px;margin-bottom:8px;">Look now · 1 minute changed character</div>
      <table style="width:100%;border-collapse:collapse;"><tr>
        <td style="padding:0;"><h2 style="color:#fff;margin:0;font-size:22px;">${esc(l.w.symbol)} · 1m</h2></td>
        <td style="padding:0;text-align:right;"><span style="font-size:13px;font-weight:800;color:${dirColor};background:rgba(255,255,255,0.06);padding:5px 12px;border-radius:6px;letter-spacing:1px;">${dn ? '▼ SELL' : '▲ BUY'}</span></td>
      </tr></table>
      <p style="margin:10px 0 0;font-size:14px;line-height:1.5;color:#e2e8f0;">After price reached the 70% zone, a 1 minute candle closed ${dn ? 'below' : 'above'} the last 1 minute swing ${dn ? 'low' : 'high'}. Open the chart and do your own check.</p>
    </div>
    <table style="width:100%;border-collapse:collapse;font-size:14px;color:#e2e8f0;">${rows.join('')}</table>
    <div style="margin-top:18px;">
      ${button(derivChartUrl(l.w.symbol, '1m').replace('&', '&amp;'), 'Open Deriv chart (1 minute)', '#3b82f6')}
      ${button(mt5PageUrl(dashboardUrl), 'Open MT5', '#10b981', '#04130d')}
      ${button(journalUrl(dashboardUrl, l.w.setupId), 'I took this trade', '#0a0e1a', '#e2e8f0', '#475569')}
    </div>
    <div style="margin-top:12px;padding:12px;background:#111827;border-radius:8px;font-size:13px;color:#94a3b8;line-height:1.6;">${NOTE}</div>
    <p style="font-size:11px;color:#64748b;text-align:center;margin-top:22px;">
      AI Trend Assistant · sent ${utc(sentAt)}<br>
      <a href="${dashboardUrl}" style="color:#3b82f6;">Open dashboard</a> &nbsp;|&nbsp; Alert only — nothing is ever ordered · not financial advice
    </p>
  </div>`;
}

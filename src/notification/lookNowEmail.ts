import { LookWatch } from '../engine/chochWatcher';
import { derivChartUrl, mt5PageUrl, journalUrl } from '../utils/links';
import { PositionSize, priceFmt as f, lotFmt } from '../utils/positionSize';
import { button, esc, row, utc, renderStructureAlertHtml } from './structureEmailTemplate';
import { StructureAlert } from './structureAlertBuilder';

// "[3/3] 1 minute confirmation": after [2/2] (price reached the 70% zone), the 1 minute chart
// changed character in the trade direction. Tells the trader to find their own 1 minute entry.
// Pure functions, so previews can render it.

export const LOOK_RR = [1, 2.5, 3, 4, 5] as const;

export interface LookNow {
  w: LookWatch;
  time: number;          // open time of the 1m candle that closed through the swing
  price: number;         // its close
  brokenSwing: number;   // the 1m swing low (high) it closed through
  extreme: number;       // 1m high (low) of the move into the change of character
  size: PositionSize | null; // lot size if entered at `price` with the 15m stop
  h1Agrees?: boolean;    // true when the 1h filter is on (a [2/2] is only sent when the 1h agrees)
}

const isSell = (l: LookNow) => l.w.direction === 'bearish';
const sideWord = (l: LookNow) => (isSell(l) ? 'Sell' : 'Buy');
const hhmm = (t: number) => new Date(t).toISOString().slice(11, 16) + ' UTC';
export const lookTargets = (l: LookNow, entry = l.price) => {
  const risk = Math.abs(l.w.stop - entry);
  return LOOK_RR.map(rr => ({ rr, price: isSell(l) ? entry - rr * risk : entry + rr * risk }));
};

export const lookNowSubject = (l: LookNow) =>
  `[3/3] 1 minute confirmation: ${l.w.symbol} ${sideWord(l).toLowerCase()} — 70% entry ${f(l.w.entry)} — stop ${f(l.w.stop)}`;
const alertOf = (l: LookNow) => (l.w.alert && typeof l.w.alert === 'object' ? l.w.alert as StructureAlert : null);

const sizeShort = (p: PositionSize) => p.belowMin
  ? `Not possible at $${p.risk.toFixed(0)} (smallest lot risks $${p.minRisk.toFixed(2)})`
  : `${lotFmt(p)} lots`;

function steps(l: LookNow) {
  const dn = isSell(l);
  return [
    ...(l.h1Agrees ? [{ t: `1 hour trend is ${dn ? 'down' : 'up'}`, s: '' }] : []),
    { t: '15 minute price reached the 70% zone', s: `[2/2] at ${hhmm(l.w.tapTime)} · 70% level ${f(l.w.entry)}` },
    { t: `1 minute changed character ${dn ? 'down' : 'up'}`, s: `${hhmm(l.time + 60000)} · a 1 minute candle closed ${dn ? 'below' : 'above'} ${f(l.brokenSwing)}` },
  ];
}
const NEXT = (l: LookNow) => `Find your 1 minute order block and decide your entry. Keep the stop at ${f(l.w.stop)} (the 15 minute stop).`;
const FOOT = 'Alert only, nothing has been ordered. Your own analysis decides the entry.';

export function lookNowText(l: LookNow): string {
  const a = alertOf(l);
  const before = a ? a.message.replace(/^EMAIL 2 OF 2 — ENTRY REACHED/, 'EMAIL 3 OF 3 — THE 15 MINUTE TRADE FROM [2/2]') + '\n\n──────────\n\n' : '';
  return before + `[3/3] ${l.w.symbol} ${sideWord(l).toUpperCase()}: 1 minute confirmation\n\n` +
    steps(l).map(s => `✓ ${s.t}${s.s ? ` (${s.s})` : ''}`).join('\n') +
    `\n\nWhat to do now: ${NEXT(l)}\n\n` +
    `Price now: ${f(l.price)}\nStop (15 minute, unchanged): ${f(l.w.stop)}\n` +
    `Targets if you enter at ${f(l.price)}: ${lookTargets(l).map(t => `${t.rr}:1 ${f(t.price)}`).join(' · ')}\n` +
    (l.size ? `Lot size for $${l.size.risk.toFixed(0)} risk at that entry: ${sizeShort(l.size)}\n` : '') +
    `Entering at a different price? Each target = your entry ${isSell(l) ? '−' : '+'} (distance to the stop × the ratio).\n\n${FOOT}`;
}

/** The 1 minute part. Added under the [2/2] content to make the [3/3]. */
export function lookSectionHtml(l: LookNow, standalone = false): string {
  const dn = isSell(l);
  const tick = (s: { t: string; s: string }) => `<tr>
      <td style="width:28px;padding:7px 0;vertical-align:top;"><span style="display:inline-block;width:20px;height:20px;line-height:20px;text-align:center;border-radius:10px;background:#10b981;color:#04130d;font-size:13px;font-weight:900;">&#10003;</span></td>
      <td style="padding:7px 0;color:#fff;font-size:15px;font-weight:600;">${esc(s.t)}${s.s ? `<div style="font-size:12.5px;font-weight:400;color:#94a3b8;margin-top:2px;">${esc(s.s)}</div>` : ''}</td></tr>`;
  const p = l.size;
  return `<div style="margin-top:22px;padding:16px;border:2px solid #0d9488;border-radius:10px;background:rgba(13,148,136,0.06);">
    ${standalone ? '' : '<div style="display:inline-block;font-size:12px;font-weight:800;letter-spacing:1px;text-transform:uppercase;color:#fff;background:#0d9488;padding:4px 10px;border-radius:5px;margin-bottom:8px;">New · 1 minute confirmation</div>'}
    <table style="width:100%;border-collapse:collapse;">${steps(l).map(tick).join('')}</table>

    <div style="margin:14px 0;padding:14px;background:rgba(245,158,11,0.1);border:1px solid rgba(245,158,11,0.45);border-radius:8px;">
      <div style="font-size:13px;font-weight:800;color:#fbbf24;margin-bottom:4px;">What to do now</div>
      <div style="font-size:15px;line-height:1.5;color:#fde68a;">${esc(NEXT(l))}</div>
    </div>

    <table style="width:100%;border-collapse:collapse;font-size:14px;color:#e2e8f0;">
      ${row('Price now (1 minute)', f(l.price), '#f59e0b', true)}
      ${row('Stop loss (15 minute, unchanged)', f(l.w.stop), '#ef4444', true)}
      ${p ? row(`Lot size for $${p.risk.toFixed(0)} risk at price now`, sizeShort(p), p.belowMin ? '#f59e0b' : '#60a5fa', true, true) : ''}
    </table>

    <div style="margin-top:12px;padding:12px 14px;background:#111827;border:1px solid #1e2d45;border-radius:8px;">
      <div style="font-size:13px;color:#94a3b8;margin-bottom:6px;">Targets if you enter at the price now (${f(l.price)})</div>
      <table style="width:100%;border-collapse:collapse;font-size:14px;">${lookTargets(l).map(t =>
        `<tr><td style="padding:4px 0;color:#94a3b8;">${t.rr}:1</td><td style="padding:4px 0;text-align:right;font-weight:bold;color:#10b981;">${f(t.price)}</td></tr>`).join('')}</table>
      <div style="font-size:12px;color:#94a3b8;margin-top:8px;line-height:1.5;">Entering at your own price? Each target = your entry ${dn ? 'minus' : 'plus'} (distance to the stop × the ratio). Entering closer to the stop makes the trade cheaper.</div>
    </div>
    <div style="margin-top:14px;">${button(derivChartUrl(l.w.symbol, '1m').replace('&', '&amp;'), 'Open Deriv chart (1 minute)', '#0d9488')}</div>
  </div>`;
}

/** The [3/3] email: the [2/2] content with the 1 minute section added. Falls back to the 1 minute part alone for watches saved before this existed. */
export function renderLookNowHtml(l: LookNow, dashboardUrl: string, sentAt = Date.now()): string {
  const a = alertOf(l);
  if (a) return renderStructureAlertHtml(a, null, dashboardUrl, sentAt, false, lookSectionHtml(l));
  const dn = isSell(l);
  return `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:600px;margin:auto;background:#0a0e1a;padding:24px;border-radius:12px;">
    <div style="border-bottom:2px solid #1e2d45;padding-bottom:14px;">
      <div style="display:inline-block;font-size:12px;font-weight:800;letter-spacing:1px;text-transform:uppercase;color:#fff;background:#0d9488;padding:4px 10px;border-radius:5px;margin-bottom:10px;">3/3 · 1 minute confirmation</div>
      <table style="width:100%;border-collapse:collapse;"><tr>
        <td style="padding:0;"><h2 style="color:#fff;margin:0;font-size:22px;">${esc(l.w.symbol)}</h2></td>
        <td style="padding:0;text-align:right;"><span style="font-size:13px;font-weight:800;color:${dn ? '#ef4444' : '#10b981'};background:rgba(255,255,255,0.06);padding:5px 12px;border-radius:6px;letter-spacing:1px;">${dn ? '▼ SELL' : '▲ BUY'}</span></td>
      </tr></table>
    </div>
    ${lookSectionHtml(l, true)}
    <div style="margin-top:18px;">
      ${button(mt5PageUrl(dashboardUrl), 'Open MT5', '#10b981', '#04130d')}
      ${button(journalUrl(dashboardUrl, l.w.setupId), 'I took this trade', '#0a0e1a', '#e2e8f0', '#475569')}
    </div>
    <p style="font-size:11px;color:#64748b;text-align:center;margin-top:18px;line-height:1.6;">
      ${FOOT}<br>AI Trend Assistant · sent ${utc(sentAt)} · <a href="${dashboardUrl}" style="color:#3b82f6;">Open dashboard</a> · not financial advice
    </p>
  </div>`;
}

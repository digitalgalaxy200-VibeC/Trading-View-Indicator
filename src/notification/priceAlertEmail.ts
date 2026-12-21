import { PriceAlertRow } from '../db/priceAlertRepository';
import { derivChartUrl, mt5PageUrl } from '../utils/links';
import { priceFmt } from '../utils/positionSize';
import { button, esc, row, utc } from './structureEmailTemplate';

const word = (t?: string) => (t === 'bullish' ? 'up' : t === 'bearish' ? 'down' : 'not clear');
export interface AlertTrends { h1?: string; m15?: string }

export const priceAlertSubject = (a: PriceAlertRow) =>
  `Price alert: ${a.symbol} ${a.side === 'up' ? 'rose' : 'fell'} to ${priceFmt(a.price)}`;

export function priceAlertText(a: PriceAlertRow, t: AlertTrends): string {
  return `${a.symbol} ${a.side === 'up' ? 'rose' : 'fell'} to your price ${priceFmt(a.price)} at ${utc(a.hit_at!)}.\n` +
    (a.note ? `\nYour note: ${a.note}\n` : '') +
    `\n1h direction: ${word(t.h1)}\n15m direction: ${word(t.m15)}\n\n` +
    `This is a price you chose, not a trade idea from the app. The alert is now off.`;
}

export function renderPriceAlertHtml(a: PriceAlertRow, t: AlertTrends, dashboardUrl: string): string {
  return `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:600px;margin:auto;background:#0a0e1a;padding:24px;border-radius:12px;">
    <div style="display:inline-block;background:#f59e0b;color:#1a1203;font-size:13px;font-weight:bold;padding:5px 10px;border-radius:5px;">Your price alert</div>
    <h2 style="color:#fff;margin:12px 0 16px;font-size:21px;line-height:1.3;">${esc(a.symbol)} ${a.side === 'up' ? 'rose' : 'fell'} to ${priceFmt(a.price)}</h2>
    ${a.note ? `<div style="padding:12px 14px;margin-bottom:14px;background:#111827;border:1px solid #1e2d45;border-radius:8px;font-size:14px;color:#e2e8f0;white-space:pre-wrap;"><b>Your note:</b> ${esc(a.note)}</div>` : ''}
    <table style="width:100%;border-collapse:collapse;font-size:14px;color:#e2e8f0;">
      ${row('Your price', priceFmt(a.price), '#f59e0b', true)}
      ${row('Reached at', utc(a.hit_at!))}
      ${row('1h direction', word(t.h1))}
      ${row('15m direction', word(t.m15), '#fff', false, true)}
    </table>
    <div style="margin-top:18px;">
      ${button(derivChartUrl(a.symbol).replace('&', '&amp;'), 'Open Deriv chart', '#3b82f6')}
      ${button(mt5PageUrl(dashboardUrl), 'Open MT5', '#10b981', '#04130d')}
      ${button(`${dashboardUrl.replace(/\/+$/, '')}/?alerts=1`, 'Set another price alert', '#0a0e1a', '#e2e8f0', '#475569')}
    </div>
    <p style="margin:12px 0 0;font-size:13px;line-height:1.6;color:#94a3b8;">This is a price you chose, not a trade idea from the app. The alert is now off.</p>
  </div>`;
}

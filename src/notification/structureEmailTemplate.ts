import { StructureAlert, ZONE_REMINDER } from './structureAlertBuilder';
import { derivChartUrl, mt5PageUrl, journalUrl } from '../utils/links';
import { CHECKS } from '../engine/checklistHints';
import { priceFmt, lotFmt } from '../utils/positionSize';

// HTML for the two alert emails. Pure function (no settings, no sending) so it
// can also be rendered for previews.

const f = priceFmt;
function sizeRows(alert: StructureAlert): string[] {
  const p = alert.size;
  if (!p) return [];
  if (p.belowMin) return [
    row(`Lot size ($${p.risk.toFixed(2)} risk)`, `Not possible at $${p.risk.toFixed(2)}`, '#f59e0b', true),
    row('Why', `Smallest lot here is ${lotFmt(p, p.minLot)}: ${f(p.distance)} (entry to stop) × ${lotFmt(p, p.minLot)} = $${p.minRisk.toFixed(2)}`),
    row('Lowest risk on this trade', `$${p.minRisk.toFixed(2)} at ${lotFmt(p, p.minLot)} lots`, '#f59e0b'),
  ];
  return [
    row(`Lot size ($${p.risk.toFixed(2)} risk)`, `${lotFmt(p)} lots`, '#60a5fa', true),
    row('How it is worked out', `Entry to stop ${f(p.distance)} × ${lotFmt(p)} lots = $${p.riskAtLots.toFixed(2)}`),
    row('Smallest lot on this pair', `${lotFmt(p, p.minLot)} (check in MT5)`),
  ];
}
export const utc = (t: number) => new Date(t).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
export const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

export function row(label: string, value: string, color = '#fff', big = false, last = false): string {
  return `<tr${last ? '' : ' style="border-bottom:1px solid #1e2d45;"'}>
    <td style="padding:10px 4px;color:#94a3b8;">${label}</td>
    <td style="padding:10px 4px;text-align:right;font-weight:bold;color:${color};${big ? 'font-size:17px;' : ''}">${value}</td>
  </tr>`;
}

export function button(href: string, label: string, bg: string, color = '#fff', border = bg): string {
  return `<a href="${href}" style="display:block;background:${bg};border:1px solid ${border};color:${color};text-align:center;text-decoration:none;padding:13px 10px;border-radius:8px;font-weight:bold;font-size:15px;margin-bottom:10px;">${label}</a>`;
}

/** The trader's own checks, with what the app sees beside each. Emails can't save ticks: that happens in the journal. */
function checklist(alert: StructureAlert): string {
  return `<div style="margin-top:18px;padding:14px;background:#111827;border:1px solid #1e2d45;border-radius:8px;">
      <div style="font-size:14px;font-weight:bold;color:#fff;margin-bottom:6px;">Your checklist</div>
      <table style="width:100%;border-collapse:collapse;font-size:14px;color:#e2e8f0;">${CHECKS.map(c => {
        const h = alert.hints?.find(x => x.id === c.id);
        const word = !h || h.ok === null ? '' : h.ok ? '<span style="color:#10b981;font-weight:bold;">Yes.</span> ' : '<span style="color:#f59e0b;font-weight:bold;">No.</span> ';
        return `<tr><td style="width:26px;padding:8px 0;vertical-align:top;font-size:17px;line-height:1.2;color:#94a3b8;">&#9744;</td>
          <td style="padding:8px 0;">${c.label}${h ? `<div style="font-size:12px;color:#94a3b8;margin-top:2px;">App: ${word}${esc(h.text)}</div>` : ''}</td></tr>`;
      }).join('')}</table>
    </div>`;
}

/** addOn: the 1 minute section. When given, this becomes the "[3/3]" email: everything from [2/2], then the add-on. */
export function renderStructureAlertHtml(alert: StructureAlert, commentary: string | null, dashboardUrl: string, sentAt = Date.now(), lookNow = false, addOn?: string): string {
  const bull = alert.direction === 'bullish';
  const isEntry = alert.kind === 'entry';
  const dirColor = bull ? '#10b981' : '#ef4444';
  const side = bull ? '▲ BUY' : '▼ SELL';
  const hl = bull ? 'high' : 'low';
  const tf = alert.timeframe || '15m';

  const banner = addOn
    ? { text: '3/3 · 1 minute confirmation', sub: 'The 15 minute trade from [2/2] first, then the 1 minute confirmation underneath', color: '#0d9488' }
    : isEntry
    ? { text: '2/2 · Entry reached', sub: `Price is at the 70% level`, color: '#8b5cf6' }
    : { text: '1/2 · Get ready', sub: `First email for this setup · ${tf} break confirmed · waiting for the 70% pullback`, color: '#3b82f6' };

  const rows = isEntry
    ? [
        row('Final entry (70%)', f(alert.entry), '#f59e0b', true),
        row('Stop', f(alert.stop), '#ef4444', true),
        row('Target 1:1', f(alert.target), '#10b981', true),
        row('Target 2:1', f(alert.target2), '#10b981', true),
        ...(alert.target3 !== undefined ? [row('Target 2.5:1', f(alert.target3), '#10b981', true)] : []),
        ...sizeRows(alert),
        ...(alert.htfTrend ? [row('1h trend', alert.htfTrend)] : []),
        row('Reached at', `${f(alert.reachedPrice!)} · ${utc(alert.reachedTime!)}`),
        row('Move measured (final)', `${f(alert.startPrice)} → ${f(alert.extremePrice)}`),
        row('Swing level broken', `${f(alert.bosPrice)} · candle ${utc(alert.bosTime)}`, '#fff', false, true),
      ]
    : [
        row('Planned entry (70%)', f(alert.entry), '#f59e0b', true),
        row('Stop', f(alert.stop), '#ef4444', true),
        row('Target 1:1', f(alert.target), '#10b981', true),
        row('Target 2:1', f(alert.target2), '#10b981', true),
        ...(alert.target3 !== undefined ? [row('Target 2.5:1', f(alert.target3), '#10b981', true)] : []),
        ...sizeRows(alert),
        ...(alert.htfTrend ? [row('1h trend', alert.htfTrend)] : []),
        row('Swing level broken', f(alert.bosPrice)),
        row(`Break candle (${tf}, open time)`, utc(alert.bosTime)),
        row(`Move so far`, `${f(alert.startPrice)} → ${f(alert.extremePrice)}`, '#fff', false, true),
      ];

  const note = isEntry
    ? `These are the final levels. Nothing has been ordered: check the chart and decide yourself.` +
      (lookNow && !addOn ? ` The app now watches the 1 minute chart: if it changes character ${bull ? 'up' : 'down'} before the stop, you'll get a <b>[3/3] 1 minute confirmation</b> email.` : '')
    : `Planned levels move while price keeps making a new ${hl}. You'll get an <b>Entry reached</b> email with the final levels. ` +
      `Cancelled if a ${tf} candle closes ${bull ? 'below' : 'above'} ${f(alert.startPrice)} first, or a newer break replaces it.`;

  const commentaryHtml = commentary
    ? `<div style="margin-top:12px;padding:12px;background:rgba(139,92,246,0.08);border:1px solid rgba(139,92,246,0.3);border-radius:8px;font-size:13px;color:#c4b5fd;">
         <span style="font-weight:bold;color:#8b5cf6;">AI note:</span> ${esc(commentary)}
       </div>`
    : '';

  return `
  <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:600px;margin:auto;background:#0a0e1a;padding:24px;border-radius:12px;">
    <div style="border-bottom:2px solid #1e2d45;padding-bottom:14px;margin-bottom:16px;">
      <div style="display:inline-block;font-size:12px;font-weight:800;letter-spacing:1px;text-transform:uppercase;color:#fff;background:${banner.color};padding:4px 10px;border-radius:5px;margin-bottom:8px;">${banner.text}</div>
      <div style="font-size:12px;color:#94a3b8;margin-bottom:8px;">${banner.sub}</div>
      ${isEntry && alert.noReadyEmail ? `<div style="font-size:12px;color:#fbbf24;background:rgba(245,158,11,0.1);border:1px solid rgba(245,158,11,0.35);border-radius:6px;padding:8px 10px;margin-bottom:10px;">No "Get ready" email was sent for this setup: it was found while the app was starting up.</div>` : ''}
      <table style="width:100%;border-collapse:collapse;"><tr>
        <td style="padding:0;"><h2 style="color:#fff;margin:0;font-size:22px;">${esc(alert.symbol)} · ${tf}</h2></td>
        <td style="padding:0;text-align:right;"><span style="font-size:13px;font-weight:800;color:${dirColor};background:rgba(255,255,255,0.06);padding:5px 12px;border-radius:6px;letter-spacing:1px;">${side}</span></td>
      </tr></table>
    </div>

    <table style="width:100%;border-collapse:collapse;font-size:14px;color:#e2e8f0;">
      ${rows.join('')}
    </table>

    ${isEntry ? checklist(alert) : `<div style="margin-top:18px;padding:12px;background:rgba(245,158,11,0.1);border:1px solid rgba(245,158,11,0.4);border-radius:8px;font-size:14px;font-weight:bold;color:#fbbf24;">
      ${ZONE_REMINDER}
    </div>`}

    ${addOn ?? ''}

    <div style="margin-top:18px;">
      ${button(derivChartUrl(alert.symbol, tf).replace('&', '&amp;'), addOn ? `Open Deriv chart (${tf === '15m' ? '15 minute' : tf})` : 'Open Deriv chart', '#3b82f6')}
      ${button(mt5PageUrl(dashboardUrl), 'Open MT5', '#10b981', '#04130d')}
      ${isEntry && alert.setupId ? button(journalUrl(dashboardUrl, alert.setupId), 'I took this trade', '#0a0e1a', '#e2e8f0', '#475569') : ''}
    </div>

    <div style="margin-top:12px;padding:12px;background:#111827;border-radius:8px;font-size:13px;color:#94a3b8;line-height:1.6;">
      ${note}
    </div>

    ${commentaryHtml}

    <p style="font-size:11px;color:#64748b;text-align:center;margin-top:22px;">
      AI Trend Assistant · sent ${utc(sentAt)}<br>
      <a href="${dashboardUrl}" style="color:#3b82f6;">Open dashboard</a> &nbsp;|&nbsp; Alert only — nothing is ever ordered · not financial advice
    </p>
  </div>`;
}

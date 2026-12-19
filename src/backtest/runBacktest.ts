/**
 * Backtest of the strategy (15m by default, --tf 5m for 5-minute candles) on past Deriv data, using the SAME engine code
 * as the live system (strategyEngine.processHistoricalCandle → onPrice / onCandleClose).
 *
 *   npm run backtest -- [--symbol R_75] [--months 12] [--split 0.7] [--spread 0.025] [--tf 15m|5m] [--refresh] [--out report.html]
 *
 * Method (decided before looking at results):
 *  1. Download 15m candles (cached in data/backtest/).
 *  2. Split by time: the first 70% is "older" data, the last 30% "newer" (unseen).
 *  3. On older data only, try swing sizes 3, 5, 10, 20 × targets 1:1 and 2:1, with spread.
 *  4. Pick the combination with the highest average R among those with at least
 *     MIN_TRADES trades (ties: smaller max drawdown).
 *  5. Run that one combination ONCE on the newer data and report it as-is.
 *
 * A trade belongs to the period in which its entry was reached. The engine runs
 * over all candles in one pass so swings are warmed up at the split.
 * A candle touching both stop and target counts as a loss (engine rule).
 */
import fs from 'fs';
import path from 'path';
import WebSocket from 'ws';
import { Candle } from '../types';
import { createStrategyState, processHistoricalCandle, StrategyAction, StrategyParams, PaperTrade } from '../engine/strategyEngine';
import { computeStats, equityCurve, PaperStats, ClosedResult } from '../engine/paperStats';

const SWINGS = [3, 5, 10, 20];
const TARGETS: (1 | 2)[] = [1, 2];
const SPREADS_PCT = [0, 0.01, 0.025, 0.05];
const MIN_TRADES = 30;
const ENTRY_RETRACE = 0.7;
const STOP_BUFFER = 0.02;

// ── Args ──────────────────────────────────────────────────────────────────
const args = process.argv.slice(2);
const arg = (name: string, def: string) => { const i = args.indexOf(`--${name}`); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : def; };
const SYMBOL = arg('symbol', 'R_75');
const MONTHS = parseFloat(arg('months', '12'));
const SPLIT = parseFloat(arg('split', '0.7'));
const SPREAD_PCT = parseFloat(arg('spread', '0.025'));
const REFRESH = args.includes('--refresh');
const TF = arg('tf', '15m');
if (TF !== '5m' && TF !== '15m') throw new Error('--tf must be 5m or 15m');
const GRAN = TF === '5m' ? 300 : 900;
const TF_MS = GRAN * 1000;
const OUT = arg('out', path.join('data', 'backtest', `report-${SYMBOL}${TF === '15m' ? '' : '-' + TF}.html`));
const WS_URL = process.env.DERIV_WS_URL || 'wss://api.derivws.com/trading/v1/options/ws/public';

// ── Data ──────────────────────────────────────────────────────────────────
function request(ws: WebSocket, req: object): Promise<any> {
  return new Promise((resolve, reject) => {
    const onMsg = (d: WebSocket.Data) => {
      const m = JSON.parse(d.toString());
      if (m.msg_type !== 'candles' && !m.error) return;
      ws.off('message', onMsg);
      m.error ? reject(new Error(m.error.message)) : resolve(m);
    };
    ws.on('message', onMsg);
    ws.send(JSON.stringify(req));
  });
}

async function download(symbol: string, months: number): Promise<Candle[]> {
  const ws = new WebSocket(WS_URL);
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  const fromEpoch = Math.floor(Date.now() / 1000 - months * 30.44 * 86400);
  const byTime = new Map<number, Candle>();
  let end: number | 'latest' = 'latest';
  for (let page = 0; page < 100; page++) {
    // Deriv returns up to ~2000 candles per request and rate-limits history requests:
    // wait between pages, and back off and retry when limited.
    let m: any;
    for (let attempt = 0; ; attempt++) {
      try {
        m = await request(ws, { ticks_history: symbol, style: 'candles', granularity: GRAN, count: 5000, end });
        break;
      } catch (e: any) {
        if (!/rate limit/i.test(e.message) || attempt >= 8) throw e;
        const wait = 15000 * (attempt + 1);
        process.stdout.write(`\n  rate limited by Deriv, waiting ${wait / 1000}s...\n`);
        await new Promise(r => setTimeout(r, wait));
      }
    }
    await new Promise(r => setTimeout(r, 1500));
    const cs: any[] = m.candles || [];
    if (!cs.length) break;
    for (const c of cs) byTime.set(c.epoch * 1000, { symbol, timeframe: TF, time: c.epoch * 1000, open: +c.open, high: +c.high, low: +c.low, close: +c.close });
    const first = cs[0].epoch;
    process.stdout.write(`  downloaded back to ${new Date(first * 1000).toISOString().slice(0, 10)} (${byTime.size} candles)\r`);
    if (first <= fromEpoch || cs.length < 2) break;
    end = first - 1;
  }
  ws.close();
  console.log('');
  const all = [...byTime.values()].sort((a, b) => a.time - b.time).filter(c => c.time >= fromEpoch * 1000);
  all.pop(); // last candle is still forming
  return all;
}

async function loadCandles(): Promise<Candle[]> {
  const dir = path.join('data', 'backtest');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${SYMBOL}-${TF}-${MONTHS}m.json`);
  if (!REFRESH && fs.existsSync(file)) {
    console.log(`Using cached candles: ${file} (add --refresh to download again)`);
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  }
  console.log(`Downloading ${MONTHS} months of ${SYMBOL} ${TF} candles from Deriv...`);
  const candles = await download(SYMBOL, MONTHS);
  fs.writeFileSync(file, JSON.stringify(candles));
  return candles;
}

// ── Run ───────────────────────────────────────────────────────────────────
interface RunResult {
  swing: number;
  spreadPct: number;
  trades: PaperTrade[];   // closed or open, with entry/result
  setups: number;
  cancelled: number;
}

function run(candles: Candle[], swing: number, spreadPct: number): RunResult {
  const p: StrategyParams = { swingSize: swing, entryRetrace: ENTRY_RETRACE, stopBuffer: STOP_BUFFER, spread: spreadPct / 100 };
  const s = createStrategyState(SYMBOL);
  const trades = new Map<string, PaperTrade>();
  let setups = 0, cancelled = 0;
  for (const c of candles) {
    const acts: StrategyAction[] = processHistoricalCandle(s, c, p);
    for (const a of acts) {
      if (a.kind === 'SETUP_READY') setups++;
      else if (a.kind === 'SETUP_CANCELLED') cancelled++;
      else if (a.kind === 'ENTRY_REACHED') trades.set(a.trade.setupId, a.trade);
    }
  }
  return { swing, spreadPct, trades: [...trades.values()], setups, cancelled };
}

function results(trades: PaperTrade[], target: 1 | 2, from: number, to: number): ClosedResult[] {
  return trades
    .filter(t => t.entryTime >= from && t.entryTime < to)
    .map(t => ({ result: target === 1 ? t.result1 : t.result2, closedTime: (target === 1 ? t.closedTime1 : t.closedTime2) ?? 0 }))
    .filter((r): r is ClosedResult => r.result !== 'open');
}

// ── Report ────────────────────────────────────────────────────────────────
const d10 = (t: number) => new Date(t).toISOString().slice(0, 10);
const t16 = (t: number) => new Date(t).toISOString().replace('T', ' ').slice(0, 16);
const pct = (x: number) => (x * 100).toFixed(1) + '%';
const sR = (x: number) => (x >= 0 ? '+' : '') + x.toFixed(2) + 'R';

function line(label: string, st: PaperStats) {
  return `${label.padEnd(26)} trades ${String(st.trades).padStart(4)} | win ${pct(st.winRate).padStart(6)} | avg ${sR(st.avgR).padStart(7)} | total ${sR(st.totalR).padStart(8)} | max DD ${st.maxDrawdownR.toFixed(1).padStart(5)}R | worst streak ${st.longestLosingStreak}`;
}

async function main() {
  const candles = await loadCandles();
  if (candles.length < 1000) throw new Error(`Only ${candles.length} candles: not enough to test.`);
  const t0 = candles[0].time, tEnd = candles[candles.length - 1].time + TF_MS;
  const tSplit = candles[Math.floor(candles.length * SPLIT)].time;
  console.log(`\n${SYMBOL} ${TF}: ${candles.length} candles, ${d10(t0)} → ${d10(tEnd)}`);
  console.log(`Older (choose):  ${d10(t0)} → ${d10(tSplit)}   Newer (check once): ${d10(tSplit)} → ${d10(tEnd)}`);
  console.log(`Entry ${ENTRY_RETRACE * 100}% · stop buffer ${STOP_BUFFER * 100}% of move · spread ${SPREAD_PCT}% of price · stop+target in one candle = loss\n`);

  // 1) Grid on older data
  const runs = new Map<number, RunResult>();
  for (const sw of SWINGS) runs.set(sw, run(candles, sw, SPREAD_PCT));
  const grid: { swing: number; target: 1 | 2; st: PaperStats }[] = [];
  console.log('OLDER DATA — all combinations');
  for (const sw of SWINGS) for (const tg of TARGETS) {
    const st = computeStats(results(runs.get(sw)!.trades, tg, t0, tSplit), tg);
    grid.push({ swing: sw, target: tg, st });
    console.log(line(`swing ${sw}, target ${tg}:1`, st));
  }

  // 2) Choose
  const eligible = grid.filter(g => g.st.trades >= MIN_TRADES);
  const pool = eligible.length ? eligible : grid;
  const best = [...pool].sort((a, b) => b.st.avgR - a.st.avgR || a.st.maxDrawdownR - b.st.maxDrawdownR)[0];
  console.log(`\nCHOSEN on older data: swing ${best.swing}, target ${best.target}:1` + (eligible.length ? '' : `  (no combination had ${MIN_TRADES}+ trades)`));

  // 3) Check once on newer data
  const chosenRun = runs.get(best.swing)!;
  const newer = computeStats(results(chosenRun.trades, best.target, tSplit, tEnd), best.target);
  console.log('\nNEWER DATA — chosen combination only');
  console.log(line(`swing ${best.swing}, target ${best.target}:1`, newer));

  // 4) Spread sensitivity for the chosen combination (older data)
  console.log('\nSPREAD SENSITIVITY — chosen combination, older data');
  const sens: { spread: number; st: PaperStats }[] = [];
  for (const sp of SPREADS_PCT) {
    const r = sp === SPREAD_PCT ? chosenRun : run(candles, best.swing, sp);
    const st = computeStats(results(r.trades, best.target, t0, tSplit), best.target);
    sens.push({ spread: sp, st });
    console.log(line(`spread ${sp}%`, st));
  }

  // 5) Report file
  const chosenTrades = chosenRun.trades
    .filter(t => (best.target === 1 ? t.result1 : t.result2) !== 'open')
    .sort((a, b) => a.entryTime - b.entryTime);
  const curve = equityCurve(results(chosenRun.trades, best.target, t0, tEnd), best.target);
  const html = renderReport({ candles: candles.length, t0, tSplit, tEnd, grid, best, newer, sens, chosenTrades, curve, setups: chosenRun });
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, html);
  console.log(`\nReport: ${path.resolve(OUT)}`);
}

function renderReport(r: any): string {
  const { grid, best, newer, sens, chosenTrades, curve, t0, tSplit, tEnd } = r;
  const tg = best.target as 1 | 2;
  const row = (cells: string[], bold = false) => `<tr${bold ? ' class="chosen"' : ''}>${cells.map(c => `<td>${c}</td>`).join('')}</tr>`;
  const statCells = (st: PaperStats) => [String(st.trades), pct(st.winRate), sR(st.avgR), sR(st.totalR), st.maxDrawdownR.toFixed(1) + 'R', String(st.longestLosingStreak)];
  const head = `<tr><th>Trades</th><th>Win rate</th><th>Avg R</th><th>Total R</th><th>Max drawdown</th><th>Worst losing streak</th></tr>`;

  // Equity curve SVG
  const W = 900, H = 260, PL = 50, PR = 16, PT = 16, PB = 28;
  const pts = [{ time: t0, r: 0 }, ...curve];
  const minR = Math.min(0, ...pts.map((p: any) => p.r)), maxR = Math.max(0, ...pts.map((p: any) => p.r));
  const X = (t: number) => PL + (t - t0) / (tEnd - t0) * (W - PL - PR);
  const Y = (v: number) => PT + (maxR - v) / ((maxR - minR) || 1) * (H - PT - PB);
  const dPath = pts.map((p: any, i: number) => `${i ? 'L' : 'M'}${X(p.time).toFixed(1)},${Y(p.r).toFixed(1)}`).join(' ');
  const yTicks: number[] = []; const stp = Math.max(1, Math.ceil((maxR - minR) / 6));
  for (let v = Math.ceil(minR / stp) * stp; v <= maxR; v += stp) yTicks.push(v);
  const svg = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Cumulative R over time">
    <rect x="${X(tSplit)}" y="${PT}" width="${X(tEnd) - X(tSplit)}" height="${H - PT - PB}" fill="var(--shade)"/>
    ${yTicks.map(v => `<line x1="${PL}" x2="${W - PR}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--grid)"/><text x="${PL - 6}" y="${Y(v) + 4}" text-anchor="end">${v}R</text>`).join('')}
    <line x1="${PL}" x2="${W - PR}" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--axis)"/>
    <path d="${dPath}" fill="none" stroke="var(--series)" stroke-width="2" stroke-linejoin="round"/>
    <text x="${X(t0) + 4}" y="${H - 8}">${d10(t0)}</text>
    <text x="${X(tSplit) + 6}" y="${H - PB - 8}" style="font-weight:600">newer (unseen) data</text>
    <text x="${X(tSplit)}" y="${H - 8}" text-anchor="middle">${d10(tSplit)}</text>
    <text x="${W - PR}" y="${H - 8}" text-anchor="end">${d10(tEnd)}</text>
  </svg>`;

  const res = (t: PaperTrade) => tg === 1 ? t.result1 : t.result2;
  const tradeRows = chosenTrades.map((t: PaperTrade, i: number) => row([
    String(i + 1), t16(t.entryTime), t.entryTime >= tSplit ? 'newer' : 'older', t.direction === 'bullish' ? 'Buy' : 'Sell',
    t.entry.toFixed(2), t.stop.toFixed(2), (tg === 1 ? t.target1 : t.target2).toFixed(2),
    `<span class="${res(t)}">${res(t)}</span>`, res(t) === 'win' ? `+${tg}R` : '−1R',
  ])).join('');

  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${SYMBOL} ${TF} backtest</title>
<style>
:root{color-scheme:light;--bg:#fff;--fg:#191919;--muted:#666;--rule:#e2e2e2;--grid:#eee;--axis:#bbb;--series:#257de0;--shade:rgba(37,125,224,.07);--win:#008a17;--loss:#d63a3b;--chosen:rgba(37,125,224,.10)}
@media (prefers-color-scheme:dark){:root{color-scheme:dark;--bg:#191919;--fg:#efefef;--muted:#9c9c9c;--rule:#333;--grid:#2a2a2a;--axis:#555;--series:#338ced;--shade:rgba(51,140,237,.10);--win:#0aac23;--loss:#eb6263;--chosen:rgba(51,140,237,.16)}}
body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:980px;margin:0 auto;padding:24px}
h1{font-size:20px;margin:0 0 4px}h2{font-size:16px;margin:28px 0 8px}p{margin:6px 0}.muted{color:var(--muted)}
table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums;font-size:13px}th,td{text-align:left;padding:6px 10px;border-bottom:1px solid var(--rule)}th{color:var(--muted);font-weight:600}
tr.chosen td{background:var(--chosen);font-weight:600}.win{color:var(--win);font-weight:600}.loss{color:var(--loss);font-weight:600}
svg text{font:11px system-ui,sans-serif;fill:var(--muted)}.big{display:flex;gap:14px;flex-wrap:wrap}.card{border:1px solid var(--rule);border-radius:8px;padding:12px 16px;min-width:260px}
details{margin-top:8px}summary{cursor:pointer;color:var(--muted)}
</style></head><body><main>
<h1>${SYMBOL} · ${TF} strategy backtest</h1>
<p class="muted">${r.candles} real Deriv candles, ${d10(t0)} → ${d10(tEnd)}. Same strategy code as the live system. Entry 70% · stop ${STOP_BUFFER * 100}% of the move beyond the starting low/high · spread ${SPREAD_PCT}% of price (buys fill on the ask, exit on the bid) · a candle touching both stop and target counts as a loss. No slippage or commission.</p>

<h2>1 · Choose on older data (${d10(t0)} → ${d10(tSplit)})</h2>
<p class="muted">Rule fixed in advance: highest average R among combinations with at least ${MIN_TRADES} trades; ties go to the smaller drawdown.</p>
<table><tr><th>Swing size</th><th>Target</th>${head.replace('<tr>', '').replace('</tr>', '')}</tr>
${grid.map((g: any) => row([String(g.swing), `${g.target}:1`, ...statCells(g.st)], g === best)).join('')}</table>

<h2>2 · Check once on newer, unseen data (${d10(tSplit)} → ${d10(tEnd)})</h2>
<div class="big">
  <div class="card"><div class="muted">Older data (where it was chosen)</div><b>swing ${best.swing}, ${tg}:1</b><br>${best.st.trades} trades · win ${pct(best.st.winRate)} · avg ${sR(best.st.avgR)} · max DD ${best.st.maxDrawdownR.toFixed(1)}R</div>
  <div class="card"><div class="muted">Newer data (unseen)</div><b>swing ${best.swing}, ${tg}:1</b><br>${newer.trades} trades · win ${pct(newer.winRate)} · avg ${sR(newer.avgR)} · max DD ${newer.maxDrawdownR.toFixed(1)}R</div>
</div>
<h2>Cumulative R, chosen combination</h2>
${svg}
<p class="muted">Shaded area = newer data, not used for choosing.</p>

<h2>3 · Spread sensitivity (chosen combination, older data)</h2>
<table><tr><th>Spread</th>${head.replace('<tr>', '').replace('</tr>', '')}</tr>
${sens.map((x: any) => row([`${x.spread}% of price`, ...statCells(x.st)], x.spread === SPREAD_PCT)).join('')}</table>

<h2>4 · Every trade, chosen combination</h2>
<details><summary>${chosenTrades.length} trades</summary>
<table><tr><th>#</th><th>Entry reached (UTC)</th><th>Period</th><th>Side</th><th>Entry</th><th>Stop</th><th>Target ${tg}:1</th><th>Result</th><th>R</th></tr>${tradeRows}</table></details>
</main></body></html>`;
}

main().catch(e => { console.error(e); process.exit(1); });

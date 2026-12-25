import { config, isOnRailway, hasRailwayVolume, timeframeMs } from './config/env';
import { initializeDatabase } from './db/schema';
import { symbolRepository } from './db/symbolRepository';
import { eventRepository } from './db/eventRepository';
import { marketStateRepository } from './db/marketStateRepository';
import { DerivClient } from './api/derivClient';
import { CandleManager } from './engine/candleManager';
import { StrategyAction, StrategyParams, targetLabel } from './engine/strategyEngine';
import { setManagers, setStatusProvider } from './engine/pipelineState';
import { activityRepository } from './db/activityRepository';
import { AlertQueue } from './notification/alertQueue';
import { NotificationEngine } from './notification/notificationEngine';
import { buildSetupAlert, buildEntryAlert } from './notification/structureAlertBuilder';
import { generateSetupCommentary } from './api/deepseekClient';
import { startServer } from './server/app';
import { paperTradeRepository } from './db/paperTradeRepository';
import { positionSize, parseSymbolNumbers } from './utils/positionSize';
import { journalRepository } from './db/journalRepository';
import { checklistHints } from './engine/checklistHints';
import { PriceAlertWatcher } from './engine/priceAlertWatcher';
import { sendPriceAlertEmail } from './notification/emailDispatcher';
import { priceAlertSubject } from './notification/priceAlertEmail';
import { emailRepository } from './db/emailRepository';
import { LookNowManager } from './engine/lookNowManager';
import { sendLookNowEmail } from './notification/emailDispatcher';
import { lookNowSubject, LookNow } from './notification/lookNowEmail';
import { sendPush } from './notification/pushSender';
import { derivChartUrl } from './utils/links';

// Alerts only: nothing in this system places, modifies or closes trades.

const params: StrategyParams = {
  swingSize: config.pivotLength,
  entryRetrace: config.entryRetracePct / 100,
  stopBuffer: config.stopBufferPct / 100,
  spread: config.spreadPct / 100,
  htfFilter: config.htfFilter,
  htfMode: config.htfMode,
  htfSwing: config.htfSwing > 0 ? config.htfSwing : undefined,
};

console.log('============================================');
console.log(`🚀 ${config.timeframe} Continuation Engine starting (alerts only)`);
console.log(`Symbols: ${config.symbols.join(', ')}`);
console.log(`Swing size: ${params.swingSize} candles each side | Entry: ${config.entryRetracePct}% pullback | Stop buffer: ${config.stopBufferPct}% of move | Spread: ${config.spreadPct}% of price | 1h trend filter: ${config.htfFilter ? `ON, mode ${config.htfMode}${config.htfSwing > 0 ? `, 1h swing ${config.htfSwing}` : ''}` : 'off (tag only)'}`);
console.log(`Database: ${config.dbPath}`);
if (isOnRailway && !hasRailwayVolume && !process.env.DB_PATH) {
  console.warn('⚠️  No Railway volume attached: the database will be ERASED on every redeploy.');
  console.warn('    Fix: Railway → this service → Volumes → add a volume mounted at /data.');
}
console.log('============================================');

initializeDatabase();

const alertQueue = new AlertQueue();
const notificationEngine = new NotificationEngine(alertQueue);
notificationEngine.start();

const derivClient = new DerivClient();
const managers = new Map<string, CandleManager>();
for (const symbol of config.symbols) managers.set(symbol, new CandleManager(symbol, params));
setManagers(managers);
setStatusProvider(() => derivClient.getStatus());

// The trader's own price alerts. Kept apart from the strategy, and an error here must never stop it.
const priceAlerts = new PriceAlertWatcher(async a => {
  const st = managers.get(a.symbol)?.getState();
  void sendPush({ title: priceAlertSubject(a), body: a.note ? `Your note: ${a.note}` : 'A price you chose, not a trade idea from the app.', url: '/?alerts=1', tag: `pa-${a.id}` });
  const r = await sendPriceAlertEmail(a, { h1: st?.htfTrend, m15: st?.trend });
  console.log(`[${a.symbol}] Price alert ${a.price}: email ${r.success ? 'sent' : 'failed'}`);
  emailRepository.insert(1, priceAlertSubject(a), r.resendId || null, r.success ? 'sent' : 'failed');
  return r.success;
});
const safely = (fn: () => void) => { try { fn(); } catch (e: any) { console.error('Price alerts:', e.message); } };
setInterval(() => void priceAlerts.flush(), 60000);

const fmt = (n: number) => n.toFixed(Math.abs(n) < 100 ? 4 : 2);

// 1 minute "look now": after each [2/2], watch the 1m chart for a change of character in the
// same direction and email once. A prompt to look, not a trade signal. Errors never stop the strategy.
const lookNow = new LookNowManager({
  spread: params.spread ?? 0,
  fetch1m: (symbol, count) => derivClient.fetchCandles(symbol, 60, count)
    .then(cs => cs.map(c => ({ time: c.time, open: c.open, high: c.high, low: c.low, close: c.close }))),
  onChoch: async (w, ev) => {
    const l: LookNow = { w, time: ev.time, price: ev.close, brokenSwing: ev.brokenSwing, extreme: ev.extreme, size: sizeFor(w.symbol, ev.close, w.stop), h1Agrees: config.htfFilter };
    void sendPush({ title: `[3/3] ${side(w.direction)} ${w.symbol}: 1 minute confirmation`, body: `1 minute changed character at ${fmt(ev.close)}. 70% entry ${fmt(w.entry)}, stop ${fmt(w.stop)}. Find your 1 minute order block.`, url: derivChartUrl(w.symbol, '1m'), tag: `${w.setupId}-look` });
    let r: { success: boolean; resendId?: string } = { success: false };
    for (let i = 0; i < 3 && !r.success; i++) {
      if (i) await new Promise(res => setTimeout(res, 20000));
      r = await sendLookNowEmail(l);
    }
    console.log(`[${w.symbol}] LOOK NOW ${w.direction}: 1m changed character at ${fmt(ev.close)} (email ${r.success ? 'sent' : 'failed'})`);
    emailRepository.insert(1, lookNowSubject(l), r.resendId || null, r.success ? 'sent' : 'failed');
    record(ev.time + 60000, w.symbol, 'look', w.direction, ev.close, `[3/3] ${side(w.direction)}: 1 minute changed character at ${fmt(ev.close)} (70% entry ${fmt(w.entry)}, stop ${fmt(w.stop)})`);
    return r.success;
  },
  onEnd: (w, ev, status) => console.log(`[${w.symbol}] Look now watch ended: ${status === 'stopped' ? '15m stop hit before any 1m change of character' : status === 'missed' ? 'changed character while the app was offline (no email)' : 'no change of character within 24h'}`),
});
const safeLook = (fn: () => void) => { try { fn(); } catch (e: any) { console.error('Look now:', e.message); } };
const lotRules = { steps: parseSymbolNumbers(config.lotSteps), minLots: parseSymbolNumbers(config.minLots) };
const sizeFor = (symbol: string, entry: number, stop: number) => positionSize(symbol, entry, stop, config.riskPerTrade, lotRules);
const side = (d: string) => (d === 'bullish' ? 'Buy' : 'Sell');

function record(time: number, symbol: string, kind: Parameters<typeof activityRepository.insert>[2], direction: string | null, price: number | null, text: string): void {
  try { activityRepository.insert(time, symbol, kind, direction, price, text); }
  catch (e: any) { console.error('Activity log failed:', e.message); }
}

function handleActions(symbol: string, actions: StrategyAction[]): void {
  const manager = managers.get(symbol)!;
  const results = new Map<string, { a: Extract<StrategyAction, { kind: 'TRADE_RESULT' }>; labels: string[] }>();
  for (const a of actions) {
    switch (a.kind) {
      case 'SWING':
        break;

      case 'BREAK':
        console.log(`[${symbol}] ${a.direction} break${a.valid ? '' : ' (no setup)'}: ${a.reason}`);
        break;

      case 'SETUP_READY': {
        const s = a.setup;
        console.log(`[${symbol}] SETUP READY ${s.direction}: move ${fmt(s.startPrice)} → ${fmt(s.extremePrice)}, entry ${fmt(s.entry)}, stop ${fmt(s.stop)}, T1 ${fmt(s.target1)}, T2 ${fmt(s.target2)}`);
        logBreakToDb(symbol, a);
        record(s.breakTime + timeframeMs, symbol, 'ready', s.direction, s.entry, `${side(s.direction)} setup: planned entry ${fmt(s.entry)}, stop ${fmt(s.stop)}, targets ${fmt(s.target1)} / ${fmt(s.target2)}`);
        if (!config.getReadyEmails) break; // only "[2/2] Entry reached" is emailed (GET_READY_EMAILS=off)
        const alert = buildSetupAlert(s, config.entryRetracePct, config.timeframe, sizeFor(symbol, s.entry, s.stop));
        // Email 1 "Get ready". The AI note has a 4s limit and never blocks the email.
        generateSetupCommentary(s.direction, manager.getState().candles.slice(-50))
          .then(commentary => { (alert as any).__commentary = commentary; })
          .catch(() => {})
          .finally(() => { alertQueue.pushStructureAlert(alert); notificationEngine.sendStructureAlertsNow(); });
        break;
      }

      case 'SETUP_HELD':
        console.log(`[${symbol}] Setup held (${a.setup.direction}): waiting for the 1h trend to agree (now ${a.setup.htfTrend})`);
        break;

      case 'SETUP_CANCELLED':
        if (a.setup.waitingHtf) { console.log(`[${symbol}] Held setup dropped (${a.setup.direction}): ${a.reason}`); break; } // never announced
        console.log(`[${symbol}] Setup cancelled (${a.setup.direction}, entry ${fmt(a.setup.entry)}): ${a.reason}`);
        record(a.time, symbol, 'cancelled', a.setup.direction, a.setup.entry, `${side(a.setup.direction)} setup cancelled: ${a.reason}`);
        break;

      case 'ENTRY_REACHED':
        console.log(`[${symbol}] ENTRY REACHED ${a.trade.direction} at ${fmt(a.price)}: entry ${fmt(a.trade.entry)}, stop ${fmt(a.trade.stop)}, T1 ${fmt(a.trade.target1)}, T2 ${fmt(a.trade.target2)}`);
        // Email 2 "Entry reached": sent straight away, no AI note (speed matters here)
        // If the "Get ready" email was never sent (setup found while the app was starting up), say so.
        const readySent = activityRepository.exists(symbol, 'ready', a.setup.breakTime + timeframeMs);
        // What the app sees for each item on the trader's own checklist. Hints must never hold up an alert.
        let hints: ReturnType<typeof checklistHints> = [];
        try {
          const st = manager.getState();
          hints = checklistHints(st.candles, st.trend, a.setup, params.htfSwing ?? params.swingSize);
        } catch (err: any) { console.error(`[${symbol}] Checklist hints failed: ${err.message}`); }
        const entryAlert = buildEntryAlert(a.setup, a.trade, a.price, a.time, config.entryRetracePct, config.timeframe, config.getReadyEmails && !readySent, sizeFor(symbol, a.trade.entry, a.trade.stop), hints);
        alertQueue.pushStructureAlert(entryAlert);
        notificationEngine.sendStructureAlertsNow();
        void sendPush({ title: `[2/2] ${side(a.trade.direction)} ${symbol}: entry reached`, body: `Entry ${fmt(a.trade.entry)} · stop ${fmt(a.trade.stop)}. Check the 1h and your 4 checks.${config.lookNowEmails ? ' Watching the 1 minute now.' : ''}`, url: `/?trade=${encodeURIComponent(a.trade.setupId)}`, tag: a.trade.setupId });
        paperTradeRepository.insert(a.trade);
        if (hints.length) journalRepository.saveHints(a.trade.setupId, hints);
        if (config.lookNowEmails) safeLook(() => {
          lookNow.start({ setupId: a.trade.setupId, symbol, direction: a.trade.direction, entry: a.trade.entry, stop: a.trade.stop, tapTime: a.time, alert: entryAlert })
            .catch(e => console.error('Look now:', e.message));
        });
        record(a.time, symbol, 'entry', a.trade.direction, a.price, `${side(a.trade.direction)} entry reached at ${fmt(a.price)}: stop ${fmt(a.trade.stop)}, targets ${fmt(a.trade.target1)} / ${fmt(a.trade.target2)}`);
        break;

      case 'TRADE_RESULT':
        if (!paperTradeRepository.exists(a.trade.setupId)) break; // never alerted: not a real paper trade
        console.log(`[${symbol}] Paper result ${targetLabel(a.target)}: ${a.result.toUpperCase()} at ${fmt(a.price)}`);
        paperTradeRepository.settle(a.trade.setupId, a.target, a.result, a.time);
        {
          // One activity line per trade/result/moment: a stop that closes several targets is one line.
          const key = `${a.trade.setupId}|${a.result}|${a.time}`;
          const g = results.get(key);
          if (g) g.labels.push(targetLabel(a.target));
          else results.set(key, { a, labels: [targetLabel(a.target)] });
        }
        break;
    }
  }
  for (const { a, labels } of results.values()) {
    record(a.time, symbol, a.result === 'win' ? 'win' : 'loss', a.trade.direction, a.price,
      `Paper ${side(a.trade.direction).toLowerCase()} ${labels.join(', ')}: ${a.result === 'win' ? 'target hit' : 'stopped out'} at ${fmt(a.price)}`);
  }
}

function logBreakToDb(symbol: string, a: Extract<StrategyAction, { kind: 'SETUP_READY' }>): void {
  const symbolId = symbolRepository.getId(symbol);
  if (!symbolId) return;
  const s = a.setup;
  const dir = s.direction === 'bullish' ? 'BULLISH' : 'BEARISH';
  marketStateRepository.upsert(symbolId, dir, s.brokenSwing.price, false);
  eventRepository.insert({
    symbol,
    event: s.direction === 'bullish' ? 'Bullish BOS' : 'Bearish BOS',
    direction: dir,
    price: s.brokenSwing.price,
    pivotLevel: s.startPrice,
    trendBefore: dir,
    trendAfter: dir,
    candleEpoch: s.breakTime / 1000,
  } as any, symbolId);
}

derivClient.onHistory((symbol, timeframe, candles) => {
  if (timeframe !== config.timeframe) return;
  const manager = managers.get(symbol);
  if (!manager) return;
  const { actions, silent } = manager.initializeHistory(candles);
  safely(() => priceAlerts.onCandles(symbol, candles));
  if (!silent) return handleActions(symbol, actions);
  // Startup replay: no emails. Only settle saved paper trades whose stop/target was hit while offline.
  for (const a of actions) {
    if (a.kind === 'TRADE_RESULT' && paperTradeRepository.exists(a.trade.setupId)) {
      paperTradeRepository.settle(a.trade.setupId, a.target, a.result, a.time);
    }
  }
  // The replay can rebuild trades whose entry was never emailed (e.g. before a restart or a
  // settings change). Keep only trades that were really alerted and saved; drop the rest.
  const state = manager.getState();
  const dropped = state.openTrades.filter(t => !paperTradeRepository.exists(t.setupId));
  if (dropped.length) {
    state.openTrades = state.openTrades.filter(t => paperTradeRepository.exists(t.setupId));
    console.log(`[${symbol}] Ignored ${dropped.length} trade(s) rebuilt from past candles (never alerted): ${dropped.map(t => `${t.direction} entry ${fmt(t.entry)}`).join(', ')}`);
  }
});

derivClient.onCandleClosed((symbol, timeframe, candle) => {
  if (timeframe !== config.timeframe) return;
  const manager = managers.get(symbol);
  if (manager) handleActions(symbol, manager.onCandleClosed(candle));
  safely(() => priceAlerts.onCandles(symbol, [candle]));
});

derivClient.onTick((symbol, price, time, candleTime) => {
  const manager = managers.get(symbol);
  if (manager) handleActions(symbol, manager.onTick(price, time, candleTime));
  safely(() => priceAlerts.onTick(symbol, price, time));
  safeLook(() => lookNow.onTick(symbol, price, time));
});

derivClient.connect();
startServer();
// Watches that were running before a restart (needs the Deriv connection; retries if not ready yet).
if (config.lookNowEmails) setTimeout(() => safeLook(() => lookNow.resume()), 10000);

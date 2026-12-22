import dotenv from 'dotenv';
import path from 'path';
dotenv.config();

// Every setting the code reads is listed here, and in the same order in .env.example.

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function optionalEnv(name: string, fallback: string): string {
  return process.env[name] || fallback;
}

function optionalInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = parseInt(raw, 10);
  if (!Number.isFinite(n) || n < 1) throw new Error(`${name} must be a whole number of 1 or more (got "${raw}")`);
  return n;
}

/** Candle timeframe: 15m (default) or 5m. Anything else falls back to 15m with a warning. */
function timeframeEnv(): '5m' | '15m' {
  const raw = (process.env.TIMEFRAME || '15m').trim().toLowerCase().replace(/^m(\d+)$/, '$1m').replace(/^(\d+)$/, '$1m').replace(/min(ute)?s?$/, 'm');
  if (raw === '5m' || raw === '15m') return raw;
  console.warn(`⚠️  TIMEFRAME="${process.env.TIMEFRAME}" is not 5m or 15m. Using 15m.`);
  return '15m';
}

function optionalNumber(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = parseFloat(raw);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${name} must be a number of 0 or more (got "${raw}")`);
  return n;
}

/**
 * Where the SQLite database lives.
 * 1. DB_PATH, if set.
 * 2. On Railway with a volume attached: <volume mount path>/assistant.db (survives redeploys).
 * 3. Otherwise ./data/assistant.db (fine locally; erased on every Railway redeploy).
 */
function resolveDbPath(): string {
  if (process.env.DB_PATH) return process.env.DB_PATH;
  if (process.env.RAILWAY_VOLUME_MOUNT_PATH) {
    return path.join(process.env.RAILWAY_VOLUME_MOUNT_PATH, 'assistant.db');
  }
  return './data/assistant.db';
}

export const isOnRailway = !!(process.env.RAILWAY_ENVIRONMENT_NAME || process.env.RAILWAY_PROJECT_ID);
export const hasRailwayVolume = !!process.env.RAILWAY_VOLUME_MOUNT_PATH;

export const config = {
  // ── Market data (Deriv) ──
  symbols: optionalEnv('SYMBOLS', 'R_75')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean),
  /** Deriv public market-data feed (no login needed). The old ws.binaryws.com / ws.derivws.com v3 address is shut down. */
  derivWsUrl: optionalEnv('DERIV_WS_URL', 'wss://api.derivws.com/trading/v1/options/ws/public'),
  /** Candle timeframe for the whole strategy: '15m' (default) or '5m'. */
  timeframe: timeframeEnv(),
  /** Candles on EACH side a swing high/low must beat. */
  pivotLength: optionalInt('PIVOT_LENGTH', 5),
  /** Entry = this % pullback of the move. */
  entryRetracePct: optionalNumber('ENTRY_RETRACE_PCT', 70),
  /** Stop sits this % of the move beyond the starting low/high ("just below"). */
  stopBufferPct: optionalNumber('STOP_BUFFER_PCT', 2),
  /** Spread as % of price, for paper results (buy fills on the ask, exits on the bid). Check yours in MT5. */
  spreadPct: optionalNumber('SPREAD_PCT', 0.025),
  /** 'on' = only start setups that agree with the 1h trend. Default 'off': every setup is tagged with the 1h trend, nothing is skipped. */
  htfFilter: optionalEnv('HTF_FILTER', 'on').trim().toLowerCase() !== 'off',
  /** How the 1h trend is used: 'hold' (15m setup first, held until the 1h agrees), 'strict' or 'early' (1h direction first). */
  htfMode: (['hold', 'strict', 'early'].includes(optionalEnv('HTF_MODE', 'hold').trim().toLowerCase()) ? optionalEnv('HTF_MODE', 'hold').trim().toLowerCase() : 'hold') as 'hold' | 'strict' | 'early',
  /** Swing size for the 1h trend, in 1h candles each side. Blank = same as PIVOT_LENGTH. */
  htfSwing: optionalNumber('HTF_SWING', 0),
  /** 'on' = also email "[1/2] Get ready" when a setup starts. Default 'off': only "[2/2] Entry reached" is emailed. */
  getReadyEmails: optionalEnv('GET_READY_EMAILS', 'off').trim().toLowerCase() === 'on',
  /** 'on' (default) = after each [2/2], watch the 1 minute chart and email "Look now" when it changes character. */
  lookNowEmails: optionalEnv('LOOK_NOW_EMAILS', 'on').trim().toLowerCase() !== 'off',
  /** $ risked per trade; the emails and dashboard show the lot size for it (entry to stop). */
  riskPerTrade: optionalNumber('RISK_PER_TRADE', 5),
  /** Lot step per symbol, e.g. "R_75:0.001,R_10:0.01". Unlisted symbols use the built-in table. Check yours in MT5. */
  lotSteps: optionalEnv('LOT_STEPS', ''),
  /** Minimum lot per symbol, e.g. "R_75:0.001,R_50:4". Unlisted symbols use the built-in table. Check yours in MT5. */
  minLots: optionalEnv('MIN_LOTS', ''),

  // ── DeepSeek (optional: one-sentence AI note in the email) ──
  deepseekApiKey: optionalEnv('DEEPSEEK_API_KEY', ''),
  deepseekModel: optionalEnv('DEEPSEEK_MODEL', 'deepseek-chat'),
  deepseekMaxTokens: optionalInt('DEEPSEEK_MAX_TOKENS', 600),
  deepseekTemperature: parseFloat(optionalEnv('DEEPSEEK_TEMPERATURE', '0.3')),

  // ── Email (Resend) ──
  resendApiKey: requireEnv('RESEND_API_KEY'),
  notificationEmail: requireEnv('NOTIFICATION_EMAIL'),
  emailFrom: optionalEnv('EMAIL_FROM', 'AI Trend Assistant <alerts@yourdomain.com>'),
  notificationCheckSeconds: optionalInt('NOTIFICATION_CHECK_SECONDS', 60),

  // ── Server ──
  port: optionalInt('PORT', 3000),
  dashboardUrl: optionalEnv('DASHBOARD_URL', process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : 'http://localhost:3000'),
  /** Unlocks "My journal" on the dashboard. Blank = the journal stays locked. */
  journalPassword: optionalEnv('JOURNAL_PASSWORD', ''),
  /** Where "MT5 on the web" goes. Default: the Deriv login, from which MT5 opens in the browser. */
  mt5WebUrl: optionalEnv('MT5_WEB_URL', 'https://home.deriv.com/dashboard/login?lang=en'),

  // ── Database ──
  dbPath: resolveDbPath(),
};

/** Length of one candle in ms, and Deriv's granularity in seconds. */
export const timeframeMs = config.timeframe === '5m' ? 5 * 60 * 1000 : 15 * 60 * 1000;
export const granularity = timeframeMs / 1000;

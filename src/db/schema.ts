import db from './connection';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS symbols (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    ticker      TEXT    NOT NULL UNIQUE,
    label       TEXT    NOT NULL,
    active      INTEGER NOT NULL DEFAULT 1,
    created_at  INTEGER NOT NULL DEFAULT (strftime('%s','now') * 1000)
);

CREATE TABLE IF NOT EXISTS events (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    symbol_id       INTEGER NOT NULL REFERENCES symbols(id),
    event_type      TEXT    NOT NULL,
    direction       TEXT    NOT NULL,
    price           REAL    NOT NULL,
    pivot_level     REAL    NOT NULL,
    trend_before    TEXT    NOT NULL,
    trend_after     TEXT    NOT NULL,
    candle_epoch    INTEGER NOT NULL,
    created_at      INTEGER NOT NULL DEFAULT (strftime('%s','now') * 1000),
    UNIQUE(symbol_id, event_type, direction, candle_epoch)
);

CREATE INDEX IF NOT EXISTS idx_events_symbol_time ON events(symbol_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_events_created       ON events(created_at);

CREATE TABLE IF NOT EXISTS alerts (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id    INTEGER NOT NULL REFERENCES events(id),
    status      TEXT    NOT NULL DEFAULT 'pending',
    email_id    INTEGER REFERENCES emails(id),
    created_at  INTEGER NOT NULL DEFAULT (strftime('%s','now') * 1000),
    sent_at     INTEGER
);

CREATE INDEX IF NOT EXISTS idx_alerts_status ON alerts(status, created_at);
CREATE INDEX IF NOT EXISTS idx_alerts_event  ON alerts(event_id);

CREATE TABLE IF NOT EXISTS activity (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    time       INTEGER NOT NULL,
    symbol     TEXT    NOT NULL,
    kind       TEXT    NOT NULL,
    direction  TEXT,
    price      REAL,
    text       TEXT    NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_activity_time ON activity(time DESC);

CREATE TABLE IF NOT EXISTS emails (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    alert_count   INTEGER NOT NULL,
    ai_summary    TEXT    NOT NULL,
    status        TEXT    NOT NULL DEFAULT 'sent',
    resend_id     TEXT,
    sent_at       INTEGER NOT NULL DEFAULT (strftime('%s','now') * 1000)
);

CREATE INDEX IF NOT EXISTS idx_emails_sent ON emails(sent_at DESC);

CREATE TABLE IF NOT EXISTS market_state (
    symbol_id        INTEGER PRIMARY KEY REFERENCES symbols(id),
    current_trend    TEXT    NOT NULL DEFAULT 'neutral',
    last_bos_price   REAL,
    last_choch_price REAL,
    last_event_at    INTEGER,
    updated_at       INTEGER NOT NULL DEFAULT (strftime('%s','now') * 1000)
);

CREATE TABLE IF NOT EXISTS notification_config (
    id                      INTEGER PRIMARY KEY CHECK (id = 1),
    batch_window_minutes    INTEGER NOT NULL DEFAULT 5,
    min_alerts_to_send      INTEGER NOT NULL DEFAULT 1,
    max_batch_size          INTEGER NOT NULL DEFAULT 10,
    cooldown_minutes        INTEGER NOT NULL DEFAULT 2,
    quiet_hours_start       TEXT,
    quiet_hours_end         TEXT,
    enabled                 INTEGER NOT NULL DEFAULT 1,
    updated_at              INTEGER NOT NULL DEFAULT (strftime('%s','now') * 1000)
);

INSERT OR IGNORE INTO notification_config (id) VALUES (1);

-- ── V3 Additions: AI Assistant & Watch Tasks ──

CREATE TABLE IF NOT EXISTS chat_threads (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    title       TEXT,
    created_at  INTEGER NOT NULL DEFAULT (strftime('%s','now') * 1000),
    updated_at  INTEGER NOT NULL DEFAULT (strftime('%s','now') * 1000)
);

CREATE TABLE IF NOT EXISTS chat_messages (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    thread_id   INTEGER NOT NULL REFERENCES chat_threads(id),
    role        TEXT NOT NULL,
    content     TEXT NOT NULL,
    created_at  INTEGER NOT NULL DEFAULT (strftime('%s','now') * 1000)
);

CREATE TABLE IF NOT EXISTS opportunities (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    symbol_id           INTEGER NOT NULL REFERENCES symbols(id),
    type                TEXT NOT NULL, -- 'REVERSAL' or 'CONTINUATION'
    status              TEXT NOT NULL, -- 'LEVEL_1', 'LEVEL_2', 'TRIGGERED', 'INVALIDATED', 'CLOSED'
    direction           TEXT NOT NULL, -- 'BULLISH' or 'BEARISH'
    impulse_start_price REAL, -- The structural floor/ceiling (0% Fib / Stop Loss)
    impulse_end_price   REAL, -- The extreme of the impulse (100% Fib)
    entry_price         REAL, -- The 50% Fib level
    score               INTEGER,
    score_breakdown     TEXT, -- JSON explaining the score
    detected_at         INTEGER NOT NULL DEFAULT (strftime('%s','now') * 1000),
    updated_at          INTEGER NOT NULL DEFAULT (strftime('%s','now') * 1000)
);

CREATE INDEX IF NOT EXISTS idx_opportunities_status ON opportunities(status);
CREATE INDEX IF NOT EXISTS idx_opportunities_symbol ON opportunities(symbol_id);

CREATE TABLE IF NOT EXISTS trading_profile (
    id          INTEGER PRIMARY KEY CHECK (id = 1),
    content     TEXT NOT NULL,
    updated_at  INTEGER NOT NULL DEFAULT (strftime('%s','now') * 1000)
);

INSERT OR IGNORE INTO trading_profile (id, content) VALUES (1, 'I use Smart Money Concepts on a 15-minute timeframe. I look for continuation BOS setups after a retracement.');

-- V4: Opportunity Engine



CREATE TABLE IF NOT EXISTS opportunities (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    symbol_id           INTEGER NOT NULL REFERENCES symbols(id),
    type                TEXT NOT NULL CHECK (type IN ('REVERSAL','CONTINUATION')),
    status              TEXT NOT NULL DEFAULT 'LEVEL_1' CHECK (status IN ('LEVEL_1','LEVEL_2','TRIGGERED','INVALIDATED','CLOSED')),
    direction           TEXT NOT NULL CHECK (direction IN ('BULLISH','BEARISH')),
    impulse_start_price REAL,
    impulse_end_price   REAL,
    entry_price         REAL,
    score               REAL,
    score_breakdown     TEXT,
    detected_at         INTEGER NOT NULL DEFAULT (strftime('%s','now') * 1000),
    updated_at          INTEGER NOT NULL DEFAULT (strftime('%s','now') * 1000)
);

CREATE INDEX IF NOT EXISTS idx_opps_status  ON opportunities(status);
CREATE INDEX IF NOT EXISTS idx_opps_symbol  ON opportunities(symbol_id);

-- 15m strategy: paper results (what would have happened; nothing is ordered)
CREATE TABLE IF NOT EXISTS paper_trades (
    setup_id      TEXT    PRIMARY KEY,
    symbol        TEXT    NOT NULL,
    direction     TEXT    NOT NULL,
    entry         REAL    NOT NULL,
    stop          REAL    NOT NULL,
    target1       REAL    NOT NULL,
    target2       REAL    NOT NULL,
    entry_time    INTEGER NOT NULL,
    result1       TEXT    NOT NULL DEFAULT 'open',
    result2       TEXT    NOT NULL DEFAULT 'open',
    closed_time1  INTEGER,
    closed_time2  INTEGER
);
CREATE INDEX IF NOT EXISTS idx_paper_entry ON paper_trades(entry_time);

-- What the app saw for each checklist item when the entry was reached (hints only)
CREATE TABLE IF NOT EXISTS signal_hints (
    setup_id  TEXT PRIMARY KEY,
    hints     TEXT NOT NULL
);

-- Phone / browser push alerts. Keys are made once on first start and kept here (no setting needed).
CREATE TABLE IF NOT EXISTS push_keys (
    id           INTEGER PRIMARY KEY CHECK (id = 1),
    public_key   TEXT    NOT NULL,
    private_key  TEXT    NOT NULL
);
CREATE TABLE IF NOT EXISTS push_subscriptions (
    endpoint     TEXT    PRIMARY KEY,
    keys         TEXT    NOT NULL,
    label        TEXT    NOT NULL DEFAULT '',
    created_at   INTEGER NOT NULL,
    last_ok      INTEGER,
    fails        INTEGER NOT NULL DEFAULT 0
);

-- 1 minute "look now" watches, started by each [2/2] Entry reached
CREATE TABLE IF NOT EXISTS look_now (
    setup_id     TEXT    PRIMARY KEY,
    symbol       TEXT    NOT NULL,
    direction    TEXT    NOT NULL,
    entry        REAL    NOT NULL,
    stop         REAL    NOT NULL,
    tap_time     INTEGER NOT NULL,
    status       TEXT    NOT NULL DEFAULT 'watching' CHECK (status IN ('watching','sent','email_failed','missed','stopped','expired')),
    event_time   INTEGER,
    event_price  REAL
);

-- Prices the trader asked to be emailed about
CREATE TABLE IF NOT EXISTS price_alerts (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    symbol      TEXT    NOT NULL,
    price       REAL    NOT NULL,
    side        TEXT    NOT NULL CHECK (side IN ('up','down')),
    note        TEXT    NOT NULL DEFAULT '',
    created_at  INTEGER NOT NULL,
    hit_at      INTEGER,
    hit_price   REAL,
    email       TEXT    NOT NULL DEFAULT 'none' CHECK (email IN ('none','sent','failed')),
    tries       INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_price_alerts ON price_alerts(symbol, hit_at);

-- The trader's own journal: typed in by hand, separate from the paper trades
CREATE TABLE IF NOT EXISTS journal_account (
    id             INTEGER PRIMARY KEY CHECK (id = 1),
    start_balance  REAL    NOT NULL
);
CREATE TABLE IF NOT EXISTS journal_money (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    kind    TEXT    NOT NULL CHECK (kind IN ('made','lost','deposit','withdrawal')),
    amount  REAL    NOT NULL,
    reason  TEXT    NOT NULL DEFAULT '',
    time    INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS journal_trades (
    setup_id    TEXT    PRIMARY KEY,
    symbol      TEXT    NOT NULL,
    direction   TEXT    NOT NULL,
    decision    TEXT    NOT NULL CHECK (decision IN ('took','skipped')),
    checks      TEXT    NOT NULL DEFAULT '[]',
    risk        REAL    NOT NULL DEFAULT 0,
    rr          REAL    NOT NULL DEFAULT 0,
    outcome     TEXT    NOT NULL DEFAULT 'open' CHECK (outcome IN ('open','win','loss','even')),
    amount      REAL,
    note        TEXT    NOT NULL DEFAULT '',
    updated_at  INTEGER NOT NULL
);
`;

const DEFAULT_SYMBOLS: { ticker: string; label: string }[] = [
  // Standard Volatility Indices
  { ticker: 'R_75',    label: 'Volatility 75 Index' },
  { ticker: 'R_50',    label: 'Volatility 50 Index' },
  { ticker: 'R_25',    label: 'Volatility 25 Index' },
  { ticker: 'R_10',    label: 'Volatility 10 Index' },
  // 1-Second Volatility Indices
  { ticker: '1HZ100V', label: 'Volatility 100 (1s) Index' },
  { ticker: '1HZ75V',  label: 'Volatility 75 (1s) Index' },
  { ticker: '1HZ50V',  label: 'Volatility 50 (1s) Index' },
  { ticker: '1HZ30V',  label: 'Volatility 30 (1s) Index' },
  { ticker: '1HZ25V',  label: 'Volatility 25 (1s) Index' },
  { ticker: '1HZ15V',  label: 'Volatility 15 (1s) Index' },
  { ticker: '1HZ10V',  label: 'Volatility 10 (1s) Index' },
];

export function initializeDatabase(): void {
  db.exec(SCHEMA);

  // Paper trades: the 2.5:1 target and the 1h trend (added later; older rows keep NULL here)
  const cols = new Set((db.prepare('PRAGMA table_info(paper_trades)').all() as { name: string }[]).map(c => c.name));
  for (const [name, type] of [
    ['target3', 'REAL'], ['result3', 'TEXT'],
    ['closed_time3', 'INTEGER'], ['htf_trend', 'TEXT'],
  ]) if (!cols.has(name)) db.exec(`ALTER TABLE paper_trades ADD COLUMN ${name} ${type}`);

  // Look now: the [2/2] email's content, so the [3/3] can repeat it (added later; older rows keep NULL)
  const lookCols = new Set((db.prepare('PRAGMA table_info(look_now)').all() as { name: string }[]).map(c => c.name));
  if (!lookCols.has('alert')) db.exec('ALTER TABLE look_now ADD COLUMN alert TEXT');

  // Seed symbols
  const insertSymbol = db.prepare(
    'INSERT OR IGNORE INTO symbols (ticker, label) VALUES (?, ?)'
  );
  for (const s of DEFAULT_SYMBOLS) {
    insertSymbol.run(s.ticker, s.label);
  }

  // Ensure market_state has a row for every symbol
  const insertState = db.prepare(
    'INSERT OR IGNORE INTO market_state (symbol_id) SELECT id FROM symbols'
  );
  insertState.run();

  // Clean up any symbols not in DEFAULT_SYMBOLS (e.g., from old configurations)
  const allowedTickers = DEFAULT_SYMBOLS.map(s => `'${s.ticker}'`).join(',');
  const cleanupQueries = [
    `DELETE FROM market_state WHERE symbol_id IN (SELECT id FROM symbols WHERE ticker NOT IN (${allowedTickers}))`,
    `DELETE FROM alerts WHERE event_id IN (SELECT id FROM events WHERE symbol_id IN (SELECT id FROM symbols WHERE ticker NOT IN (${allowedTickers})))`,
    `DELETE FROM events WHERE symbol_id IN (SELECT id FROM symbols WHERE ticker NOT IN (${allowedTickers}))`,
    `DELETE FROM symbols WHERE ticker NOT IN (${allowedTickers})`
  ];

  db.transaction(() => {
    for (const query of cleanupQueries) {
      db.exec(query);
    }
  })();

  console.log('Database initialized and cleaned successfully.');
}

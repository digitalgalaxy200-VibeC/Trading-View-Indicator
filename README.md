# R_75 Trend Alert Assistant

Watches Deriv's **Volatility 75 Index (R_75)** on **15-minute candles** and sends an
email when a trend-continuation setup forms and when its entry price is reached.

**Alerts only. The system never places, changes or closes trades.** You decide and
trade yourself.

## What it does

1. On startup it loads the last 300 15m candles from Deriv, so the trend and any
   open setup are known straight away. After a reconnect it fills in missed candles.
2. It then follows live prices over Deriv's public WebSocket (no login needed).
3. On each closed 15m candle it updates swings, trend and setups (rules below).
4. It sends two emails per setup:
   - **Get ready**: a break is confirmed. Shows the planned entry, stop and targets. Off by default (`GET_READY_EMAILS=on` to turn it back on).
   - **Entry reached**: price touched the 70% entry. Shows the final entry, stop and targets.
   - **Look now** (third email): after Entry reached, the app watches the 1 minute chart. When a 1m candle closes through the last 1m swing in the trade direction (a change of character) before the 15m stop, it emails once with the 1m close, the original 15m stop, targets 1:1 to 5:1 and the lot size. A 12-month backtest found no edge in entering mechanically here, so it is a prompt to look, not a signal. `LOOK_NOW_EMAILS=off` turns it off.
   - **Phone alerts**: the same [2/2], Look now and price alerts also arrive as push notifications on any device where you tapped **Turn on alerts on this device** (dashboard → Phone alerts, behind the journal password). Works with the app closed on Android Chrome; on a computer while the browser runs. Push keys are made on first start and kept in the database, so there is nothing to set.

   The entry email has the lot size, the trader's own four-point checklist with what the app sees beside each point
   (hints only, nothing is blocked), and three buttons: **Open Deriv chart**, **Open MT5**, **I took this trade**.
   An optional one-sentence AI note (DeepSeek) is added to "Get ready".
5. Every entry reached is saved as a paper trade and settled on live prices. The
   dashboard shows the results.

## Strategy rules (buys; sells are the mirror)

All on 15m.

| # | Rule |
|---|------|
| 1 | **Trend**: higher highs and higher lows. A swing high/low needs `PIVOT_LENGTH` candles on each side (default 5). |
| 2 | **Break**: a 15m candle **closes** above the last swing high. |
| 3 | **Move**: from the starting low (lowest low before the break) to the new high. The high keeps updating until entry. |
| 4 | **Entry**: 70% pullback of the move (`ENTRY_RETRACE_PCT`). Uses live prices; a buy is reached when the ask touches the entry. |
| 5 | **Stop**: just below the starting low (`STOP_BUFFER_PCT` of the move, default 2%). |
| 6 | **Targets**: 1:1 and 2:1 from entry. 2.5:1 is also tracked on paper. |
| 7 | **Cancel** if a 15m candle closes below the starting low before entry, or if a newer valid break replaces the setup. The symbol then keeps watching. |
| 8 | **1h trend** must agree (`HTF_FILTER`, on by default). Until it does, the setup is held: shown on the dashboard, no email, no entry. |
| 9 | **One trade per pair**: while a paper trade on a symbol is open (stop not hit and 2.5:1 not reached), no new setup starts on that symbol, in either direction. |

Zone detection and 5m confirmation are **not** built. Checking the zone is your job.

## Run it locally

Needs **Node 22** (see `.nvmrc`).

```bash
npm install
cp .env.example .env      # then fill in RESEND_API_KEY and NOTIFICATION_EMAIL
npm run dev               # runs from source
```

Open the dashboard at `http://localhost:3000`.

Production: `npm run build` then `npm start`. Railway runs these automatically on every push to `main`.

## Settings

All settings are in `.env.example`, which matches `src/config/env.ts` exactly. Only
two are required:

| Setting | Default | Meaning |
|---|---|---|
| `RESEND_API_KEY` | required | Resend key for sending email |
| `NOTIFICATION_EMAIL` | required | Where alerts go |
| `SYMBOLS` | `R_75` | Deriv symbols to watch |
| `TIMEFRAME` | `15m` | Candle timeframe for the whole strategy: `15m` or `5m` |
| `PIVOT_LENGTH` | `5` | Swing size (candles each side) |
| `ENTRY_RETRACE_PCT` | `70` | Entry pullback % |
| `STOP_BUFFER_PCT` | `2` | Stop distance beyond the start, % of the move |
| `SPREAD_PCT` | `0.025` | Spread as % of price. **Check yours in MT5**: spread ÷ price × 100 |
| `LOOK_NOW_EMAILS` | `on` | After each "[2/2] Entry reached", watch the 1 minute chart until the 15m stop (max 24h). When a 1m candle closes through the last 1m swing in the trade direction (change of character), email "Look now" once. A prompt to look, not a tested entry. `off` to stop it |
| `GET_READY_EMAILS` | `off` | `off`: only "[2/2] Entry reached" is emailed. Setups still show on the dashboard. `on`: also email "[1/2] Get ready" when a setup starts |
| `HTF_FILTER` | `on` | `on`: a 15m setup that does not agree with the 1h trend is **held**: it shows on the dashboard as "Waiting for 1h trend", with no email and no entry. Once the 1h trend agrees it becomes a normal setup and the "Get ready" email goes out. If price reaches the entry first, it is dropped. `off`: every setup is tagged with the 1h trend and nothing is held |
| `HTF_MODE` | `hold` | How the 1h trend is used when `HTF_FILTER` is on. `hold`: the 15m setup comes first and is held until the 1h agrees (above). `strict`: 1h first. Only 15m setups in the 1h direction start; the 15m still needs higher highs and lows (or lower). `early`: 1h first, and the first 15m break in the 1h direction starts a setup, with no 15m trend needed. In `strict` and `early`, a setup is cancelled if the 1h trend changes before the entry |
| `HTF_SWING` | same as `PIVOT_LENGTH` | Swing size for the 1h trend, in 1h candles each side. Smaller reacts faster |
| `RISK_PER_TRADE` | `5` | $ risked per trade. Emails and cards show the **lot size** for it: lots = risk ÷ (entry to stop), rounded **down** so the risk never goes over. Deriv volatility indices have a contract size of 1 ($ = lots × price move). Example: entry 41,031.66, stop 40,677.06 → 354.60 apart → $5 ÷ 354.60 = 0.014 lots ($4.96 risk). |
| `LOT_STEPS` | (built-in) | Lot step per symbol, e.g. `R_75:0.001,R_10:0.01`. Overrides the built-in table. |
| `MIN_LOTS` | (built-in) | Smallest lot per symbol, e.g. `R_75:0.001,R_50:4`. If even the smallest lot risks more than `RISK_PER_TRADE`, emails and cards say **"$5 risk not possible"** and show the lowest risk you can take on that trade. Paper results are still recorded. Built-in values (from public tables, Oct 2026): R_10 0.5, R_25 0.5, R_50 4, R_75 0.01, R_100 1, 1HZ10V 0.5, 1HZ15V 0.2, 1HZ25V 0.005, 1HZ50V 0.005, 1HZ75V 0.05, 1HZ100V 1. **Check yours in MT5** (Market Watch → right-click → Specification) and set this if they differ. |
| `EMAIL_FROM` | Resend test sender | Must be a domain verified in Resend |
| `DEEPSEEK_API_KEY` | empty | Optional AI note; leave empty to skip |
| `DASHBOARD_URL` | Railway's public address, else `http://localhost:3000` | Link used in emails, including the MT5 and journal buttons |
| `JOURNAL_PASSWORD` | empty | Unlocks **My journal**. Empty = the journal stays locked. Changing it signs every device out |
| `MT5_WEB_URL` | Deriv login page | Where "Open MT5 on the web" goes |
| `DB_PATH` | see below | Database file |

Never commit `.env`. It is in `.gitignore`.

## Hosting on Railway

- Node 22 is pinned in `package.json` (`engines`) and `.nvmrc`.
- **Attach a volume mounted at `/data`.** The database then lives at
  `<volume>/assistant.db` and survives redeploys. Without a volume the app logs a
  warning and the database is wiped on every deploy.
- Set the two required settings in Railway's variables, plus `DASHBOARD_URL`.

## Dashboard

One page, refreshed every 10 seconds (data from `/api/overview`):

- **Status**: whether the app is connected to Deriv and when the last price arrived. A red banner explains the fix if prices stop.
- **Summary**: setups waiting, paper trades open, paper result at 2:1, and emails sent today.
- **One card per symbol**: trend, live price, and either the setup (entry, stop, 1:1 and 2:1, with a bar showing the pullback against the 70% entry), an open paper trade, or the swing levels it is waiting to break. Cards closest to entry come first.
- **Paper results**: each target (1:1, 2:1, 2.5:1) is its own pretend account. The growth chart comes first. Pick **Compare** to see all three side by side with the best one marked, or pick one target to see every number for it. Set the starting balance ($20 / $50 / $200 or any amount) and the $ risk per trade, and filter by symbol, 1h trend and period. Each target shows balance and % growth, win rate, average per trade, total won or lost, most wins and losses in a row, biggest drop, and the capital needed for that risk. **Best pairs** ranks the symbols by profit. Long lists (paper trades, activity, emails, pairs) show 20 rows a page. A candle that hits both stop and target counts as a **loss**.
- **My price alerts** (same password as the journal): pick a pair and a price, and get one email when price reaches it. A level touched while the app was offline is caught on restart. Separate from the strategy.
- **My journal** (password needed): the trades you really took, separate from the paper trades. Mark each signal **I took this trade** or **Skipped it**, tick your checks, enter your risk, RR and how it ended, and the app works out the money (or type the real MT5 amount). Set your own starting balance, and add money made, lost, put in or taken out, with a reason. It also shows your win rate with and without each check.
- **Activity**: every "Get ready", entry reached, cancellation and paper result, saved in the database.
- **Emails**: newest first, 20 a page, with failed sends marked.
- Optional browser notifications for new "Get ready" and "Entry reached" alerts.
- **Install as a phone app**: on Android (Chrome) tap **Install app** at the top, or use the browser menu, then **Install app**. On iPhone (Safari) tap **Share**, then **Add to Home Screen**. It opens full screen with its own icon. Live data always comes fresh from the server; with no connection the last saved page opens.

## Backtest

Runs the **same strategy code** as live over past R_75 data, with spread.

```bash
npm run backtest
npm run backtest -- --months 12 --split 0.7 --spread 0.025 --refresh
```

- Downloads 15m candles from Deriv (cached in `data/backtest/`, not in git; `--refresh` downloads again).
- Tests swing sizes 3, 5, 10 and 20, with 1:1 and 2:1 targets.
- `--tf 5m` runs the same test on 5-minute candles (default 15m).
- Picks the best setting on the older 70% of the data, then checks it once on the newer 30%.
- Writes an HTML report with every trade to `data/backtest/report-R_75.html`.

**Result on 12 months (Dec 2025 to Dec 2026), spread 0.025%:** swing 5 with 2:1 was
best on older data (331 trades, +0.18R per trade) but **lost on newer data** (133
trades, 29% wins, −0.12R per trade, 21R max drawdown). The older result was most
likely luck. R_75 is a synthetic index whose prices come from a random number
generator, so this test gives no evidence of a lasting edge. This is not financial
advice.

## Project layout

```
src/
  index.ts                 start-up, wires price feed → strategy → emails
  api/derivClient.ts       Deriv WebSocket: history + live 15m candles
  api/deepseekClient.ts    optional one-sentence AI note
  engine/strategyEngine.ts the strategy rules (shared by live and backtest)
  engine/candleManager.ts  per-symbol state, history load and gap fill
  engine/paperStats.ts     win rate, average R, drawdown
  engine/checklistHints.ts what the app sees for each checklist point (hints only)
  engine/journalStats.ts   journal balance and win rates
  notification/            alert building, email template, sending
  db/                      SQLite tables and repositories
  server/                  dashboard API
  backtest/runBacktest.ts  backtest runner
public/                    dashboard pages
```

## Old versions

Earlier engines (the V5 continuation engine, structure and confirmation layers, watch
tasks), the Google Apps Script version, the Cloudflare worker, the TradingView Pine
indicator and the old build output were removed from `main`. They are kept on the
**`archive/old-versions`** branch.

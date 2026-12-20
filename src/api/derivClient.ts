import WebSocket from 'ws';
import { config, granularity } from '../config/env';
import { Candle } from '../types';

type HistoryCallback = (symbol: string, timeframe: string, candles: Candle[]) => void;
type CandleCallback = (symbol: string, timeframe: string, candle: Candle) => void;
/** Every live price update: price, tick time (ms), and open time (ms) of the candle it belongs to. */
type TickCallback = (symbol: string, price: number, time: number, candleTime: number) => void;

export class DerivClient {
  private ws: WebSocket | null = null;
  private historyCb: HistoryCallback | null = null;
  private candleCb: CandleCallback | null = null;
  private tickCb: TickCallback | null = null;
  private reconnectDelay = 1000;
  private status = { connected: false, lastMessageAt: null as number | null, lastError: null as string | null, connectedAt: null as number | null };
  private maxReconnectDelay = 30000;

  // Track current candle by `symbol_timeframe` key
  private currentCandles = new Map<string, Candle>();

  onHistory(cb: HistoryCallback): void { this.historyCb = cb; }
  onCandleClosed(cb: CandleCallback): void { this.candleCb = cb; }
  onTick(cb: TickCallback): void { this.tickCb = cb; }

  /** Connection health for the dashboard. */
  getStatus() { return { ...this.status }; }

  connect(): void {
    console.log(`Connecting to Deriv WebSocket...`);
    this.ws = new WebSocket(config.derivWsUrl);

    this.ws.on('open', () => {
      console.log('Deriv WebSocket connected.');
      this.status.connected = true;
      this.status.connectedAt = Date.now();
      this.status.lastError = null;
      this.reconnectDelay = 1000;

      // One timeframe only (TIMEFRAME setting: 15m default, or 5m), history + live.
      for (const symbol of config.symbols) {
        this.ws!.send(JSON.stringify({
          ticks_history: symbol,
          style: 'candles',
          granularity,
          count: 600, // about 6 days of 15m candles, so the 1h trend has enough history
          end: 'latest',
          subscribe: 1,
        }));

      }
    });

    this.ws.on('message', (data: WebSocket.Data) => {
      try {
        const msg = JSON.parse(data.toString());
        this.status.lastMessageAt = Date.now();
        this.handleMessage(msg);
      } catch (e) {
      }
    });

    this.ws.on('close', () => {
      this.status.connected = false;
      console.log(`Deriv WebSocket closed. Reconnecting in ${this.reconnectDelay}ms...`);
      setTimeout(() => this.connect(), this.reconnectDelay);
      this.reconnectDelay = Math.min(this.reconnectDelay * 2, this.maxReconnectDelay);
    });

    this.ws.on('error', (err) => {
      console.error('Deriv WebSocket error:', err.message);
      this.status.lastError = err.message;
    });
  }

  private handleMessage(msg: any): void {
    if (msg.error) {
      console.error(`Deriv API Error:`, msg.error.message);
      this.status.lastError = msg.error.message;
      return;
    }

    // Historical data
    if (msg.msg_type === 'candles') {
      const symbol = msg.echo_req.ticks_history;
      const tfNumeric = msg.echo_req.granularity;
      const timeframe = tfNumeric === 900 ? '15m' : tfNumeric === 300 ? '5m' : `${tfNumeric}s`;

      const candles: Candle[] = msg.candles.map((c: any) => ({
        symbol,
        timeframe,
        time: c.epoch * 1000,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }));

      // The last candle in the history array is the current incomplete candle.
      // We pop it off to seed our live tracking, and pass the rest as confirmed history.
      const incompleteCandle = candles.pop();
      if (incompleteCandle) {
        this.currentCandles.set(`${symbol}_${timeframe}`, incompleteCandle);
      }

      if (this.historyCb) {
        this.historyCb(symbol, timeframe, candles);
      }
    }

    // Live streaming candle update
    if (msg.msg_type === 'ohlc') {
      const symbol = msg.ohlc.symbol;
      const tfNumeric = msg.ohlc.granularity;
      const timeframe = tfNumeric === 900 ? '15m' : tfNumeric === 300 ? '5m' : `${tfNumeric}s`;
      const key = `${symbol}_${timeframe}`;

      const ohlc = msg.ohlc;
      const liveCandle: Candle = {
        symbol,
        timeframe,
        time: ohlc.open_time * 1000,
        open: parseFloat(ohlc.open),
        high: parseFloat(ohlc.high),
        low: parseFloat(ohlc.low),
        close: parseFloat(ohlc.close),
      };

      const tracked = this.currentCandles.get(key);

      if (tracked && tracked.time < liveCandle.time) {
        // A new candle period has started, which means 'tracked' has officially closed.
        if (this.candleCb) {
          this.candleCb(symbol, timeframe, tracked);
        }
        // Start tracking the new candle
        this.currentCandles.set(key, liveCandle);
      } else {
        // Update the current tracked candle with the latest live data
        this.currentCandles.set(key, liveCandle);
      }

      // Live price, after any candle-close handling above
      if (this.tickCb) {
        this.tickCb(symbol, liveCandle.close, (ohlc.epoch ?? ohlc.open_time) * 1000, liveCandle.time);
      }
    }
  }
}

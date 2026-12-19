import { Candle } from '../types';
import {
  StrategyAction, StrategyParams, StrategyState,
  createStrategyState, onCandleClose, onPrice, processHistoricalCandle,
} from './strategyEngine';

/**
 * One per symbol. Feeds 15m candles and live prices into the strategy engine.
 */
export class CandleManager {
  private state: StrategyState;
  private loaded = false;
  private lastPrice: number | null = null;
  private lastTickTime: number | null = null;

  constructor(private symbol: string, private params: StrategyParams) {
    this.state = createStrategyState(symbol);
  }

  getState(): StrategyState {
    return this.state;
  }

  /** Latest live price and when it arrived (ms), for the dashboard. */
  getLastPrice(): { price: number | null; time: number | null } {
    return { price: this.lastPrice, time: this.lastTickTime };
  }

  getParams(): StrategyParams {
    return this.params;
  }

  /** True once past 15m candles are loaded, so trend and any waiting setup are known. */
  isReady(): boolean {
    return this.loaded;
  }

  /**
   * Past 15m candles from Deriv (startup and every reconnect).
   * First load: replayed silently to rebuild swings, trend and any waiting setup.
   * Reconnect: only candles missed while disconnected are processed, and their
   * actions are returned so alerts still go out.
   */
  initializeHistory(historicalCandles: Candle[]): { actions: StrategyAction[]; silent: boolean } {
    const sorted = [...historicalCandles].sort((a, b) => a.time - b.time);
    const firstLoad = !this.loaded;
    const lastTime = this.state.candles[this.state.candles.length - 1]?.time ?? 0;
    const toProcess = firstLoad ? sorted : sorted.filter(c => c.time > lastTime);

    const actions: StrategyAction[] = [];
    for (const c of toProcess) actions.push(...processHistoricalCandle(this.state, c, this.params));
    this.loaded = true;

    const s = this.state;
    console.log(
      `[${this.symbol}] 15m history ${firstLoad ? 'loaded' : 'gap-filled'}: ${toProcess.length} candles → trend ${s.trend.toUpperCase()}` +
      ` | swing highs ${s.swingHighs.length}, lows ${s.swingLows.length}` +
      ` | waiting setup: ${s.setup ? `${s.setup.direction} entry ${s.setup.entry.toFixed(2)}` : 'none'}`
    );
    // First load: silent (no emails), but the caller may still settle saved paper trades.
    return { actions, silent: firstLoad };
  }

  onCandleClosed(candle: Candle): StrategyAction[] {
    if (!this.loaded) return [];
    return onCandleClose(this.state, candle, this.params);
  }

  onTick(price: number, time: number, candleTime: number): StrategyAction[] {
    this.lastPrice = price;
    this.lastTickTime = time;
    if (!this.loaded) return [];
    return onPrice(this.state, price, time, candleTime, this.params);
  }
}

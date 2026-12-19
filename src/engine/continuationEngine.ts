import { Candle, ContinuationState, Direction, EngineAction, StructureEvent, Bias } from '../types';
import { computeFibLevels } from '../utils/fibonacci';

/**
 * Setup lifecycle for one symbol:
 *   IDLE  → (BOS in 15m bias direction) → ARMED
 *   ARMED → (price touches entry)       → IN_TRADE (paper only)
 *   ARMED → cancelled → IDLE when:
 *             - a candle closes past the setup's stop
 *             - a reversal (CHoCH) happens on 5m, or on 15m against the setup
 *             - a new BOS replaces it (the new BOS re-arms immediately)
 *   IN_TRADE → (target or stop touched) → IDLE
 *
 * No stage is a dead end: every path leads back to IDLE, so a pair never goes silent.
 */
export function processCandle(
  state: ContinuationState,
  candle: Candle,
  event: StructureEvent | null,
  htfBias: Bias
): { state: ContinuationState; actions: EngineAction[] } {
  const actions: EngineAction[] = [];

  // ── 1) Resolve an open paper trade first ──
  if (state.stage === 'IN_TRADE' && state.trade) {
    const t = state.trade;
    const hitTarget = t.direction === 'bullish' ? candle.high >= t.target : candle.low <= t.target;
    const hitStop = t.direction === 'bullish' ? candle.low <= t.stop : candle.high >= t.stop;

    if (hitTarget) {
      actions.push({ kind: 'TARGET_HIT', trade: t, price: t.target, time: candle.time });
      state.trade = null;
      state.stage = 'IDLE';
      state.confirmCount = 0;
    } else if (hitStop) {
      actions.push({ kind: 'STOP_HIT', trade: t, price: t.stop, time: candle.time });
      state.trade = null;
      state.stage = 'IDLE';
      state.confirmCount = 0;
    }
    if (state.stage === 'IN_TRADE') return { state, actions };
  }

  // ── 2) An armed setup is cancelled if a candle CLOSES past its stop ──
  if (state.stage === 'ARMED' && state.fib && state.leg) {
    const closedPastStop = state.leg.direction === 'bullish'
      ? candle.close < state.fib.stop
      : candle.close > state.fib.stop;
    if (closedPastStop) {
      cancelSetup(state, 'A candle closed past the stop before entry', candle.time, actions);
    }
  }

  if (!event) return { state, actions };

  // ── 3) CHOCH — reversal: cancel any setup, log the warning, keep watching ──
  if (event.type === 'CHOCH') {
    if (state.stage === 'ARMED') {
      cancelSetup(state, `Reversal: ${event.direction} CHoCH on ${event.timeframe}`, event.time, actions);
    }
    actions.push({ kind: 'CHOCH_WARNING', event });
    return { state, actions };
  }

  // ── 4) BOS ──
  if (event.type === 'BOS') {
    // Any new break replaces an armed setup
    if (state.stage === 'ARMED') {
      cancelSetup(state, `Replaced by a new ${event.direction} BOS`, event.time, actions);
    }
    // Arm only if the break matches the 15m bias
    if (event.direction === htfBias && state.stage === 'IDLE' && !state.trade) {
      armLeg(state, event, actions);
    }
  }

  return { state, actions };
}

/**
 * Cancel an armed setup if the 15m chart reverses against it.
 * Call when a 15m CHoCH fires.
 */
export function cancelOnHtfReversal(state: ContinuationState, htfEvent: StructureEvent): EngineAction[] {
  const actions: EngineAction[] = [];
  if (
    htfEvent.type === 'CHOCH' &&
    state.stage === 'ARMED' &&
    state.leg &&
    state.leg.direction !== (htfEvent.direction as Direction)
  ) {
    cancelSetup(state, `Reversal: ${htfEvent.direction} CHoCH on 15m`, htfEvent.time, actions);
  }
  return actions;
}

function cancelSetup(state: ContinuationState, reason: string, time: number, actions: EngineAction[]) {
  if (state.leg && state.fib) {
    actions.push({ kind: 'SETUP_CANCELLED', reason, leg: state.leg, fib: state.fib, time });
  }
  state.leg = null;
  state.fib = null;
  state.stage = 'IDLE';
}

function armLeg(state: ContinuationState, event: StructureEvent, actions: EngineAction[]) {
  const fib = computeFibLevels(event.leg);
  state.leg = event.leg;
  state.fib = fib;
  state.stage = 'ARMED';
  actions.push({ kind: 'LEG_ARMED', event, fib });
}

/**
 * Call every candle while stage === 'ARMED' to check for the entry touch.
 * Call this BEFORE processCandle for the same candle, so a setup armed on
 * this candle is not filled by the same candle, and a candle that fills and
 * then hits the stop is recorded as a loss rather than a cancel.
 */
export function checkEntryFill(state: ContinuationState, candle: Candle): EngineAction[] {
  const actions: EngineAction[] = [];
  if (state.stage !== 'ARMED' || !state.fib || !state.leg) return actions;

  const { entry, stop, target } = state.fib;
  const direction = state.leg.direction;
  const touchedEntry = direction === 'bullish' ? candle.low <= entry : candle.high >= entry;

  if (touchedEntry) {
    const chainCount = (state.trade?.chainCount ?? 0) + 1;
    state.trade = { symbol: state.symbol, direction, entry, stop, target, entryTime: candle.time, chainCount };
    state.stage = 'IN_TRADE';
    actions.push({ kind: 'TRADE_ENTERED', trade: state.trade });
  }

  return actions;
}

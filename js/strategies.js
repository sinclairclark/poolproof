/**
 * Strategy registry. Each strategy declares its editable parameters (the UI
 * builds its inputs from `params`) and a `create(candles, params)` factory
 * returning a runner with `signalAt(i)` -> 'enter' | 'exit' | null.
 *
 * Signals are evaluated on the CLOSE of candle i using only data up to and
 * including candle i. The backtest engine executes a signal at the OPEN of
 * candle i+1, so no strategy can see the future. A runner may return
 * 'enter' while a position is open (or 'exit' while flat) — the engine
 * ignores signals that don't apply to the current position.
 */
import { smaSeries, rsiSeries, priorExtremeSeries } from './indicators.js';

export const STRATEGIES = {
  ma_cross: {
    name: 'MA crossover',
    blurb: 'Buy on a golden cross (fast MA crosses above slow MA), sell on a death cross.',
    params: [
      { key: 'fast', label: 'Fast MA period', default: 9, min: 1, step: 1 },
      { key: 'slow', label: 'Slow MA period', default: 21, min: 1, step: 1 },
    ],
    create(candles, p) {
      const closes = candles.map((c) => c[4]);
      const fast = smaSeries(closes, p.fast);
      const slow = smaSeries(closes, p.slow);
      return {
        signalAt(i) {
          if (i < 1) return null;
          const f0 = fast[i - 1];
          const s0 = slow[i - 1];
          const f1 = fast[i];
          const s1 = slow[i];
          if (f0 === null || s0 === null || f1 === null || s1 === null) return null;
          if (f0 <= s0 && f1 > s1) return 'enter';
          if (f0 >= s0 && f1 < s1) return 'exit';
          return null;
        },
      };
    },
  },

  rsi_mr: {
    name: 'RSI mean reversion',
    blurb: 'Buy when RSI falls to the oversold level, sell when it recovers to the exit level. RSI is SMA-based (Cutler’s).',
    params: [
      { key: 'period', label: 'RSI period', default: 14, min: 1, step: 1 },
      { key: 'oversold', label: 'Enter when RSI ≤', default: 30, min: 0, max: 100, step: 1 },
      { key: 'exitLevel', label: 'Exit when RSI ≥', default: 55, min: 0, max: 100, step: 1 },
    ],
    create(candles, p) {
      const closes = candles.map((c) => c[4]);
      const rsi = rsiSeries(closes, p.period);
      return {
        signalAt(i) {
          const r = rsi[i];
          if (r === null) return null;
          if (r <= p.oversold) return 'enter';
          if (r >= p.exitLevel) return 'exit';
          return null;
        },
      };
    },
  },

  donchian: {
    name: 'Donchian breakout',
    blurb: 'Buy when the close breaks above the highest high of the entry channel, sell when it breaks below the lowest low of the exit channel. Channels look back at prior candles only.',
    params: [
      { key: 'entryChannel', label: 'Entry channel (candles)', default: 20, min: 1, step: 1 },
      { key: 'exitChannel', label: 'Exit channel (candles)', default: 10, min: 1, step: 1 },
    ],
    create(candles, p) {
      const highs = candles.map((c) => c[2]);
      const lows = candles.map((c) => c[3]);
      const closes = candles.map((c) => c[4]);
      const entryHigh = priorExtremeSeries(highs, p.entryChannel, 'max');
      const exitLow = priorExtremeSeries(lows, p.exitChannel, 'min');
      return {
        signalAt(i) {
          if (entryHigh[i] !== null && closes[i] > entryHigh[i]) return 'enter';
          if (exitLow[i] !== null && closes[i] < exitLow[i]) return 'exit';
          return null;
        },
      };
    },
  },
};

/**
 * Merge user overrides over a strategy's declared defaults and validate.
 * Returns a plain { key: number } object; throws a plain-language Error on
 * anything unusable so the UI can show it verbatim.
 */
export function resolveParams(strategyId, overrides = {}) {
  const strat = STRATEGIES[strategyId];
  if (!strat) throw new Error(`Unknown strategy "${strategyId}".`);
  const out = {};
  for (const spec of strat.params) {
    const raw = overrides[spec.key];
    const value = raw === undefined || raw === '' ? spec.default : Number(raw);
    if (!Number.isFinite(value)) {
      throw new Error(`Parameter "${spec.label}" must be a number.`);
    }
    if (spec.step === 1 && !Number.isInteger(value)) {
      throw new Error(`Parameter "${spec.label}" must be a whole number.`);
    }
    if (spec.min !== undefined && value < spec.min) {
      throw new Error(`Parameter "${spec.label}" must be at least ${spec.min}.`);
    }
    if (spec.max !== undefined && value > spec.max) {
      throw new Error(`Parameter "${spec.label}" must be at most ${spec.max}.`);
    }
    out[spec.key] = value;
  }
  return out;
}

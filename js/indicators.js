/**
 * Pure indicator math on plain arrays — no DOM, no randomness, no clock.
 * Every series is the same length as its input; positions where the
 * indicator is not yet defined are null. Unit-testable from Node.
 */

/** Simple moving average of `values` over `period` points. */
export function smaSeries(values, period) {
  const out = new Array(values.length).fill(null);
  if (!Number.isInteger(period) || period < 1) return out;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

/**
 * RSI, SMA-based (Cutler's RSI): rsi[i] uses the `period` close-to-close
 * changes ending at candle i, so it is first defined at i === period.
 * Conventions: no movement at all -> 50; gains but zero losses -> 100;
 * losses but zero gains -> 0.
 */
export function rsiSeries(closes, period) {
  const out = new Array(closes.length).fill(null);
  if (!Number.isInteger(period) || period < 1) return out;
  for (let i = period; i < closes.length; i++) {
    let gain = 0;
    let loss = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = closes[j] - closes[j - 1];
      if (d > 0) gain += d;
      else loss -= d;
    }
    if (gain === 0 && loss === 0) out[i] = 50;
    else if (loss === 0) out[i] = 100;
    else if (gain === 0) out[i] = 0;
    else {
      const rs = gain / loss; // period cancels: (gain/period) / (loss/period)
      out[i] = 100 - 100 / (1 + rs);
    }
  }
  return out;
}

/**
 * Extreme (max or min) of the `window` values strictly BEFORE index i —
 * out[i] looks back at values[i-window .. i-1], never at values[i] itself,
 * so a breakout test at candle i uses only already-closed candles.
 * First defined at i === window.
 */
export function priorExtremeSeries(values, window, mode) {
  const out = new Array(values.length).fill(null);
  if (!Number.isInteger(window) || window < 1) return out;
  for (let i = window; i < values.length; i++) {
    let best = mode === 'max' ? -Infinity : Infinity;
    for (let j = i - window; j < i; j++) {
      best = mode === 'max' ? Math.max(best, values[j]) : Math.min(best, values[j]);
    }
    out[i] = best;
  }
  return out;
}

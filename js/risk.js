/**
 * Risk statistics for a completed backtest run.
 *
 * Everything here is derived by PoolProof from the engine's own output
 * (the equity curve and the closed-trade list) — none of it is a
 * CoinGecko field, and the UI labels it that way.
 *
 * Definitions (kept deliberately simple and stated in the UI):
 *  - Per-candle returns are equity[i] / equity[i-1] - 1 over the
 *    strategy equity curve. Volatility is the POPULATION standard
 *    deviation of those returns; the annualized figure multiplies by
 *    sqrt(candlesPerYear) and is only as good as that assumption
 *    (default 8,760 = hourly candles, 24 x 365).
 *  - Sharpe-like ratio = mean(per-candle return) / stdev(per-candle
 *    return) x sqrt(candlesPerYear), risk-free rate 0. It is "Sharpe-like"
 *    because it is computed on mark-to-market equity, not on realised
 *    daily portfolio returns.
 *  - Time in market: a candle counts as "in market" when the position is
 *    held at that candle's close. A trade entered at the open of candle e
 *    and exited by signal at the open of candle x covers closes e..x-1;
 *    a trade liquidated at the end of the data covers closes e..x.
 *  - A trade is a loss when its net PnL (after fees + slippage) is < 0.
 *    The longest losing streak counts consecutive losing closed trades.
 *
 * Any statistic that is not meaningful for a run (no trades, too few
 * equity points, zero variance) comes back as null so the UI can show
 * "—" instead of a fabricated number.
 */

function mean(values) {
  return values.reduce((a, v) => a + v, 0) / values.length;
}

function populationStdev(values, avg) {
  const variance = values.reduce((a, v) => a + (v - avg) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

/**
 * @param {{ trades: object[], equityCurve: object[] }} result engine output
 * @param {{ candlesPerYear?: number }} [opts] annualization assumption
 */
export function computeRiskStats(result, { candlesPerYear = 8760 } = {}) {
  const trades = result?.trades ?? [];
  const curve = result?.equityCurve ?? [];

  // ---- max drawdown over the equity curve -------------------------------
  let maxDrawdownPct = null;
  if (curve.length > 0) {
    let peak = -Infinity;
    let worst = 0;
    for (const pt of curve) {
      if (pt.equity > peak) peak = pt.equity;
      if (peak > 0) worst = Math.max(worst, ((peak - pt.equity) / peak) * 100);
    }
    maxDrawdownPct = worst;
  }

  // ---- per-candle returns -> volatility + Sharpe-like -------------------
  const returns = [];
  for (let i = 1; i < curve.length; i++) {
    const prev = curve[i - 1].equity;
    if (prev > 0) returns.push(curve[i].equity / prev - 1);
  }
  let volatilityPerCandlePct = null;
  let volatilityAnnualizedPct = null;
  let sharpeLike = null;
  if (returns.length >= 2) {
    const avg = mean(returns);
    const sd = populationStdev(returns, avg);
    volatilityPerCandlePct = sd * 100;
    volatilityAnnualizedPct = sd * Math.sqrt(candlesPerYear) * 100;
    if (sd > 0) sharpeLike = (avg / sd) * Math.sqrt(candlesPerYear);
  }

  // ---- trade-based figures ----------------------------------------------
  let worstTrade = null;
  let bestTrade = null;
  let avgTrade = null;
  let longestLosingStreak = null;
  if (trades.length > 0) {
    const pnls = trades.map((t) => t.netPnl);
    worstTrade = Math.min(...pnls);
    bestTrade = Math.max(...pnls);
    avgTrade = mean(pnls);
    let streak = 0;
    longestLosingStreak = 0;
    for (const pnl of pnls) {
      streak = pnl < 0 ? streak + 1 : 0;
      if (streak > longestLosingStreak) longestLosingStreak = streak;
    }
  }

  // ---- time in market -----------------------------------------------------
  let timeInMarketPct = null;
  if (curve.length > 0) {
    let held = 0;
    for (const t of trades) {
      held += t.exitReason === 'end-of-data'
        ? t.exitIndex - t.entryIndex + 1
        : t.exitIndex - t.entryIndex;
    }
    timeInMarketPct = (held / curve.length) * 100;
  }

  return {
    maxDrawdownPct,
    volatilityPerCandlePct,
    volatilityAnnualizedPct,
    sharpeLike,
    worstTrade,
    bestTrade,
    avgTrade,
    timeInMarketPct,
    longestLosingStreak,
    candlesPerYear,
  };
}

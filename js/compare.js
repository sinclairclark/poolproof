/**
 * Survivorship comparison — PoolProof's headline feature.
 *
 * The same strategy, with the same parameters, capital, position size and
 * cost assumptions, is run over two pool sets drawn from the SAME data:
 *   (a) only the pools whose status is 'active'
 *   (b) every pool, including the inactive / dead ones
 * and the aggregates are shown side by side. The sets are exactly
 * "status = active" vs "all" — no cherry-picking, no hand-selection.
 *
 * Aggregates are equal-weight per pool (each pool's net return % counts
 * once, regardless of its size) and are computed by PoolProof — they are
 * not CoinGecko fields. The win rate is pooled: total winning trades over
 * total trades across the set. Pools with no candles are listed in the
 * breakdown but excluded from the aggregates (a 0-candle pool has no
 * result to average).
 */
import { runBacktest } from './backtest.js';
import { fmtPct } from './format.js';

function median(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Aggregate the per-pool rows of one set. Pure — unit-testable. */
export function aggregateRows(rows) {
  const usable = rows.filter((r) => !r.noData);
  const returns = usable.map((r) => r.netReturnPct);
  const totalTrades = usable.reduce((a, r) => a + r.tradeCount, 0);
  const totalWins = usable.reduce((a, r) => a + r.wins, 0);
  return {
    poolCount: rows.length,
    poolsWithData: usable.length,
    avgNetReturnPct: returns.length ? returns.reduce((a, v) => a + v, 0) / returns.length : null,
    medianNetReturnPct: median(returns),
    totalTrades,
    winRatePct: totalTrades > 0 ? (totalWins / totalTrades) * 100 : null,
  };
}

/**
 * @param {Array<{ pool: object, candles: Array, status: string }>} entries
 * @param {object} backtestOpts forwarded to runBacktest (strategyId, params, capital, ...)
 * @returns {{ rows: object[], activeRows: object[], active: object, all: object }}
 */
export function runComparison(entries, backtestOpts) {
  const rows = entries.map(({ pool, candles, status }) => {
    if (!candles || candles.length === 0) {
      return {
        pool, status, candleCount: 0, noData: true,
        netReturnPct: null, tradeCount: 0, wins: 0, winRatePct: null,
      };
    }
    const { stats } = runBacktest(candles, backtestOpts);
    return {
      pool,
      status,
      candleCount: candles.length,
      noData: false,
      netReturnPct: stats.netReturnPct,
      tradeCount: stats.tradeCount,
      wins: stats.wins,
      winRatePct: stats.winRatePct,
    };
  });
  const activeRows = rows.filter((r) => r.status === 'active');
  return {
    rows,
    activeRows,
    active: aggregateRows(activeRows),
    all: aggregateRows(rows),
  };
}

/**
 * One plain-language headline generated from the two aggregate averages.
 * Pure — unit-testable.
 */
export function comparisonHeadline(activeAgg, allAgg, inactiveCount) {
  if (inactiveCount === 0) {
    return 'No inactive pools in this data — the active-only set and the full set are identical, so there is no survivorship gap to measure.';
  }
  if (activeAgg.avgNetReturnPct === null || allAgg.avgNetReturnPct === null) {
    return 'Not enough data to compare the two sets.';
  }
  const a = activeAgg.avgNetReturnPct;
  const b = allAgg.avgNetReturnPct;
  const delta = b - a;
  const deadWord = inactiveCount === 1 ? 'dead pool' : 'dead pools';
  if (Math.abs(delta) < 0.005) {
    return `Including the ${inactiveCount} ${deadWord} leaves the average result unchanged at ${fmtPct(a)} — no survivorship gap for this strategy on this data.`;
  }
  const verb = delta < 0 ? 'drops' : 'raises';
  return `Including the ${inactiveCount} ${deadWord} ${verb} the average result from ${fmtPct(a)} to ${fmtPct(b)} — a survivorship gap of ${fmtPct(delta)} that the active-only view hides.`;
}

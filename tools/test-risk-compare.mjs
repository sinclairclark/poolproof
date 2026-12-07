/**
 * Hand-check tests for js/risk.js + a real-snapshot run of js/compare.js.
 *
 * Every expected risk number below was computed by hand from the tiny
 * series in the test (arithmetic written out in comments), NOT copied
 * from the module's output. The comparison section runs all 3 strategies
 * over the bundled REAL snapshot and asserts the two sets differ only by
 * the inactive pools, with aggregates recomputed independently from the
 * per-pool rows.
 *
 * Run: node tools/test-risk-compare.mjs  (exit 1 on any failure)
 */
import { readFileSync } from 'node:fs';
import { computeRiskStats } from '../js/risk.js';
import { runComparison, aggregateRows, comparisonHeadline } from '../js/compare.js';
import { parseSnapshot, snapshotNow } from '../js/snapshot.js';
import { poolStatus, fmtPct } from '../js/format.js';
import { STRATEGIES } from '../js/strategies.js';

let failures = 0;
let checks = 0;
function approx(name, actual, expected, eps = 1e-9) {
  checks++;
  const ok = Number.isFinite(actual) && Math.abs(actual - expected) <= eps * Math.max(1, Math.abs(expected));
  if (!ok) { failures++; console.error(`FAIL ${name}: expected ${expected}, got ${actual}`); }
}
function eq(name, actual, expected) {
  checks++;
  if (actual !== expected) {
    failures++;
    console.error(`FAIL ${name}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}
function isTrue(name, cond) {
  checks++;
  if (!cond) { failures++; console.error(`FAIL ${name}`); }
}

const fakeResult = (equities, trades = []) => ({
  trades,
  equityCurve: equities.map((equity, i) => ({ t: i * 3600, equity, buyHold: equity })),
  stats: {},
});

// ------------------------------------------------------- max drawdown
// equity 100 -> 120 -> 90 -> 110 -> 60 -> 90
// running peak: 100, 120, 120, 120, 120, 120
// drawdowns:      0%,  0%, 25%, 8.33%, 50%, 25%   -> max = 50%
{
  const r = computeRiskStats(fakeResult([100, 120, 90, 110, 60, 90]));
  approx('dd max', r.maxDrawdownPct, 50);
  const up = computeRiskStats(fakeResult([100, 101, 102, 103]));
  approx('dd monotonic up = 0', up.maxDrawdownPct, 0);
  const empty = computeRiskStats(fakeResult([]));
  eq('dd empty curve null', empty.maxDrawdownPct, null);
  console.log('max drawdown ok');
}

// ------------------------------------------------------- time in market
// 10 candles. Trade 1: enter open[2], signal exit at open[5] -> held at
// closes 2,3,4 = 3 candles. Trade 2: enter open[7], end-of-data exit at
// close[9] -> held at closes 7,8,9 = 3 candles. Total 6/10 = 60%.
{
  const trades = [
    { entryIndex: 2, exitIndex: 5, exitReason: 'signal', netPnl: -10 },
    { entryIndex: 7, exitIndex: 9, exitReason: 'end-of-data', netPnl: 20 },
  ];
  const r = computeRiskStats(fakeResult(Array(10).fill(100), trades));
  approx('tim 60%', r.timeInMarketPct, 60);
  const flat = computeRiskStats(fakeResult(Array(10).fill(100)));
  approx('tim no trades = 0', flat.timeInMarketPct, 0);
  eq('tim empty curve null', computeRiskStats(fakeResult([])).timeInMarketPct, null);
  console.log('time in market ok');
}

// ------------------------------------------------------- trade stats + streak
// net PnLs: -10, +20, -30, +5 -> worst -30, best +20, avg -15/4 = -3.75,
// losing streaks: 1, reset, 1, reset -> longest 1
{
  const trades = [-10, 20, -30, 5].map((netPnl, i) => ({
    entryIndex: i * 2, exitIndex: i * 2 + 1, exitReason: 'signal', netPnl,
  }));
  const r = computeRiskStats(fakeResult([100, 100], trades));
  approx('worst trade', r.worstTrade, -30);
  approx('best trade', r.bestTrade, 20);
  approx('avg trade', r.avgTrade, -3.75);
  eq('streak 1', r.longestLosingStreak, 1);
}
// PnLs: -1, -2, +3, -4, -5, -6, 0, -7 -> streaks 2, reset, 3, reset (0 is
// not a loss), 1 -> longest 3
{
  const trades = [-1, -2, 3, -4, -5, -6, 0, -7].map((netPnl, i) => ({
    entryIndex: i * 2, exitIndex: i * 2 + 1, exitReason: 'signal', netPnl,
  }));
  eq('streak 3', computeRiskStats(fakeResult([100], trades)).longestLosingStreak, 3);
  const none = computeRiskStats(fakeResult([100, 100]));
  eq('worst null (0 trades)', none.worstTrade, null);
  eq('best null (0 trades)', none.bestTrade, null);
  eq('avg null (0 trades)', none.avgTrade, null);
  eq('streak null (0 trades)', none.longestLosingStreak, null);
  console.log('trade stats + streak ok');
}

// ------------------------------------------------------- volatility + Sharpe-like
// equity 100 -> 120 -> 90: returns +0.20, -0.25
// mean = -0.025; deviations +0.225, -0.225
// population variance = (0.225^2 + 0.225^2) / 2 = 0.050625 -> stdev 0.225
// per-candle vol = 22.5%; annualized = 0.225 * sqrt(8760) * 100
// Sharpe-like = (-0.025 / 0.225) * sqrt(8760)
{
  const r = computeRiskStats(fakeResult([100, 120, 90]));
  approx('vol per candle', r.volatilityPerCandlePct, 22.5);
  approx('vol annualized', r.volatilityAnnualizedPct, 0.225 * Math.sqrt(8760) * 100);
  approx('sharpe-like', r.sharpeLike, (-0.025 / 0.225) * Math.sqrt(8760));
  const flat = computeRiskStats(fakeResult([100, 100, 100]));
  approx('vol flat = 0', flat.volatilityPerCandlePct, 0);
  eq('sharpe flat null (zero stdev)', flat.sharpeLike, null);
  eq('vol single point null', computeRiskStats(fakeResult([100])).volatilityPerCandlePct, null);
  console.log('volatility + sharpe ok');
}

// ------------------------------------------------------- headline wording (unit)
{
  const drop = comparisonHeadline({ avgNetReturnPct: 10 }, { avgNetReturnPct: 4 }, 2);
  isTrue('headline drop mentions both', drop.includes(fmtPct(10)) && drop.includes(fmtPct(4)) && drop.includes('drops'));
  const raise = comparisonHeadline({ avgNetReturnPct: -5 }, { avgNetReturnPct: 2 }, 1);
  isTrue('headline raise', raise.includes('raises') && raise.includes('dead pool'));
  const same = comparisonHeadline({ avgNetReturnPct: 3 }, { avgNetReturnPct: 3 }, 2);
  isTrue('headline unchanged', same.includes('unchanged'));
  const none = comparisonHeadline({ avgNetReturnPct: 3 }, { avgNetReturnPct: 3 }, 0);
  isTrue('headline no inactive', none.includes('No inactive pools'));
  console.log('headline wording ok');
}

// ------------------------------------------------------- real snapshot comparison
const snap = parseSnapshot(JSON.parse(readFileSync(new URL('../data/snapshot.json', import.meta.url), 'utf8')));
const now = snapshotNow(snap);
const entries = snap.pools.map((pool) => ({
  pool,
  candles: snap.ohlcv[pool.address] ?? [],
  status: poolStatus(pool, now),
}));
const inactiveAddresses = entries.filter((e) => e.status === 'inactive').map((e) => e.pool.address).sort();
eq('snapshot pool count', entries.length, 8);
eq('snapshot active count', entries.filter((e) => e.status === 'active').length, 6);
eq('snapshot inactive count', inactiveAddresses.length, 2);
isTrue(
  'inactive are the two Meteora QST/SOL duplicates',
  inactiveAddresses.every((a) => ['E7NDNE6dGfZ9GCegojpgWATjLQNsrHt5jNTqA6dtYpU7', 'BaE7uwrXXtk6STzxWThEzwm5WUY8YL7FVy7DnQtDCw5q'].includes(a)),
);

const OPTS = { capital: 10_000, positionQuote: 1_000, feePct: 0.25, slippagePct: 0.1 };
const f2 = (v) => (v === null || v === undefined ? '—' : v.toFixed(2));

for (const strategyId of Object.keys(STRATEGIES)) {
  const cmp = runComparison(entries, { strategyId, params: {}, ...OPTS });
  const headline = comparisonHeadline(cmp.active, cmp.all, inactiveAddresses.length);

  // Sets differ ONLY by the inactive pools.
  eq(`${strategyId}: all rows`, cmp.rows.length, 8);
  eq(`${strategyId}: active rows`, cmp.activeRows.length, 6);
  const extra = cmp.rows.filter((r) => r.status !== 'active').map((r) => r.pool.address).sort();
  eq(`${strategyId}: all-minus-active = inactive set`, JSON.stringify(extra), JSON.stringify(inactiveAddresses));
  isTrue(`${strategyId}: every active row in all set`,
    cmp.activeRows.every((r) => cmp.rows.includes(r)));

  // Aggregates recomputed independently from the per-pool rows.
  for (const [label, rows, agg] of [['active', cmp.activeRows, cmp.active], ['all', cmp.rows, cmp.all]]) {
    const usable = rows.filter((r) => !r.noData);
    const rets = usable.map((r) => r.netReturnPct);
    const avg = rets.reduce((a, v) => a + v, 0) / rets.length;
    const sorted = [...rets].sort((a, b) => a - b);
    const med = sorted.length % 2 === 1 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
    const trades = usable.reduce((a, r) => a + r.tradeCount, 0);
    const wins = usable.reduce((a, r) => a + r.wins, 0);
    approx(`${strategyId}/${label} avg`, agg.avgNetReturnPct, avg);
    approx(`${strategyId}/${label} median`, agg.medianNetReturnPct, med);
    eq(`${strategyId}/${label} trades`, agg.totalTrades, trades);
    if (trades > 0) approx(`${strategyId}/${label} win rate`, agg.winRatePct, (wins / trades) * 100);
    else eq(`${strategyId}/${label} win rate null`, agg.winRatePct, null);
    // aggregateRows agrees with itself on the same rows
    eq(`${strategyId}/${label} aggregateRows poolCount`, aggregateRows(rows).poolCount, rows.length);
  }
  isTrue(`${strategyId}: headline generated`, headline.length > 20);

  console.log(`\n=== ${STRATEGIES[strategyId].name} (default params, fee 0.25%, slippage 0.1%) ===`);
  console.log(`Headline: ${headline}`);
  console.log('Set        Pools  Avg net %  Median %  Trades  Win %');
  for (const [label, agg] of [['active', cmp.active], ['all', cmp.all]]) {
    console.log(
      `${label.padEnd(9)}  ${String(agg.poolsWithData).padStart(5)}  ${f2(agg.avgNetReturnPct).padStart(9)}  ` +
      `${f2(agg.medianNetReturnPct).padStart(8)}  ${String(agg.totalTrades).padStart(6)}  ${f2(agg.winRatePct).padStart(5)}`,
    );
  }
  console.log('Per-pool:');
  for (const r of cmp.rows) {
    console.log(
      `  ${(r.pool.name || '').padEnd(14)} ${(r.pool.dex || '').padEnd(9)} ${r.status.padEnd(9)} ` +
      `candles ${String(r.candleCount).padStart(4)}  net ${f2(r.netReturnPct).padStart(9)}%  trades ${String(r.tradeCount).padStart(3)}  win ${f2(r.winRatePct).padStart(6)}%`,
    );
  }
}

console.log(`\n${checks} checks, ${failures} failure(s)`);
if (failures > 0) process.exit(1);
console.log('ALL RISK + COMPARISON TESTS PASSED');

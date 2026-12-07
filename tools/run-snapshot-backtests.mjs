/**
 * End-to-end snapshot run: every bundled snapshot pool x every strategy
 * (default params), once with realistic costs and once at zero cost.
 *
 * Sanity assertions (exit 1 on failure):
 *  - equity curve length matches the candle count, no NaN anywhere
 *  - trade PnL sums to the final equity change
 *  - costs never help: with-cost final equity <= zero-cost final equity
 *    (strictly less whenever at least one trade fired — signals do not
 *    depend on costs, and every costed trade nets strictly less than the
 *    same trade at zero cost)
 *
 * Run: node tools/run-snapshot-backtests.mjs
 */
import { readFileSync } from 'node:fs';
import { parseSnapshot } from '../js/snapshot.js';
import { runBacktest } from '../js/backtest.js';
import { STRATEGIES } from '../js/strategies.js';

const snap = parseSnapshot(JSON.parse(readFileSync(new URL('../data/snapshot.json', import.meta.url), 'utf8')));

const BASE = { capital: 10_000, positionQuote: 1_000 };
const COSTS = { feePct: 0.25, slippagePct: 0.1 };
const FREE = { feePct: 0, slippagePct: 0 };

let failures = 0;
function check(name, cond) {
  if (!cond) {
    failures++;
    console.error(`FAIL ${name}`);
  }
}

const fmt = (v, dp = 2) => (Number.isFinite(v) ? v.toFixed(dp) : '—');
console.log(`Snapshot: ${snap.meta.label} (fetched ${snap.meta.fetched_at})\n`);
console.log('Pool          Strategy            Trades  Net %     B&H %     Win %    Final equity  Total costs');
console.log('------------  ------------------  ------  --------  --------  -------  ------------  -----------');

for (const pool of snap.pools) {
  const candles = snap.ohlcv[pool.address] ?? [];
  for (const strategyId of Object.keys(STRATEGIES)) {
    const run = runBacktest(candles, { strategyId, params: {}, ...BASE, ...COSTS });
    const free = runBacktest(candles, { strategyId, params: {}, ...BASE, ...FREE });
    const s = run.stats;
    const tag = `${pool.name} / ${strategyId}`;

    check(`${tag}: equity length`, run.equityCurve.length === candles.length);
    check(
      `${tag}: no NaN in equity`,
      run.equityCurve.every((pt) => Number.isFinite(pt.equity) && Number.isFinite(pt.buyHold)),
    );
    check(
      `${tag}: no NaN in trades`,
      run.trades.every((t) => [t.qty, t.entryFill, t.exitFill, t.grossPnl, t.costs, t.netPnl].every(Number.isFinite)),
    );
    const pnlSum = run.trades.reduce((a, t) => a + t.netPnl, 0);
    check(`${tag}: pnl sums to equity`, Math.abs(s.finalEquity - (BASE.capital + pnlSum)) < 1e-6);
    check(`${tag}: same trades at zero cost`, free.trades.length === run.trades.length);
    check(`${tag}: costs do not help`, s.finalEquity <= free.stats.finalEquity + 1e-9);
    if (run.trades.length > 0) {
      check(`${tag}: costs strictly reduce equity`, s.finalEquity < free.stats.finalEquity - 1e-9);
    }

    console.log(
      `${pool.name.padEnd(12)}  ${STRATEGIES[strategyId].name.padEnd(18)}  ` +
        `${String(s.tradeCount).padStart(6)}  ${fmt(s.netReturnPct).padStart(8)}  ` +
        `${fmt(s.buyHoldReturnPct).padStart(8)}  ${fmt(s.winRatePct).padStart(7)}  ` +
        `${fmt(s.finalEquity).padStart(12)}  ${fmt(s.totalCosts).padStart(11)}`,
    );
  }
}

if (failures > 0) {
  console.error(`\n${failures} sanity failure(s)`);
  process.exit(1);
}
console.log('\nAll snapshot sanity checks passed.');

/**
 * Hand-check tests for the PoolProof backtest engine.
 *
 * Every expected number below was computed by hand from the candle series
 * (the arithmetic is written out in the test), NOT copied from engine
 * output. Run: node tools/test-backtest.mjs  (exit 1 on any failure)
 *
 * Engine contract being verified:
 *  - signal on close of candle i fills at the open of candle i+1
 *  - buys fill at raw*(1+slippage), sells at raw*(1-slippage)
 *  - fee = feePct of notional on each side, taken out of the proceeds
 *  - a position open at the end is liquidated at the last close
 */
import { runBacktest } from '../js/backtest.js';
import { smaSeries, rsiSeries, priorExtremeSeries } from '../js/indicators.js';

const T0 = 1_700_000_000;
const HOUR = 3600;

/** rows of [open, high, low, close] -> OHLCV candles with fixed volume. */
function makeCandles(rows) {
  return rows.map(([o, h, l, c], i) => [T0 + i * HOUR, o, h, l, c, 1000]);
}

let failures = 0;
let checks = 0;
function approx(name, actual, expected, eps = 1e-9) {
  checks++;
  const ok = Number.isFinite(actual) && Math.abs(actual - expected) <= eps * Math.max(1, Math.abs(expected));
  if (!ok) {
    failures++;
    console.error(`FAIL ${name}: expected ${expected}, got ${actual}`);
  }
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
  if (!cond) {
    failures++;
    console.error(`FAIL ${name}`);
  }
}

// ---------------------------------------------------------------- indicators
{
  const sma = smaSeries([1, 2, 3, 4], 2);
  eq('sma[0] null', sma[0], null);
  approx('sma[1]', sma[1], 1.5);
  approx('sma[3]', sma[3], 3.5);
  const rsiFlat = rsiSeries([5, 5, 5, 5], 3);
  approx('rsi flat = 50', rsiFlat[3], 50);
  const rsiUp = rsiSeries([1, 2, 3, 4], 3);
  approx('rsi all gains = 100', rsiUp[3], 100);
  const prior = priorExtremeSeries([5, 1, 4, 2], 2, 'max');
  eq('prior[1] null', prior[1], null);
  approx('prior max [2]', prior[2], 5);
  approx('prior max [3]', prior[3], 4);
  console.log('indicators ok');
}

// ------------------------------------------------- Test A: MA crossover, V
// closes 10 9 8 9 10 11 10 9 8 ; fast=2, slow=3
// SMA2:        9.5 8.5 8.5 9.5 10.5 10.5 9.5 8.5
// SMA3:            9   8.667 9  10  10.333 10  9
// golden cross at i=4 (8.5<=8.667, 9.5>9)  -> buy at open[5] = 10
// death  cross at i=7 (10.5>=10.333, 9.5<10) -> sell at open[8] = 9
const seriesA = makeCandles([
  [10, 10, 10, 10],
  [10, 10, 9, 9],
  [9, 9, 8, 8],
  [8, 9, 8, 9],
  [9, 10, 9, 10],
  [10, 11, 10, 11],
  [11, 11, 10, 10],
  [10, 10, 9, 9],
  [9, 9, 8, 8],
]);
{
  const r = runBacktest(seriesA, {
    strategyId: 'ma_cross', params: { fast: 2, slow: 3 },
    capital: 1000, positionQuote: 1000, feePct: 0, slippagePct: 0,
  });
  eq('A trade count', r.trades.length, 1);
  const t = r.trades[0];
  eq('A entry index', t.entryIndex, 5);
  approx('A entry fill', t.entryFill, 10);
  approx('A qty', t.qty, 100);
  eq('A exit index', t.exitIndex, 8);
  approx('A exit fill', t.exitFill, 9);
  approx('A net pnl', t.netPnl, -100);
  approx('A costs', t.costs, 0);
  eq('A exit reason', t.exitReason, 'signal');
  approx('A final equity', r.stats.finalEquity, 900);
  approx('A net return %', r.stats.netReturnPct, -10);
  approx('A buy&hold %', r.stats.buyHoldReturnPct, -20); // 100 units x close 8 = 800
  approx('A win rate', r.stats.winRatePct, 0);
  eq('A equity length', r.equityCurve.length, 9);
  approx('A equity[5] marked', r.equityCurve[5].equity, 1100); // 100 units x close 11
  approx('A equity[8]', r.equityCurve[8].equity, 900);
  console.log('Test A (MA crossover, zero costs) ok');
}

// ------------------------------------------- Test B: RSI mean reversion
// closes 10 9 8 7 8 9 10 ; period=3, oversold=30, exit>=50
// changes: -1 -1 -1 +1 +1 +1
// RSI[3] = 0            -> buy at open[4] = 7
// RSI[4] = 33.33 (hold), RSI[5] = 66.67 -> sell at open[6] = 9
const seriesB = makeCandles([
  [10, 10, 10, 10],
  [10, 10, 9, 9],
  [9, 9, 8, 8],
  [8, 8, 7, 7],
  [7, 8, 7, 8],
  [8, 9, 8, 9],
  [9, 10, 9, 10],
]);
{
  const r = runBacktest(seriesB, {
    strategyId: 'rsi_mr', params: { period: 3, oversold: 30, exitLevel: 50 },
    capital: 1000, positionQuote: 1000, feePct: 0, slippagePct: 0,
  });
  eq('B trade count', r.trades.length, 1);
  const t = r.trades[0];
  eq('B entry index', t.entryIndex, 4);
  approx('B entry fill', t.entryFill, 7);
  approx('B qty', t.qty, 1000 / 7);
  eq('B exit index', t.exitIndex, 6);
  approx('B exit fill', t.exitFill, 9);
  approx('B net pnl', t.netPnl, (1000 / 7) * 9 - 1000); // +285.714...
  approx('B final equity', r.stats.finalEquity, (1000 / 7) * 9);
  approx('B net return %', r.stats.netReturnPct, ((1000 / 7) * 9 - 1000) / 10);
  approx('B buy&hold %', r.stats.buyHoldReturnPct, 0); // 100 units x close 10 = 1000
  approx('B win rate', r.stats.winRatePct, 100);
  console.log('Test B (RSI mean reversion, zero costs) ok');
}

// ------------------------------------------- Test C: Donchian breakout
// entry channel 3, exit channel 2
// i=3: close 11 > max(high[0..2]) = 10.2        -> buy at open[4] = 11
// i=6: close 12 < min(low[4..5]) = min(12.8, 12.3) = 12.3 -> sell at open[7] = 12
const seriesC = makeCandles([
  [10, 10.2, 9.8, 10],
  [10, 10.2, 9.8, 10],
  [10, 10.2, 9.8, 10],
  [10, 11.2, 10.8, 11],
  [11, 13.2, 12.8, 13],
  [13, 13.2, 12.3, 12.5],
  [12.5, 12.6, 11.8, 12],
  [12, 12.1, 10.8, 11],
]);
{
  const r = runBacktest(seriesC, {
    strategyId: 'donchian', params: { entryChannel: 3, exitChannel: 2 },
    capital: 1000, positionQuote: 1000, feePct: 0, slippagePct: 0,
  });
  eq('C trade count', r.trades.length, 1);
  const t = r.trades[0];
  eq('C entry index', t.entryIndex, 4);
  approx('C entry fill', t.entryFill, 11);
  approx('C qty', t.qty, 1000 / 11);
  eq('C exit index', t.exitIndex, 7);
  approx('C exit fill', t.exitFill, 12);
  approx('C net pnl', t.netPnl, (1000 / 11) * 12 - 1000); // +90.909...
  approx('C net return %', r.stats.netReturnPct, ((1000 / 11) * 12 - 1000) / 10);
  approx('C buy&hold %', r.stats.buyHoldReturnPct, 10); // 100 units x close 11 = 1100
  approx('C win rate', r.stats.winRatePct, 100);
  console.log('Test C (Donchian breakout, zero costs) ok');
}

// ------------------------------------------- Test D: fees + slippage (series A, 1% / 1%)
// entry: raw 10 -> fill 10.10 ; fee 10.00 ; qty = 990 / 10.1
// exit:  raw 9  -> fill 8.91  ; proceeds = qty * 8.91 ; exit fee = 1% of proceeds
{
  const qty = 990 / 10.1;
  const proceeds = qty * 8.91;
  const exitFee = proceeds * 0.01;
  const entrySlip = qty * (10.1 - 10);
  const exitSlip = qty * (9 - 8.91);
  const totalCosts = 10 + exitFee + entrySlip + exitSlip;
  const grossPnl = qty * (9 - 10);
  const finalEquity = 1000 + grossPnl - totalCosts;

  const r = runBacktest(seriesA, {
    strategyId: 'ma_cross', params: { fast: 2, slow: 3 },
    capital: 1000, positionQuote: 1000, feePct: 1, slippagePct: 1,
  });
  eq('D trade count', r.trades.length, 1);
  const t = r.trades[0];
  approx('D entry fill', t.entryFill, 10.1);
  approx('D qty', t.qty, qty);
  approx('D entry fee', t.entryFee, 10);
  approx('D entry slippage', t.entrySlippageCost, entrySlip);
  approx('D exit fill', t.exitFill, 8.91);
  approx('D exit fee', t.exitFee, exitFee);
  approx('D exit slippage', t.exitSlippageCost, exitSlip);
  approx('D gross pnl', t.grossPnl, grossPnl);
  approx('D total costs', t.costs, totalCosts);
  approx('D net pnl', t.netPnl, grossPnl - totalCosts);
  approx('D final equity', r.stats.finalEquity, finalEquity);
  approx('D stats total costs', r.stats.totalCosts, totalCosts);

  const zero = runBacktest(seriesA, {
    strategyId: 'ma_cross', params: { fast: 2, slow: 3 },
    capital: 1000, positionQuote: 1000, feePct: 0, slippagePct: 0,
  });
  isTrue('D costs reduce return', r.stats.netReturnPct < zero.stats.netReturnPct);
  console.log('Test D (fees + slippage hand-check) ok');
}

// ------------------------------------------- Test E: end-of-data liquidation
// series B truncated after candle 4: bought at open[4] = 7, still holding,
// data ends -> forced sale at close[4] = 8.
{
  const truncated = seriesB.slice(0, 5);
  const r = runBacktest(truncated, {
    strategyId: 'rsi_mr', params: { period: 3, oversold: 30, exitLevel: 50 },
    capital: 1000, positionQuote: 1000, feePct: 0, slippagePct: 0,
  });
  eq('E trade count', r.trades.length, 1);
  const t = r.trades[0];
  eq('E exit reason', t.exitReason, 'end-of-data');
  eq('E exit index', t.exitIndex, 4);
  approx('E exit price', t.exitPrice, 8);
  approx('E net pnl', t.netPnl, (1000 / 7) * 8 - 1000); // +142.857...
  approx('E final equity', r.stats.finalEquity, (1000 / 7) * 8);
  approx('E last equity point = final', r.equityCurve[4].equity, (1000 / 7) * 8);
  console.log('Test E (end-of-data liquidation) ok');
}

// ------------------------------------------- Test F: flat series, no trades
{
  const flat = makeCandles(Array.from({ length: 30 }, () => [10, 10, 10, 10]));
  for (const [strategyId, params] of [
    ['ma_cross', { fast: 2, slow: 3 }],
    ['rsi_mr', { period: 3, oversold: 30, exitLevel: 50 }],
    ['donchian', { entryChannel: 3, exitChannel: 2 }],
  ]) {
    const r = runBacktest(flat, {
      strategyId, params, capital: 1000, positionQuote: 1000, feePct: 0, slippagePct: 0,
    });
    eq(`F ${strategyId} trades`, r.trades.length, 0);
    approx(`F ${strategyId} final`, r.stats.finalEquity, 1000);
    approx(`F ${strategyId} net %`, r.stats.netReturnPct, 0);
    approx(`F ${strategyId} bh %`, r.stats.buyHoldReturnPct, 0);
    eq(`F ${strategyId} win rate null`, r.stats.winRatePct, null);
    isTrue(`F ${strategyId} equity flat`, r.equityCurve.every((pt) => pt.equity === 1000 && pt.buyHold === 1000));
  }
  console.log('Test F (flat series, all strategies) ok');
}

// ------------------------------------------- Invariants on a wiggly series
{
  let seed = 42;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  let price = 100;
  const rows = [];
  for (let i = 0; i < 300; i++) {
    const o = price;
    const c = Math.max(1, o * (1 + (rand() - 0.48) * 0.06));
    rows.push([o, Math.max(o, c) * 1.01, Math.min(o, c) * 0.99, c]);
    price = c;
  }
  const candles = makeCandles(rows);
  for (const strategyId of ['ma_cross', 'rsi_mr', 'donchian']) {
    const r = runBacktest(candles, {
      strategyId, params: {}, capital: 10000, positionQuote: 1000, feePct: 0.25, slippagePct: 0.1,
    });
    eq(`inv ${strategyId} equity length`, r.equityCurve.length, candles.length);
    isTrue(`inv ${strategyId} equity finite`, r.equityCurve.every((pt) => Number.isFinite(pt.equity) && Number.isFinite(pt.buyHold)));
    isTrue(`inv ${strategyId} trades finite`, r.trades.every((t) => [t.qty, t.grossPnl, t.costs, t.netPnl].every(Number.isFinite)));
    isTrue(`inv ${strategyId} costs >= 0`, r.trades.every((t) => t.costs >= 0));
    const pnlSum = r.trades.reduce((a, t) => a + t.netPnl, 0);
    approx(`inv ${strategyId} pnl sums to equity`, r.stats.finalEquity, 10000 + pnlSum, 1e-6);
    approx(`inv ${strategyId} last point = final`, r.equityCurve[candles.length - 1].equity, r.stats.finalEquity, 1e-6);
  }
  console.log('Invariant checks ok');
}

console.log(`\n${checks} checks, ${failures} failure(s)`);
if (failures > 0) process.exit(1);
console.log('ALL HAND-CHECK TESTS PASSED');

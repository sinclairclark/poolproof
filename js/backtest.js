/**
 * Backtest engine — pure, deterministic, candle-by-candle.
 *
 * Execution model (deliberately simple, and exactly what the UI states):
 *  - A strategy signal is computed on the CLOSE of candle i.
 *  - The signal fills at the OPEN of candle i+1. A signal on the last
 *    candle never fills (there is no next candle).
 *  - If a position is still open when the data ends, it is liquidated at
 *    the LAST candle's close (exitReason 'end-of-data'), paying the normal
 *    exit fee + slippage.
 *  - Long-only spot: a buy spends a fixed quote amount (`positionQuote`,
 *    or all remaining cash if less) and receives base; a sell converts the
 *    whole position back to quote. No leverage, no shorting, one position
 *    at a time.
 *  - Costs: feePct of notional on EACH side, taken out of the proceeds.
 *    Slippage moves the fill against the trader: buys fill at
 *    raw * (1 + slippage), sells at raw * (1 - slippage).
 *  - Equity is marked to market at each candle's close (no exit costs
 *    assumed for the mark). Buy & hold invests the full capital at the
 *    first candle's open, paying the same entry fee + slippage, and is
 *    marked the same way.
 *
 * Everything returned is computed by PoolProof from candle data — none of
 * it is a CoinGecko field.
 */
import { STRATEGIES, resolveParams } from './strategies.js';

function checkAmount(name, value, { min = 0 } = {}) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < min) {
    throw new Error(`${name} must be a number of at least ${min}.`);
  }
  return n;
}

/**
 * @param {Array} candles rows of [tsSeconds, open, high, low, close, volume]
 * @param {object} opts { strategyId, params, capital, positionQuote, feePct, slippagePct }
 * @returns {{ trades: object[], equityCurve: object[], stats: object, assumptions: object }}
 */
export function runBacktest(candles, opts = {}) {
  const {
    strategyId,
    params = {},
    capital = 10_000,
    positionQuote = 1_000,
    feePct = 0.25,
    slippagePct = 0.1,
  } = opts;

  const strat = STRATEGIES[strategyId];
  if (!strat) throw new Error(`Unknown strategy "${strategyId}".`);
  const p = resolveParams(strategyId, params);
  const cap = checkAmount('Capital', capital, { min: 0 });
  const posQuote = checkAmount('Position size', positionQuote, { min: 0 });
  const feeRate = checkAmount('Fee %', feePct) / 100;
  const slipRate = checkAmount('Slippage %', slippagePct) / 100;
  if (feeRate >= 1) throw new Error('Fee % must be below 100.');
  if (slipRate >= 1) throw new Error('Slippage % must be below 100.');

  const assumptions = {
    strategyId,
    strategyName: strat.name,
    params: p,
    capital: cap,
    positionQuote: posQuote,
    feePct: Number(feePct),
    slippagePct: Number(slippagePct),
  };

  const n = candles.length;
  if (n === 0) {
    return {
      trades: [],
      equityCurve: [],
      stats: {
        capital: cap, finalEquity: cap, netPnl: 0, netReturnPct: 0,
        buyHoldFinal: cap, buyHoldReturnPct: 0,
        tradeCount: 0, wins: 0, winRatePct: null,
        totalFees: 0, totalSlippage: 0, totalCosts: 0, grossPnl: 0,
      },
      assumptions,
    };
  }

  const runner = strat.create(candles, p);

  // Buy & hold: all-in at the first candle's open, same entry costs.
  const bhFill = candles[0][1] * (1 + slipRate);
  const bhQty = bhFill > 0 ? (cap * (1 - feeRate)) / bhFill : 0;

  let cash = cap;
  let open = null; // { entryIndex, entryTime, entryPrice, entryFill, qty, entryFee, entrySlippageCost, spend }
  let pending = null; // signal from the previous close, fills at this open
  const trades = [];
  const equityCurve = [];

  function fillBuy(i) {
    const raw = candles[i][1];
    const fill = raw * (1 + slipRate);
    const spend = Math.min(posQuote, cash);
    if (spend <= 0 || fill <= 0) return;
    const entryFee = spend * feeRate;
    const qty = (spend - entryFee) / fill;
    cash -= spend;
    open = {
      entryIndex: i,
      entryTime: candles[i][0],
      entryPrice: raw,
      entryFill: fill,
      qty,
      entryFee,
      entrySlippageCost: qty * (fill - raw),
      spend,
    };
  }

  function fillSell(i, rawPrice, reason) {
    const fill = rawPrice * (1 - slipRate);
    const grossProceeds = open.qty * fill;
    const exitFee = grossProceeds * feeRate;
    const exitSlippageCost = open.qty * (rawPrice - fill);
    cash += grossProceeds - exitFee;
    const grossPnl = open.qty * rawPrice - open.qty * open.entryPrice;
    const costs = open.entryFee + exitFee + open.entrySlippageCost + exitSlippageCost;
    trades.push({
      entryIndex: open.entryIndex,
      entryTime: open.entryTime,
      entryPrice: open.entryPrice,
      entryFill: open.entryFill,
      qty: open.qty,
      spend: open.spend,
      exitIndex: i,
      exitTime: candles[i][0],
      exitPrice: rawPrice,
      exitFill: fill,
      grossPnl,
      entryFee: open.entryFee,
      exitFee,
      entrySlippageCost: open.entrySlippageCost,
      exitSlippageCost,
      costs,
      netPnl: grossPnl - costs,
      exitReason: reason,
    });
    open = null;
  }

  for (let i = 0; i < n; i++) {
    // 1) fill the pending signal from the previous close at this open
    if (pending === 'enter' && !open) fillBuy(i);
    else if (pending === 'exit' && open) fillSell(i, candles[i][1], 'signal');
    pending = null;

    // 2) mark to market at this close
    const close = candles[i][4];
    equityCurve.push({
      t: candles[i][0],
      equity: cash + (open ? open.qty * close : 0),
      buyHold: bhQty * close,
    });

    // 3) compute the signal on this close; it fills at the next open
    pending = runner.signalAt(i);
  }

  // Data ended mid-position: liquidate at the last close, normal exit costs.
  if (open) {
    const last = n - 1;
    fillSell(last, candles[last][4], 'end-of-data');
    equityCurve[last] = { t: candles[last][0], equity: cash, buyHold: equityCurve[last].buyHold };
  }

  const finalEquity = cash;
  const bhFinal = equityCurve[n - 1].buyHold;
  const wins = trades.filter((t) => t.netPnl > 0).length;
  const sum = (key) => trades.reduce((acc, t) => acc + t[key], 0);
  const totalFees = sum('entryFee') + sum('exitFee');
  const totalSlippage = sum('entrySlippageCost') + sum('exitSlippageCost');

  return {
    trades,
    equityCurve,
    stats: {
      capital: cap,
      finalEquity,
      netPnl: finalEquity - cap,
      netReturnPct: cap > 0 ? ((finalEquity - cap) / cap) * 100 : 0,
      buyHoldFinal: bhFinal,
      buyHoldReturnPct: cap > 0 ? ((bhFinal - cap) / cap) * 100 : 0,
      tradeCount: trades.length,
      wins,
      winRatePct: trades.length ? (wins / trades.length) * 100 : null,
      totalFees,
      totalSlippage,
      totalCosts: totalFees + totalSlippage,
      grossPnl: sum('grossPnl'),
    },
    assumptions,
  };
}

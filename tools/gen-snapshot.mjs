#!/usr/bin/env node
/**
 * Generates data/snapshot.json — a SMALL, clearly-labelled SAMPLE snapshot so
 * PoolProof runs offline with zero setup.
 *
 * Honesty rules baked in:
 *  - Every token/pool here is fictional (sample tickers, sample DEX).
 *  - The file's meta block says, in plain words, that this is a synthetic
 *    sample for the offline demo and must be replaced with live API captures.
 *  - Output is fully deterministic: same seed -> same bytes. Run it twice and
 *    diff to prove it.
 *
 * Usage: node tools/gen-snapshot.mjs [outPath]
 */
import { writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

// ---------- deterministic RNG (mulberry32) ----------
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- base58 (for well-formed-looking sample addresses) ----------
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function sampleAddress(rand, label) {
  const bytes = createHash('sha256').update(`poolproof-sample:${label}`).digest();
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) zeros++;
  let digits = [0];
  for (const byte of bytes) {
    let carry = byte;
    for (let i = 0; i < digits.length; i++) {
      const v = digits[i] * 256 + carry;
      digits[i] = v % 58;
      carry = Math.floor(v / 58);
    }
    while (carry > 0) { digits.push(carry % 58); carry = Math.floor(carry / 58); }
  }
  void rand; // address derives from the label hash only — stable across runs
  return '1'.repeat(zeros) + digits.reverse().map((d) => B58[d]).join('');
}

const round = (n, dp = 6) => {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
};

// ---------- candle generator ----------
function genCandles({ seed, endTs, count, startPrice, volatility, drift, volumeBase }) {
  const rand = mulberry32(seed);
  const startTs = endTs - (count - 1) * 3600;
  // pre-walk so the series *ends* near a sensible level relative to startPrice
  let price = startPrice;
  const candles = [];
  for (let i = 0; i < count; i++) {
    const t = startTs + i * 3600;
    const shock = (rand() * 2 - 1) * volatility;
    const open = price;
    const close = Math.max(open * (1 + drift + shock), open * 0.5);
    const high = Math.max(open, close) * (1 + rand() * volatility * 0.6);
    const low = Math.min(open, close) * (1 - rand() * volatility * 0.6);
    const volume = volumeBase * (0.4 + rand() * 1.2) * (1 + Math.abs(shock) * 40);
    candles.push([t, round(open), round(high), round(low), round(close), Math.round(volume)]);
    price = close;
  }
  return candles;
}

const AS_OF = Date.UTC(2026, 11, 7, 0, 0, 0) / 1000; // 2026-12-07T00:00:00Z

const addr = (label) => sampleAddress(null, label);

const kiteSol = {
  address: addr('pool:KITE/SOL'),
  name: 'KITE / SOL',
  pair: 'KITE/SOL',
  base_token: { symbol: 'KITE', name: 'Kite Sample Token', address: addr('token:KITE') },
  quote_token: { symbol: 'SOL', name: 'Wrapped SOL (sample)', address: addr('token:SOL') },
  dex: 'sampleswap',
  pool_created_at: '2026-10-19T14:23:00Z',
  reserve_in_usd: '182413.55',
  volume_usd: { h24: '46912.08', h6: '9104.44', h1: '1203.91' },
  price_change_percentage: { h24: '3.84', h6: '-1.12', h1: '0.42' },
  transactions: { h24: { buys: 412, sells: 358, buyers: 187, sellers: 164 } },
  gt_score: 71,
  fdv_usd: '912340.00',
  market_cap_usd: null,
  last_active_at: '2026-12-06T23:41:00Z',
};

const orbUsdc = {
  address: addr('pool:ORB/USDC'),
  name: 'ORB / USDC',
  pair: 'ORB/USDC',
  base_token: { symbol: 'ORB', name: 'Orb Sample Token', address: addr('token:ORB') },
  quote_token: { symbol: 'USDC', name: 'USD Coin (sample)', address: addr('token:USDC') },
  dex: 'sampleswap',
  pool_created_at: '2026-11-30T09:05:00Z',
  reserve_in_usd: '58207.31',
  volume_usd: { h24: '9841.57', h6: '1730.02', h1: '212.66' },
  price_change_percentage: { h24: '-6.21', h6: '-2.03', h1: '-0.35' },
  transactions: { h24: { buys: 96, sells: 121, buyers: 54, sellers: 61 } },
  gt_score: 54,
  fdv_usd: '301882.40',
  market_cap_usd: null,
  last_active_at: '2026-12-06T22:58:00Z',
};

const dustSol = {
  address: addr('pool:DUST/SOL'),
  name: 'DUST / SOL',
  pair: 'DUST/SOL',
  base_token: { symbol: 'DUST', name: 'Dust Sample Token', address: addr('token:DUST') },
  quote_token: { symbol: 'SOL', name: 'Wrapped SOL (sample)', address: addr('token:SOL') },
  dex: 'sampleswap',
  pool_created_at: '2026-08-14T03:17:00Z',
  reserve_in_usd: '311.86',
  volume_usd: { h24: '0.00', h6: '0.00', h1: '0.00' },
  price_change_percentage: { h24: '0.00', h6: '0.00', h1: '0.00' },
  transactions: { h24: { buys: 0, sells: 0, buyers: 0, sellers: 0 } },
  gt_score: 6,
  fdv_usd: '4021.00',
  market_cap_usd: null,
  last_active_at: '2026-10-22T11:02:00Z',
};

const snapshot = {
  meta: {
    kind: 'sample-snapshot',
    network: 'solana',
    label:
      'Sample snapshot for offline demo — synthetic sample data, NOT live market data. Replace with live API captures.',
    fetched_at: '2026-12-07',
    generated_by: 'tools/gen-snapshot.mjs (seeded RNG, deterministic)',
    ohlcv_timeframe: 'hour',
    ohlcv_note:
      'Candles are generated with a seeded random walk so the demo is deterministic. They are shaped like real OHLCV rows [timestamp, open, high, low, close, volume_usd] but are not trades from any real pool.',
  },
  pools: [kiteSol, orbUsdc, dustSol],
  ohlcv: {
    [kiteSol.address]: genCandles({
      seed: 1337, endTs: AS_OF, count: 200,
      startPrice: 0.4213, volatility: 0.018, drift: 0.0004, volumeBase: 1900,
    }),
    [orbUsdc.address]: genCandles({
      seed: 4242, endTs: AS_OF, count: 120,
      startPrice: 1.87, volatility: 0.024, drift: -0.0006, volumeBase: 420,
    }),
    // dead pool: short, stale series ending at its last activity
    [dustSol.address]: genCandles({
      seed: 777, endTs: Date.UTC(2026, 9, 22, 11, 0, 0) / 1000, count: 48,
      startPrice: 0.0031, volatility: 0.05, drift: -0.004, volumeBase: 14,
    }),
  },
};

const out = process.argv[2] ?? new URL('../data/snapshot.json', import.meta.url).pathname;
writeFileSync(out, JSON.stringify(snapshot, null, 2) + '\n');
console.log(`wrote ${out}`);

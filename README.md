# PoolProof

**Backtest Solana DEX pool strategies on real CoinGecko data — dead pools included — before you put a single lamport in.**

PoolProof finds Solana liquidity pools, pulls their real price history from
the CoinGecko API, and lets you test rule-based strategies against what each
pool *actually did*. It is deliberately honest about the two things most
backtests hide: trading costs (fees + slippage are charged on every trade)
and survivorship bias (pools that died are in the data, and you can measure
exactly how much prettier the results look when you leave them out).

Every number on screen is labelled by where it came from: market data is
CoinGecko's; anything PoolProof derives itself is stamped
**"computed by PoolProof — not a CoinGecko field"**.

- 100% static site — no server, no build step, no accounts, nothing to install.
- Bring-your-own-key: paste your CoinGecko API key in Settings; it lives
  only in your browser's localStorage.
- No key? The app boots into a bundled **live snapshot** — a dated capture of
  real CoinGecko API responses — so the full demo works instantly, offline.

Data by [CoinGecko](https://www.coingecko.com).

## Live demo

<!-- Pages URL is filled in once GitHub Pages is enabled for this repo. -->
**Live demo: https://sinclairclark.github.io/poolproof/**
**Demo video (1:40, narrated): https://sinclairclark.github.io/poolproof/docs/demo-video.mp4**
The snapshot demo below works with no key and no network.

## What it does

- **Pool finder — including inactive pools.** Browse and search Solana pools
  (live mode: CoinGecko megafilter + search; snapshot mode: the bundled
  capture). Pools with zero recent volume are shown and flagged inactive
  instead of being silently dropped — dead pools are the whole point.
- **Strategy lab.** Pick a pool and run one of three rule-based strategies
  over its real hourly OHLCV history:
  - **MA crossover** (fast/slow moving-average cross)
  - **RSI mean reversion** (enter oversold, exit on recovery)
  - **Donchian breakout** (entry/exit channel break)
  Every run shows the equity curve against buy-and-hold, the full trade log,
  and the assumptions used.
- **Honest costs.** A fee % and a slippage % are charged on *each side* of
  every trade, deducted from proceeds, and printed next to the results —
  change them and watch the "winning" strategy change.
- **Risk panel.** Max drawdown, volatility (per-candle and annualised), and
  a Sharpe-like ratio for every run, all stamped as PoolProof-computed.
- **Survivorship comparison.** One click runs the same strategy across
  (a) active pools only and (b) every pool including the dead ones, and
  states the gap in plain language — e.g. how much of the average return
  exists only because the losers were excluded.

## Quick start

No build step. Clone and open:

```bash
git clone https://github.com/sinclairclark/poolproof.git
cd poolproof
open index.html        # macOS
xdg-open index.html    # Linux
```

…or serve the folder statically (recommended, so `fetch` of the snapshot
behaves identically everywhere):

```bash
python3 -m http.server 8000
# then visit http://localhost:8000
```

Any static host works (GitHub Pages, Netlify, Vercel static, …) — deploy the
folder as-is. The app opens in snapshot mode: 8 real Solana pools captured
from the CoinGecko API on 2026-12-07 (6 active, 2 dead), with hourly candles,
ready to backtest with no key and no network.

### Optional: live mode with your CoinGecko API key

1. Click **⚙ API key settings** in the top bar.
2. Choose **Pro** or **Demo**, paste your key, hit **Test connection**, then
   **Save key**.
3. Flip the mode toggle to **Live API (your key)**.

The key is stored only in that browser's localStorage and is sent only to
CoinGecko, as the flavour's API-key header. There is no `.env` at runtime
(see `.env.example` for why the file exists). **Never commit a real key** —
this repo contains none, by design.

## How CoinGecko API is used

PoolProof is built on the CoinGecko API (Pro base
`https://pro-api.coingecko.com/api/v3`, Demo supported too), specifically
the on-chain (GeckoTerminal) endpoints implemented in `js/api.js`:

| Purpose | Endpoint |
|---|---|
| Key / connectivity check | `GET /ping` |
| Pool discovery with filters | `GET /onchain/megafilter` |
| Pool search | `GET /onchain/search/pools` |
| Pool detail | `GET /onchain/networks/solana/pools/{address}` |
| Price history (backtest input) | `GET /onchain/networks/solana/pools/{address}/ohlcv/{timeframe}` (paged with `before_timestamp`) |
| Token metadata | `GET /onchain/networks/solana/tokens/{address}/info` |
| Spot token prices | `GET /onchain/simple/networks/solana/token_price/{addresses}` |
| Trending pools | `GET /onchain/networks/solana/trending_pools` |

The bundled snapshot (`data/snapshot.json`) was captured with the same API
(pool details, base-token info, and hourly OHLCV) by
`tools/capture-snapshot.py`; dead pools were found by paging OHLCV backwards
with `before_timestamp` to their last trades.

Live calls are cached in memory for 60s, and any live failure degrades
gracefully to the bundled snapshot with a plain-language notice — the app
never fails silently or shows stale data without saying so.

Attribution: market data is CoinGecko's — **Data by CoinGecko**. Fields that
come straight from the API are shown as-is; metrics PoolProof computes
itself (pool active/inactive status, all backtest and risk figures) always
carry the "computed by PoolProof" stamp.

## How Solana is used

All market data in PoolProof is Solana on-chain data served by CoinGecko's
on-chain API:

- **Network scope:** every query is scoped to Solana pools and tokens — any
  Solana DEX the API indexes (Raydium, Orca, and others).
- **Pool identity:** pools and tokens are referenced by their Solana
  addresses (base58) throughout — the same addresses you'd paste into a
  block explorer or your wallet.
- **Pairs & prices:** pairs are read in their native quote tokens (SOL,
  USDC, …); USD figures are CoinGecko's USD conversions of on-chain pool
  prices, and backtests run on hourly OHLCV candles of Solana pools.
- PoolProof is read-only market analysis: it never connects a wallet, never
  asks for a seed phrase, and never signs transactions.

## Honesty notes

- **Computed figures are PoolProof's, not CoinGecko fields.** Returns,
  drawdown, volatility, Sharpe-like ratios, trade logs, and the
  active/inactive pool status are computed by PoolProof from CoinGecko
  market data and are labelled as such in the UI.
- **The snapshot is a dated capture of real API responses**, fetched
  **2026-12-07** — real market data exactly as the API returned it at
  capture time, frozen since. It is not live data and the UI says so.
- **Backtests are simulations, not advice.** Past pool prices do not
  predict future returns; fee/slippage defaults (0.25% / 0.1% per side) are
  assumptions you can change, printed with every result.

## Screenshots

Captured from the live demo (snapshot mode, real CoinGecko data):

![Pool finder — all 8 pools, including the dead ones](docs/screenshots/01-pool-finder.png)

_Pool finder — every pool in the snapshot, active and dead alike._

![Dead pool detail — QST/SOL (Meteora), inactive](docs/screenshots/02-dead-pool.png)

_A dead pool, kept in the data: QST/SOL on Meteora — $0.00 volume in 24h,
flagged **inactive**, with its last 107 hourly candles still charted._

![Strategy lab — MA crossover backtest on QST/SOL](docs/screenshots/03-strategy-lab.png)

_Strategy lab — MA crossover on QST/SOL: net return vs buy & hold, the risk
panel, the equity curve, and the trade log with per-trade costs._

![Survivorship comparison — active-only vs all pools](docs/screenshots/04-survivorship.png)

_Survivorship comparison — the same strategy over active pools only vs all
pools including the dead ones: a −3.73% gap the active-only view hides._

## Project layout

```
index.html            the whole app shell
css/styles.css        dark trading-tool theme
js/
  config.js           API bases, storage keys, constants
  store.js            state + localStorage (key, flavour, mode)
  api.js              CoinGecko client: cache, errors, normalization
  snapshot.js         loads/validates data/snapshot.json
  datasource.js       snapshot/live unification + graceful fallback
  chart.js            hand-rolled canvas candlestick + equity charts
  format.js           number/date formatting + status heuristic
  indicators.js       MA / RSI / Donchian indicators
  strategies.js       the three strategy definitions
  backtest.js         candle-by-candle backtest engine (fees + slippage)
  risk.js             drawdown / volatility / Sharpe-like stats
  compare.js          survivorship comparison (active-only vs all pools)
  app.js              UI wiring
data/snapshot.json    real CoinGecko capture, 2026-12-07 (8 pools, 2 dead)
tools/
  capture-snapshot.py     re-capture the snapshot from the live API
  gen-snapshot.mjs        deterministic synthetic sample (dev/testing)
  test-backtest.mjs       strategy-lab test suite
  test-risk-compare.mjs   risk + survivorship test suite
```

## About this project

PoolProof was built from scratch during **1–15 December 2026** for the
**Long Tail** hackathon (CoinGecko API × Superteam), Trading & Financial
Markets track.

## License

MIT. Market data © CoinGecko — see their terms for data usage.

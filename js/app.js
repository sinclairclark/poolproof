/**
 * PoolProof UI wiring: mode toggle, settings (BYO key), pool finder table,
 * pool detail + candle chart. All data flows through datasource.js so the
 * snapshot/live/fallback story lives in exactly one place.
 */
import { createApiClient, ApiError } from './api.js';
import { createDataSource } from './datasource.js';
import { drawCandles, drawEquityCurve } from './chart.js';
import { runBacktest } from './backtest.js';
import { computeRiskStats } from './risk.js';
import { runComparison, comparisonHeadline } from './compare.js';
import { STRATEGIES } from './strategies.js';
import { fmtUsd, fmtSignedUsd, fmtPrice, fmtPct, fmtDate, fmtAxisTime, poolStatus } from './format.js';
import { state, setMode, saveKey, clearKey, selectPool, setSource } from './store.js';

const $ = (id) => document.getElementById(id);
const els = {
  banner: $('dataBanner'),
  notice: $('notice'),
  modeSnapshot: $('modeSnapshot'),
  modeLive: $('modeLive'),
  keyStatus: $('keyStatus'),
  search: $('search'),
  poolRows: $('poolRows'),
  poolCount: $('poolCount'),
  detailEmpty: $('detailEmpty'),
  detailBody: $('detailBody'),
  detailTitle: $('detailTitle'),
  detailSource: $('detailSource'),
  detailMeta: $('detailMeta'),
  chart: $('chart'),
  chartCaption: $('chartCaption'),
  overlay: $('settingsOverlay'),
  keyInput: $('keyInput'),
  keyFlavour: $('keyFlavour'),
  testResult: $('testResult'),
  labStrategy: $('labStrategy'),
  labParams: $('labParams'),
  labBlurb: $('labBlurb'),
  labCapital: $('labCapital'),
  labPosition: $('labPosition'),
  labFee: $('labFee'),
  labSlippage: $('labSlippage'),
  labRun: $('labRun'),
  labResults: $('labResults'),
  labAssumptions: $('labAssumptions'),
  statGrid: $('statGrid'),
  riskGrid: $('riskGrid'),
  cmpStrategy: $('cmpStrategy'),
  cmpParams: $('cmpParams'),
  cmpBlurb: $('cmpBlurb'),
  cmpCapital: $('cmpCapital'),
  cmpPosition: $('cmpPosition'),
  cmpFee: $('cmpFee'),
  cmpSlippage: $('cmpSlippage'),
  cmpRun: $('cmpRun'),
  cmpResults: $('cmpResults'),
  cmpHeadline: $('cmpHeadline'),
  cmpAssumptions: $('cmpAssumptions'),
  cmpActiveHead: $('cmpActiveHead'),
  cmpAllHead: $('cmpAllHead'),
  cmpAggRows: $('cmpAggRows'),
  cmpPoolRows: $('cmpPoolRows'),
  cmpNote: $('cmpNote'),
  equityChart: $('equityChart'),
  equityCaption: $('equityCaption'),
  tradeRows: $('tradeRows'),
  tradeEmpty: $('tradeEmpty'),
};

let noticeTimer = null;
function showNotice(msg) {
  els.notice.textContent = msg;
  els.notice.classList.remove('hidden');
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => els.notice.classList.add('hidden'), 12000);
}

const api = createApiClient({
  getKey: () => state.apiKey,
  getFlavour: () => state.keyFlavour,
});
const ds = createDataSource({ api, getMode: () => state.mode, onNotice: showNotice });

let pools = [];
let poolsNow = Date.now() / 1000; // reference clock for status (snapshot clock in snapshot mode)
let currentCandles = [];
let currentPool = null;
let paramInputs = [];
let lastEquity = [];

// ---------- rendering ----------

function renderChrome() {
  els.modeSnapshot.classList.toggle('active', state.mode === 'snapshot');
  els.modeLive.classList.toggle('active', state.mode === 'live');
  els.keyStatus.textContent = state.apiKey ? '🔑 key saved in this browser' : 'no key saved';
  if (state.source === 'live') {
    els.banner.className = 'banner banner-live';
    els.banner.textContent = 'Live data — served by the CoinGecko API with your key.';
  } else {
    const m = state.snapshotMeta;
    els.banner.className = 'banner banner-snapshot';
    els.banner.textContent = m
      ? `Snapshot data · fetched ${m.fetched_at} · ${m.label}${state.source === 'snapshot-fallback' ? ' (live API unavailable — see notice above)' : ''}`
      : 'Snapshot data · loading…';
  }
}

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function renderTable() {
  els.poolRows.replaceChildren();
  for (const pool of pools) {
    const tr = document.createElement('tr');
    tr.tabIndex = 0;
    if (pool.address === state.selectedPoolAddress) tr.classList.add('selected');
    const status = poolStatus(pool, poolsNow);
    tr.append(
      el('td', pool.name || pool.address),
      el('td', `${pool.base_token?.symbol ?? '?'} / ${pool.quote_token?.symbol ?? '?'}`),
      el('td', fmtDate(pool.pool_created_at)),
      el('td', fmtUsd(pool.reserve_in_usd), 'num'),
      el('td', fmtUsd(pool.volume_usd?.h24), 'num'),
    );
    const statusTd = el('td');
    statusTd.append(el('span', status, `pill pill-${status}`));
    tr.append(statusTd);
    const open = () => selectAndRender(pool);
    tr.addEventListener('click', open);
    tr.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
    els.poolRows.append(tr);
  }
  els.poolCount.textContent = `${pools.length} pool${pools.length === 1 ? '' : 's'} · source: ${state.source}`;
}

function metaRow(term, valueNode) {
  const wrap = document.createElement('div');
  wrap.append(el('dt', term), valueNode);
  return wrap;
}

function metaText(term, text) {
  return metaRow(term, el('dd', text));
}

async function selectAndRender(pool) {
  selectPool(pool.address);
  renderTable();
  const { candles, source } = await ds.getOhlcv(pool);
  currentCandles = candles;
  currentPool = pool;
  resetLab();

  els.detailEmpty.classList.add('hidden');
  els.detailBody.classList.remove('hidden');
  els.detailTitle.textContent = pool.name || pool.address;
  els.detailSource.textContent =
    source === 'live' ? 'candles: CoinGecko API (live)' : 'candles: bundled snapshot';

  const status = poolStatus(pool, poolsNow);
  const statusDd = el('dd');
  const pill = el('span', status, `pill pill-${status}`);
  const tag = el('span', 'computed by PoolProof — not a CoinGecko field', 'computed-tag');
  statusDd.append(pill, document.createTextNode(' '), tag);

  els.detailMeta.replaceChildren(
    metaText('Pair', `${pool.base_token?.symbol ?? '?'} / ${pool.quote_token?.symbol ?? '?'}`),
    metaText('DEX', pool.dex || '—'),
    metaText('Created', fmtDate(pool.pool_created_at)),
    metaText('Reserve (USD)', fmtUsd(pool.reserve_in_usd)),
    metaText('Volume 24h (USD)', fmtUsd(pool.volume_usd?.h24)),
    metaText('Price change 24h', fmtPct(pool.price_change_percentage?.h24)),
    metaText('GT score', Number.isFinite(Number(pool.gt_score)) ? Number(pool.gt_score).toFixed(1) : '—'),
    metaText('Pool address', pool.address),
    metaRow('Status', statusDd),
  );

  els.chartCaption.textContent = candles.length
    ? `${candles.length} hourly candles · ${fmtDate(candles[0][0])} → ${fmtDate(candles[candles.length - 1][0])} · source: ${source}`
    : 'No candles available for this pool from the current source.';
  drawCandles(els.chart, candles);
}

// ---------- strategy lab ----------

function buildStrategyOptions() {
  els.labStrategy.replaceChildren();
  for (const [id, strat] of Object.entries(STRATEGIES)) {
    const opt = document.createElement('option');
    opt.value = id;
    opt.textContent = strat.name;
    els.labStrategy.append(opt);
  }
  buildParamInputs();
}

function buildParamInputs() {
  const strat = STRATEGIES[els.labStrategy.value];
  els.labParams.replaceChildren();
  paramInputs = strat.params.map((spec) => {
    const label = el('label', undefined, 'field');
    const input = document.createElement('input');
    input.type = 'number';
    input.value = spec.default;
    if (spec.min !== undefined) input.min = spec.min;
    if (spec.max !== undefined) input.max = spec.max;
    input.step = spec.step ?? 'any';
    input.dataset.key = spec.key;
    label.append(el('span', spec.label), input);
    els.labParams.append(label);
    return input;
  });
  els.labBlurb.textContent = strat.blurb;
}

function resetLab() {
  lastEquity = [];
  els.labResults.classList.add('hidden');
}

function inputNumber(input) {
  const raw = input.value.trim();
  return raw === '' ? NaN : Number(raw);
}

function statCard(label, valueText, valueClass, subText) {
  const card = el('div', undefined, 'stat-card');
  const labelEl = el('div', undefined, 'stat-label');
  labelEl.append(
    document.createTextNode(label),
    document.createTextNode(' '),
    el('span', 'computed by PoolProof', 'computed-tag'),
  );
  card.append(labelEl, el('div', valueText, `stat-value${valueClass ? ` ${valueClass}` : ''}`));
  if (subText) card.append(el('div', subText, 'stat-sub'));
  return card;
}

function pctClass(v) {
  return v > 0 ? 'pos' : v < 0 ? 'neg' : '';
}

function renderLabResults(result) {
  const { stats, assumptions } = result;
  const paramText = Object.entries(assumptions.params)
    .map(([k, v]) => `${k} ${v}`)
    .join(' · ');
  els.labAssumptions.textContent =
    `${assumptions.strategyName} (${paramText}) · Capital ${fmtUsd(assumptions.capital)} · ` +
    `Position ${fmtUsd(assumptions.positionQuote)} per trade · Fee ${assumptions.feePct}% and ` +
    `slippage ${assumptions.slippagePct}% applied on every entry and exit · ` +
    `Prices in the log are fill prices (after slippage) · Equity is marked at each candle close.`;

  els.statGrid.replaceChildren(
    statCard(
      'Net return',
      fmtPct(stats.netReturnPct),
      pctClass(stats.netReturnPct),
      `Final equity ${fmtUsd(stats.finalEquity)} · net PnL ${fmtSignedUsd(stats.netPnl)}`,
    ),
    statCard(
      'Buy & hold return',
      fmtPct(stats.buyHoldReturnPct),
      pctClass(stats.buyHoldReturnPct),
      `Final ${fmtUsd(stats.buyHoldFinal)} over the same window`,
    ),
    statCard('Trades', String(stats.tradeCount), '', `${stats.wins} winning`),
    statCard(
      'Win rate',
      stats.winRatePct === null ? '—' : fmtPct(stats.winRatePct),
      '',
      stats.tradeCount ? 'share of closed trades with net PnL > 0' : 'no closed trades',
    ),
    statCard(
      'Total costs',
      fmtUsd(stats.totalCosts),
      '',
      `fees ${fmtUsd(stats.totalFees)} + slippage ${fmtUsd(stats.totalSlippage)}`,
    ),
  );

  const risk = computeRiskStats(result);
  const dash = '—';
  const plainPct = (v) => (v === null ? dash : `${v.toFixed(2)}%`);
  const noTrades = stats.tradeCount === 0;
  els.riskGrid.replaceChildren(
    statCard(
      'Max drawdown',
      plainPct(risk.maxDrawdownPct),
      '',
      'deepest peak-to-trough fall of the equity curve',
    ),
    statCard(
      'Volatility (annualized)',
      plainPct(risk.volatilityAnnualizedPct),
      '',
      risk.volatilityPerCandlePct === null
        ? 'not enough equity points'
        : `per-candle ${risk.volatilityPerCandlePct.toFixed(3)}% · stdev of per-candle returns × √${risk.candlesPerYear.toLocaleString('en-US')} (assumes hourly candles)`,
    ),
    statCard(
      'Sharpe-like ratio',
      risk.sharpeLike === null ? dash : risk.sharpeLike.toFixed(2),
      risk.sharpeLike === null ? '' : pctClass(risk.sharpeLike),
      'mean ÷ stdev of per-candle returns, annualized, risk-free rate 0',
    ),
    statCard(
      'Worst trade',
      risk.worstTrade === null ? dash : fmtSignedUsd(risk.worstTrade),
      risk.worstTrade === null ? '' : pctClass(risk.worstTrade),
      noTrades ? 'no closed trades' : 'smallest single-trade net PnL',
    ),
    statCard(
      'Best trade',
      risk.bestTrade === null ? dash : fmtSignedUsd(risk.bestTrade),
      risk.bestTrade === null ? '' : pctClass(risk.bestTrade),
      noTrades ? 'no closed trades' : 'largest single-trade net PnL',
    ),
    statCard(
      'Average trade',
      risk.avgTrade === null ? dash : fmtSignedUsd(risk.avgTrade),
      risk.avgTrade === null ? '' : pctClass(risk.avgTrade),
      noTrades ? 'no closed trades' : 'mean net PnL per closed trade',
    ),
    statCard(
      'Time in market',
      risk.timeInMarketPct === null ? dash : `${risk.timeInMarketPct.toFixed(1)}%`,
      '',
      'share of candles holding a position at the close',
    ),
    statCard(
      'Longest losing streak',
      risk.longestLosingStreak === null ? dash : String(risk.longestLosingStreak),
      '',
      noTrades ? 'no closed trades' : 'consecutive closed trades with net PnL < 0',
    ),
  );

  // Unhide BEFORE drawing: the equity canvas needs a non-zero clientWidth,
  // which it only has once #labResults is visible.
  els.labResults.classList.remove('hidden');
  lastEquity = result.equityCurve;
  drawEquityCurve(els.equityChart, lastEquity);
  els.equityCaption.textContent = lastEquity.length
    ? `${lastEquity.length} hourly points · ${fmtDate(lastEquity[0].t)} → ${fmtDate(lastEquity[lastEquity.length - 1].t)} · candles source: ${state.source}`
    : 'No equity points for this window.';

  els.tradeRows.replaceChildren();
  result.trades.forEach((t, idx) => {
    const tr = document.createElement('tr');
    const entryTd = el('td', fmtAxisTime(t.entryTime));
    entryTd.title = `raw price ${fmtPrice(t.entryPrice)}`;
    const exitTd = el('td', fmtAxisTime(t.exitTime));
    exitTd.title = `raw price ${fmtPrice(t.exitPrice)}`;
    tr.append(
      el('td', String(idx + 1)),
      entryTd,
      el('td', fmtPrice(t.entryFill), 'num'),
      exitTd,
      el('td', fmtPrice(t.exitFill), 'num'),
      el('td', t.qty.toPrecision(4), 'num'),
      el('td', fmtSignedUsd(t.grossPnl), `num ${pctClass(t.grossPnl)}`),
      el('td', fmtUsd(t.costs), 'num'),
      el('td', fmtSignedUsd(t.netPnl), `num ${pctClass(t.netPnl)}`),
      el('td', t.exitReason === 'end-of-data' ? 'End of data (forced)' : 'Signal'),
    );
    els.tradeRows.append(tr);
  });
  els.tradeEmpty.classList.toggle('hidden', result.trades.length > 0);
}

function runLab() {
  if (!currentPool || !currentCandles.length) {
    showNotice('Pick a pool with candles first, then run the backtest.');
    return;
  }
  const params = {};
  for (const input of paramInputs) params[input.dataset.key] = inputNumber(input);
  try {
    const result = runBacktest(currentCandles, {
      strategyId: els.labStrategy.value,
      params,
      capital: inputNumber(els.labCapital),
      positionQuote: inputNumber(els.labPosition),
      feePct: inputNumber(els.labFee),
      slippagePct: inputNumber(els.labSlippage),
    });
    renderLabResults(result);
  } catch (err) {
    showNotice(`Backtest failed: ${err.message}`);
  }
}

els.labStrategy.addEventListener('change', buildParamInputs);
els.labRun.addEventListener('click', runLab);

// ---------- survivorship comparison ----------

let cmpParamInputs = [];

function buildCompareOptions() {
  els.cmpStrategy.replaceChildren();
  for (const [id, strat] of Object.entries(STRATEGIES)) {
    const opt = document.createElement('option');
    opt.value = id;
    opt.textContent = strat.name;
    els.cmpStrategy.append(opt);
  }
  buildCompareParamInputs();
}

function buildCompareParamInputs() {
  const strat = STRATEGIES[els.cmpStrategy.value];
  els.cmpParams.replaceChildren();
  cmpParamInputs = strat.params.map((spec) => {
    const label = el('label', undefined, 'field');
    const input = document.createElement('input');
    input.type = 'number';
    input.value = spec.default;
    if (spec.min !== undefined) input.min = spec.min;
    if (spec.max !== undefined) input.max = spec.max;
    input.step = spec.step ?? 'any';
    input.dataset.key = spec.key;
    label.append(el('span', spec.label), input);
    els.cmpParams.append(label);
    return input;
  });
  els.cmpBlurb.textContent = strat.blurb;
}

function aggRow(label, activeText, allText) {
  const tr = document.createElement('tr');
  tr.append(el('td', label), el('td', activeText, 'num'), el('td', allText, 'num'));
  return tr;
}

async function runCompare() {
  if (!pools.length) {
    showNotice('No pools loaded yet — wait for the finder list, then run the comparison.');
    return;
  }
  const params = {};
  for (const input of cmpParamInputs) params[input.dataset.key] = inputNumber(input);
  const opts = {
    strategyId: els.cmpStrategy.value,
    params,
    capital: inputNumber(els.cmpCapital),
    positionQuote: inputNumber(els.cmpPosition),
    feePct: inputNumber(els.cmpFee),
    slippagePct: inputNumber(els.cmpSlippage),
  };

  els.cmpRun.disabled = true;
  try {
    const entries = [];
    for (const pool of pools) {
      const { candles } = await ds.getOhlcv(pool);
      entries.push({ pool, candles, status: poolStatus(pool, poolsNow) });
    }
    const cmp = runComparison(entries, opts);
    const inactiveCount = cmp.rows.length - cmp.activeRows.length;

    els.cmpHeadline.textContent = comparisonHeadline(cmp.active, cmp.all, inactiveCount);
    const strat = STRATEGIES[opts.strategyId];
    const paramText = Object.entries(params).map(([k, v]) => `${k} ${v}`).join(' · ');
    els.cmpAssumptions.textContent =
      `${strat.name} (${paramText}) · Capital ${fmtUsd(opts.capital)} · Position ${fmtUsd(opts.positionQuote)} per trade · ` +
      `Fee ${opts.feePct}% and slippage ${opts.slippagePct}% on every entry and exit · ` +
      `Sets: status = active (${cmp.activeRows.length} pools) vs all pools (${cmp.rows.length}) · source: ${state.source}`;

    els.cmpActiveHead.textContent = `Active pools only (${cmp.active.poolsWithData} with data)`;
    els.cmpAllHead.textContent = `All pools, incl. dead (${cmp.all.poolsWithData} with data)`;
    const aggPct = (v) => (v === null ? '—' : fmtPct(v));
    els.cmpAggRows.replaceChildren(
      aggRow('Average net return (equal-weight per pool)', aggPct(cmp.active.avgNetReturnPct), aggPct(cmp.all.avgNetReturnPct)),
      aggRow('Median net return', aggPct(cmp.active.medianNetReturnPct), aggPct(cmp.all.medianNetReturnPct)),
      aggRow('Total trades', String(cmp.active.totalTrades), String(cmp.all.totalTrades)),
      aggRow('Win rate (pooled trades)', aggPct(cmp.active.winRatePct), aggPct(cmp.all.winRatePct)),
    );

    els.cmpPoolRows.replaceChildren();
    for (const row of cmp.rows) {
      const tr = document.createElement('tr');
      const statusTd = el('td');
      statusTd.append(el('span', row.status, `pill pill-${row.status}`));
      tr.append(
        el('td', row.pool.name || row.pool.address),
        el('td', row.pool.dex || '—'),
        statusTd,
        el('td', String(row.candleCount), 'num'),
        el('td', row.noData ? 'no candles' : fmtPct(row.netReturnPct), `num ${row.noData ? '' : pctClass(row.netReturnPct)}`),
        el('td', String(row.tradeCount), 'num'),
        el('td', row.winRatePct === null ? '—' : fmtPct(row.winRatePct), 'num'),
      );
      els.cmpPoolRows.append(tr);
    }
    els.cmpNote.textContent =
      'Status is PoolProof’s own activity heuristic (24h volume and last activity), not a CoinGecko field. ' +
      'Averages weight every pool equally and use identical capital and settings per pool; the win rate pools all trades in the set.';
    els.cmpResults.classList.remove('hidden');
  } catch (err) {
    showNotice(`Comparison failed: ${err.message}`);
  } finally {
    els.cmpRun.disabled = false;
  }
}

els.cmpStrategy.addEventListener('change', buildCompareParamInputs);
els.cmpRun.addEventListener('click', () => { void runCompare(); });

// ---------- data loading ----------

async function loadPools() {
  try {
    const result = await ds.getPools();
    pools = result.pools;
    poolsNow = result.now;
    setSource(result.source, result.meta);
  } catch (err) {
    showNotice(`Could not load any pool data: ${err.message}`);
    pools = [];
  }
  renderChrome();
  renderTable();
  if (pools.length && !state.selectedPoolAddress) {
    void selectAndRender(pools[0]);
  } else if (state.selectedPoolAddress) {
    const pool = pools.find((p) => p.address === state.selectedPoolAddress);
    if (pool) void selectAndRender(pool);
  }
}

// ---------- events ----------

els.modeSnapshot.addEventListener('click', () => { setMode('snapshot'); void loadPools(); });
els.modeLive.addEventListener('click', () => {
  if (!state.apiKey) {
    showNotice('Live mode needs your CoinGecko API key — add it in API key settings. Staying on snapshot data.');
    openSettings();
    return;
  }
  setMode('live');
  void loadPools();
});

let searchTimer = null;
els.search.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(async () => {
    const q = els.search.value;
    if (!q.trim()) { void loadPools(); return; }
    const { pools: found } = await ds.searchPools(q, pools);
    pools = found;
    renderTable();
  }, 350);
});

// settings
function openSettings() {
  els.keyInput.value = state.apiKey;
  els.keyFlavour.value = state.keyFlavour;
  els.testResult.textContent = '';
  els.overlay.classList.remove('hidden');
}
function closeSettings() {
  els.overlay.classList.add('hidden');
}
$('openSettings').addEventListener('click', openSettings);
$('closeSettings').addEventListener('click', closeSettings);
els.overlay.addEventListener('click', (e) => { if (e.target === els.overlay) closeSettings(); });

$('saveKey').addEventListener('click', () => {
  saveKey(els.keyInput.value, els.keyFlavour.value);
  api.clearCache();
  els.testResult.textContent = state.apiKey
    ? 'Key saved to this browser only. Switch to "Live API" mode to use it.'
    : 'Key removed.';
  renderChrome();
});

$('clearKey').addEventListener('click', () => {
  clearKey();
  els.keyInput.value = '';
  api.clearCache();
  if (state.mode === 'live') { setMode('snapshot'); void loadPools(); }
  els.testResult.textContent = 'Key removed from this browser.';
  renderChrome();
});

$('testKey').addEventListener('click', async () => {
  const key = els.keyInput.value.trim();
  const flavour = els.keyFlavour.value;
  if (!key) {
    els.testResult.textContent = 'Paste a key first, then test.';
    return;
  }
  els.testResult.textContent = 'Testing connection to CoinGecko…';
  const probe = createApiClient({ getKey: () => key, getFlavour: () => flavour });
  try {
    const says = await probe.ping();
    els.testResult.textContent = `✓ Connection works — CoinGecko says: "${says}". Save the key to use it in Live mode.`;
  } catch (err) {
    const msg = err instanceof ApiError ? err.message : String(err);
    els.testResult.textContent = `✗ Connection failed: ${msg}`;
  }
});

// chart redraw on resize (debounced)
let resizeTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (currentCandles.length && !els.detailBody.classList.contains('hidden')) {
      drawCandles(els.chart, currentCandles);
      if (lastEquity.length && !els.labResults.classList.contains('hidden')) {
        drawEquityCurve(els.equityChart, lastEquity);
      }
    }
  }, 150);
});

// ---------- boot ----------
buildStrategyOptions();
buildCompareOptions();
renderChrome();
void loadPools();

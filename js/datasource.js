/**
 * One data interface for the UI, two backends:
 *  - 'snapshot': bundled dated snapshot of real CoinGecko API data
 *                (default, works offline, no key)
 *  - 'live':     CoinGecko API with the visitor's own key
 *
 * Live failures degrade gracefully: the caller gets snapshot data plus a
 * plain-language notice explaining what happened and that snapshot data is
 * being shown instead. Nothing ever fails silently.
 */
import { loadSnapshot, snapshotNow } from './snapshot.js';

export function createDataSource({ api, getMode, onNotice }) {
  const notice = (msg) => { if (onNotice) onNotice(msg); };

  async function snapshotPools() {
    const snap = await loadSnapshot();
    return { pools: snap.pools, source: 'snapshot', meta: snap.meta, now: snapshotNow(snap) };
  }

  return {
    /** Pool list for the finder table. */
    async getPools() {
      if (getMode() === 'live') {
        try {
          const pools = await api.megafilterPools({});
          if (pools.length === 0) throw new Error('CoinGecko returned no pools for this filter.');
          return { pools, source: 'live', meta: null, now: Date.now() / 1000 };
        } catch (err) {
          notice(`Live API failed (${err.message}) Showing the bundled snapshot instead.`);
          const snap = await snapshotPools();
          return { ...snap, source: 'snapshot-fallback' };
        }
      }
      return snapshotPools();
    },

    /** Search: live API in live mode, local filter otherwise / on failure. */
    async searchPools(query, currentPools) {
      const q = query.trim().toLowerCase();
      if (!q) return currentPools;
      if (getMode() === 'live') {
        try {
          const pools = await api.searchPools(query);
          return { pools, source: 'live' };
        } catch (err) {
          notice(`Live search failed (${err.message}) Filtering the loaded list instead.`);
        }
      }
      return {
        pools: currentPools.filter((p) =>
          `${p.name} ${p.base_token?.symbol ?? ''} ${p.quote_token?.symbol ?? ''} ${p.address}`
            .toLowerCase()
            .includes(q),
        ),
        source: 'local-filter',
      };
    },

    /** OHLCV candles for the selected pool. */
    async getOhlcv(pool) {
      if (getMode() === 'live') {
        try {
          const candles = await api.poolOhlcv(pool.address, { timeframe: 'hour', aggregate: 1 });
          if (candles.length) return { candles, source: 'live' };
          throw new Error('CoinGecko returned no candles for this pool.');
        } catch (err) {
          notice(`Live candles failed (${err.message}) Showing snapshot candles if available.`);
        }
      }
      const snap = await loadSnapshot();
      return { candles: snap.ohlcv[pool.address] ?? [], source: 'snapshot' };
    },
  };
}

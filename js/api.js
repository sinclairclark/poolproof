/**
 * CoinGecko (Pro/Demo) on-chain API client.
 *
 * - Bring-your-own-key: the key comes from the store (visitor's localStorage)
 *   and is sent ONLY as the flavour's header to CoinGecko's base URL.
 * - Small in-memory cache (per page load, TTL from config).
 * - All failures surface as ApiError with a human-readable message; callers
 *   (datasource.js) decide whether to fall back to snapshot data.
 *
 * Endpoint paths follow the CoinGecko API v3 on-chain (GeckoTerminal) layout:
 *   /onchain/megafilter
 *   /onchain/search/pools
 *   /onchain/networks/{network}/pools/{address}
 *   /onchain/networks/{network}/pools/{address}/ohlcv/{timeframe}
 *   /onchain/networks/{network}/tokens/{address}/info
 *   /onchain/simple/networks/{network}/token_price/{addresses}
 *   /onchain/networks/{network}/trending_pools
 */
import { API_FLAVOURS, CACHE_TTL_MS, NETWORK } from './config.js';

export class ApiError extends Error {
  constructor(code, message, status = null) {
    super(message);
    this.name = 'ApiError';
    this.code = code; // 'NO_KEY' | 'HTTP' | 'NETWORK' | 'BAD_JSON'
    this.status = status;
  }
}

/** Normalize a CoinGecko pool resource into PoolProof's internal pool shape. */
export function normalizePool(resource, includedById = new Map()) {
  const a = resource?.attributes ?? {};
  const rel = resource?.relationships ?? {};
  const tokenOf = (key) => {
    const id = rel[key]?.data?.id;
    const inc = id ? includedById.get(id) : null;
    return {
      symbol: inc?.attributes?.symbol ?? '?',
      name: inc?.attributes?.name ?? '',
      address: inc?.attributes?.address ?? id?.split('_').slice(1).join('_') ?? '',
    };
  };
  return {
    address: a.address ?? resource?.id ?? '',
    name: a.name ?? '',
    pair: a.name ?? '',
    base_token: tokenOf('base_token'),
    quote_token: tokenOf('quote_token'),
    dex: rel.dex?.data?.id?.split('_').slice(1).join('_') ?? '',
    pool_created_at: a.pool_created_at ?? null,
    reserve_in_usd: a.reserve_in_usd ?? null,
    volume_usd: a.volume_usd ?? {},
    price_change_percentage: a.price_change_percentage ?? {},
    transactions: a.transactions ?? {},
    gt_score: a.gt_score ?? null,
    fdv_usd: a.fdv_usd ?? null,
    market_cap_usd: a.market_cap_usd ?? null,
    last_active_at: null, // not a field the pools payload carries; status uses volume
  };
}

function indexIncluded(json) {
  const map = new Map();
  for (const item of json?.included ?? []) map.set(item.id, item);
  return map;
}

/** Normalize an OHLCV payload to ascending [ts, o, h, l, c, v] rows. */
export function normalizeOhlcv(json) {
  const list = json?.data?.attributes?.ohlcv_list ?? [];
  return list
    .map((row) => row.map(Number))
    .filter((row) => row.length >= 6 && row.every(Number.isFinite))
    .sort((x, y) => x[0] - y[0]);
}

export function createApiClient({ getKey, getFlavour }) {
  const cache = new Map(); // url -> { at, json }

  function flavour() {
    return API_FLAVOURS[getFlavour()] ?? API_FLAVOURS.pro;
  }

  async function request(path, params = {}, { useCache = true } = {}) {
    const key = (getKey() ?? '').trim();
    if (!key) {
      throw new ApiError('NO_KEY', 'No CoinGecko API key saved. Add one in Settings, or use Snapshot mode.');
    }
    const f = flavour();
    const url = new URL(f.base + path);
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
    }
    const href = url.toString();

    if (useCache) {
      const hit = cache.get(href);
      if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.json;
    }

    let res;
    try {
      res = await fetch(href, { headers: { accept: 'application/json', [f.header]: key } });
    } catch (err) {
      throw new ApiError('NETWORK', `Could not reach CoinGecko (${err.message}). Check your connection.`);
    }
    if (!res.ok) {
      const hint =
        res.status === 401 ? 'Key rejected — check the key and whether it is a Pro or Demo key.' :
        res.status === 429 ? 'Rate limited by CoinGecko — wait a bit and retry.' :
        res.status === 404 ? 'Not found on CoinGecko.' :
        'CoinGecko returned an error.';
      throw new ApiError('HTTP', `${hint} (HTTP ${res.status})`, res.status);
    }
    let json;
    try {
      json = await res.json();
    } catch {
      throw new ApiError('BAD_JSON', 'CoinGecko returned a response that was not valid JSON.');
    }
    if (useCache) cache.set(href, { at: Date.now(), json });
    return json;
  }

  return {
    /** Cheap connectivity/key check. */
    async ping() {
      const json = await request('/ping', {}, { useCache: false });
      return json?.gecko_says ?? 'pong';
    },

    /** Broad pool discovery across a network with server-side filters. */
    async megafilterPools({ network = NETWORK, ...filters } = {}) {
      const json = await request('/onchain/megafilter', { network, ...filters });
      const inc = indexIncluded(json);
      const rows = Array.isArray(json?.data) ? json.data : json?.data ? [json.data] : [];
      return rows.map((r) => normalizePool(r, inc));
    },

    /** Full-text pool search. */
    async searchPools(query, { network = NETWORK } = {}) {
      const json = await request('/onchain/search/pools', {
        query, network, include: 'base_token,quote_token',
      });
      const inc = indexIncluded(json);
      const rows = Array.isArray(json?.data) ? json.data : [];
      return rows.map((r) => normalizePool(r, inc));
    },

    /** Single pool detail. */
    async poolDetail(address, { network = NETWORK } = {}) {
      const json = await request(`/onchain/networks/${network}/pools/${address}`, {
        include: 'base_token,quote_token,dex',
      });
      return normalizePool(json?.data ?? {}, indexIncluded(json));
    },

    /**
     * Pool OHLCV with before_timestamp paging (oldest page fetched last;
     * result merged + sorted ascending). Returns at most maxPages * limit rows.
     */
    async poolOhlcv(address, { network = NETWORK, timeframe = 'hour', aggregate = 1, limit = 1000, maxPages = 3 } = {}) {
      let before; // undefined = most recent page
      const seen = new Map();
      for (let page = 0; page < maxPages; page++) {
        const json = await request(`/onchain/networks/${network}/pools/${address}/ohlcv/${timeframe}`, {
          aggregate, limit, currency: 'usd', before_timestamp: before,
        });
        const rows = normalizeOhlcv(json);
        if (rows.length === 0) break;
        for (const row of rows) seen.set(row[0], row);
        before = rows[0][0]; // oldest ts of this page -> next page is older
        if (rows.length < limit) break;
      }
      return [...seen.values()].sort((a, b) => a[0] - b[0]);
    },

    /** Token info (name, symbol, GT score, links…) for one token. */
    async tokenInfo(address, { network = NETWORK } = {}) {
      const json = await request(`/onchain/networks/${network}/tokens/${address}/info`);
      return json?.data?.attributes ?? {};
    },

    /** Simple on-chain token price (USD) for one or more token addresses. */
    async tokenPrice(addresses, { network = NETWORK } = {}) {
      const list = Array.isArray(addresses) ? addresses.join(',') : addresses;
      const json = await request(`/onchain/simple/networks/${network}/token_price/${list}`, {
        include_24hr_vol: 'true', include_24hr_price_change: 'true',
      });
      return json?.data?.attributes?.token_prices ?? {};
    },

    /** Trending pools on a network. */
    async trendingPools({ network = NETWORK } = {}) {
      const json = await request(`/onchain/networks/${network}/trending_pools`, {
        include: 'base_token,quote_token',
      });
      const inc = indexIncluded(json);
      const rows = Array.isArray(json?.data) ? json.data : [];
      return rows.map((r) => normalizePool(r, inc));
    },

    clearCache() {
      cache.clear();
    },
  };
}

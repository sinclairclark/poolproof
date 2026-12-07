/**
 * PoolProof configuration constants.
 *
 * The app NEVER ships with a real API key. Visitors bring their own key
 * (settings panel -> localStorage in their browser only).
 */

export const NETWORK = 'solana';

/** CoinGecko API flavours. "pro" is the default per product spec. */
export const API_FLAVOURS = {
  pro: {
    label: 'CoinGecko Pro',
    base: 'https://pro-api.coingecko.com/api/v3',
    header: 'x-cg-pro-api-key',
  },
  demo: {
    label: 'CoinGecko Demo',
    base: 'https://api.coingecko.com/api/v3',
    header: 'x-cg-demo-api-key',
  },
};

export const STORAGE_KEYS = {
  apiKey: 'poolproof.cgApiKey',
  keyFlavour: 'poolproof.cgKeyFlavour',
  mode: 'poolproof.dataMode', // 'snapshot' | 'live'
};

export const SNAPSHOT_URL = 'data/snapshot.json';

/** In-memory API cache lifetime (ms). */
export const CACHE_TTL_MS = 60_000;

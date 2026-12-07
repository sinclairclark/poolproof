/**
 * Loads and validates data/snapshot.json.
 *
 * The snapshot is a clearly-labelled, dated capture of real CoinGecko API
 * data (see the file's meta block), bundled so the app runs offline.
 * UI code must surface meta.label + meta.fetched_at wherever snapshot
 * data is shown.
 */
import { SNAPSHOT_URL } from './config.js';

let cached = null;

/** Pure validator/normalizer — testable from Node with a parsed JSON object. */
export function parseSnapshot(json) {
  if (!json || typeof json !== 'object') throw new Error('Snapshot is not a JSON object.');
  if (!Array.isArray(json.pools) || json.pools.length === 0) {
    throw new Error('Snapshot has no pools.');
  }
  if (!json.meta?.label || !json.meta?.fetched_at) {
    throw new Error('Snapshot is missing its honesty label (meta.label / meta.fetched_at).');
  }
  const ohlcv = json.ohlcv ?? {};
  for (const [address, rows] of Object.entries(ohlcv)) {
    if (!Array.isArray(rows)) throw new Error(`Snapshot OHLCV for ${address} is not an array.`);
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!Array.isArray(r) || r.length < 6 || !r.every(Number.isFinite)) {
        throw new Error(`Snapshot OHLCV row ${i} for ${address} is malformed.`);
      }
      if (i > 0 && r[0] <= rows[i - 1][0]) {
        throw new Error(`Snapshot OHLCV for ${address} is not strictly ascending.`);
      }
    }
  }
  return { meta: json.meta, pools: json.pools, ohlcv };
}

export async function loadSnapshot() {
  if (cached) return cached;
  const res = await fetch(SNAPSHOT_URL);
  if (!res.ok) throw new Error(`Could not load ${SNAPSHOT_URL} (HTTP ${res.status}).`);
  cached = parseSnapshot(await res.json());
  return cached;
}

/** Epoch-seconds "now" from the snapshot's own clock (its newest candle). */
export function snapshotNow(snapshot) {
  let max = 0;
  for (const rows of Object.values(snapshot.ohlcv)) {
    if (rows.length) max = Math.max(max, rows[rows.length - 1][0]);
  }
  return max || Date.parse(snapshot.meta.fetched_at) / 1000;
}

/** Pure formatting helpers (no DOM) — unit-testable from Node. */

export function fmtUsd(value, { dp = 2 } = {}) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  if (Math.abs(n) >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (Math.abs(n) >= 10_000) return `$${(n / 1_000).toFixed(1)}K`;
  return n.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: dp,
    maximumFractionDigits: dp,
  });
}

export function fmtPrice(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  if (n !== 0 && Math.abs(n) < 0.01) return n.toPrecision(3);
  return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
}

/** USD with an explicit + / − sign, for PnL figures. */
export function fmtSignedUsd(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  const body = fmtUsd(Math.abs(n));
  if (n > 0) return `+${body}`;
  if (n < 0) return `−${body}`;
  return body;
}

export function fmtPct(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  const sign = n > 0 ? '+' : '';
  return `${sign}${n.toFixed(2)}%`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** '2026-10-19T14:23:00Z' | epoch-seconds -> '19 Oct 2026' */
export function fmtDate(input) {
  const d = typeof input === 'number' ? new Date(input * 1000) : new Date(input);
  if (Number.isNaN(d.getTime())) return '—';
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** epoch-seconds -> '7 Dec 00:00' (for chart axis) */
export function fmtAxisTime(tsSeconds) {
  const d = new Date(tsSeconds * 1000);
  if (Number.isNaN(d.getTime())) return '';
  const hh = String(d.getUTCHours()).padStart(2, '0');
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${hh}:00`;
}

/**
 * PoolProof's own activity heuristic — NOT a CoinGecko field.
 * A pool counts as inactive when it has had no 24h volume, or its last
 * activity is more than 7 days before the reference time.
 */
export function poolStatus(pool, nowSeconds) {
  const vol = Number(pool?.volume_usd?.h24 ?? pool?.volume24h ?? 0);
  const last = pool?.last_active_at ? Date.parse(pool.last_active_at) / 1000 : null;
  if (!Number.isFinite(vol) || vol <= 0) return 'inactive';
  if (last !== null && Number.isFinite(last) && nowSeconds - last > 7 * 24 * 3600) return 'inactive';
  return 'active';
}

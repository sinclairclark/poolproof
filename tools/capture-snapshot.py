#!/usr/bin/env python3
"""
Capture a REAL PoolProof demo snapshot from the CoinGecko API.

Replaces the synthetic sample in data/snapshot.json with live-captured
CoinGecko (GeckoTerminal) data: pool details, base-token GT scores, and
hourly OHLCV — including abandoned ("dead") pools whose last trades are
months old (found by paging OHLCV backwards with before_timestamp).

Access goes ONLY through the secure-connector helper, which injects the
API key itself; this script never sees or prints the key:

    python3 ~/workspace/custom-connectors/custom.coingecko/bin/cg.py get "<path>"

Usage:  python3 tools/capture-snapshot.py
Output: data/snapshot.json  (schema = js/snapshot.js parseSnapshot)
"""

import json
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

CG = Path.home() / "workspace/custom-connectors/custom.coingecko/bin/cg.py"
ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "snapshot.json"
NETWORK = "solana"
FETCH_DATE = "2026-12-07"  # Asia/Jayapura capture date

# Pool selection (Solana). Active pools come from the trending list;
# the two QST/SOL duplicates have h24 volume exactly 0.0 and were found
# via the QST token's pool list — abandoned twins of a still-live main pool.
POOLS = [
    # address, note
    ("Q2sPHPdUWFMg7M7wwrQKLrn619cAucfRsmhVJffodSp", "active — USELESS/SOL main pool (Raydium)"),
    ("CN5L4sc6NJEHYGcLX2Rdz9qk4FgTdphJVLWgjNGGovYQ", "active — QST/SOL main pool, live since Feb 2025"),
    ("AfrddTGYwCVEQB1gxCAhR8i48o6qtxYqksdVkeLudEhg", "active — STONK/SOL"),
    ("cb4GFRgEitfu5qtxfRMiqzsaVPwgbD3HEor4cs2jFpn", "active — QI/SOL"),
    ("Fe7bpDYCs74GqiCUF14HwgUMToPKV1d9mDYVX5BTohFr", "active — CLAUDIA/SOL"),
    ("2kL8RRToQjbs1n4oWzELA7G359Fmq4ADiMBrnzA8v8vj", "active — FEPE/SOL, new pool (created 2026-12-04)"),
    ("E7NDNE6dGfZ9GCegojpgWATjLQNsrHt5jNTqA6dtYpU7", "dead — QST/SOL duplicate, h24 volume 0"),
    ("BaE7uwrXXtk6STzxWThEzwm5WUY8YL7FVy7DnQtDCw5q", "dead — QST/SOL duplicate, h24 volume 0"),
]

PAGE_SECONDS = 1000 * 3600  # one limit=1000 hourly page spans ~41.6 days
MAX_STEPBACKS = 10           # how far back to hunt for a dead pool's last trades
MAX_ROWS = 1000              # cap per pool, keeps the snapshot file lean


def cg_get(path):
    """Call the connector helper; returns parsed JSON. Key stays inside it."""
    res = subprocess.run(
        [sys.executable, str(CG), "get", path],
        capture_output=True, text=True, timeout=120,
    )
    if res.returncode != 0:
        raise RuntimeError(f"cg.py failed for {path}: {res.stderr.strip()[:300]}")
    return json.loads(res.stdout)


def iso(ts_seconds):
    return datetime.fromtimestamp(ts_seconds, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def normalize_pool(resource, included_by_id):
    """Mirror js/api.js normalizePool for a pool resource + included map."""
    a = resource.get("attributes", {})
    rel = resource.get("relationships", {})

    def token_of(key):
        tid = (rel.get(key, {}).get("data") or {}).get("id")
        inc = included_by_id.get(tid) if tid else None
        ia = (inc or {}).get("attributes", {})
        return {
            "symbol": ia.get("symbol", "?"),
            "name": ia.get("name", ""),
            "address": ia.get("address") or (tid.split("_", 1)[1] if tid and "_" in tid else ""),
        }

    dex_id = (rel.get("dex", {}).get("data") or {}).get("id", "")
    dex = dex_id[len("solana_"):] if dex_id.startswith("solana_") else dex_id
    return {
        "address": a.get("address") or resource.get("id", ""),
        "name": a.get("name", ""),
        "pair": a.get("name", ""),
        "base_token": token_of("base_token"),
        "quote_token": token_of("quote_token"),
        "dex": dex,
        "pool_created_at": a.get("pool_created_at"),
        "reserve_in_usd": a.get("reserve_in_usd"),
        "volume_usd": a.get("volume_usd") or {},
        "price_change_percentage": a.get("price_change_percentage") or {},
        "transactions": a.get("transactions") or {},
        "gt_score": None,  # pool payload has none; filled from base-token /info below
        "fdv_usd": a.get("fdv_usd"),
        "market_cap_usd": a.get("market_cap_usd"),
        "last_active_at": None,  # derived from OHLCV below
    }


def fetch_ohlcv(address):
    """Most recent hourly page; if it holds no traded candle (dead pool),
    step backwards in ~41-day jumps until the pool's last trades appear.
    Returns ascending, de-duplicated [ts, o, h, l, c, v] rows."""
    by_ts = {}
    before = None
    for step in range(MAX_STEPBACKS + 1):
        path = (f"/api/v3/onchain/networks/{NETWORK}/pools/{address}/ohlcv/hour"
                f"?aggregate=1&limit=1000&currency=usd")
        if before is not None:
            path += f"&before_timestamp={before}"
        payload = cg_get(path)
        rows = payload.get("data", {}).get("attributes", {}).get("ohlcv_list", [])
        rows = [[float(x) for x in r] for r in rows if len(r) >= 6]
        for r in rows:
            by_ts[int(r[0])] = [int(r[0])] + r[1:6]
        traded = [r for r in by_ts.values() if r[5] > 0]
        if traded:
            break
        if not rows:
            # empty page: jump back a full page-width from the cursor
            base = before if before is not None else int(time.time())
            before = base - PAGE_SECONDS
        else:
            before = min(r[0] for r in rows)
        time.sleep(0.3)
    out = [by_ts[k] for k in sorted(by_ts)]
    return out[-MAX_ROWS:]


def main():
    pools, ohlcv = [], {}
    for address, note in POOLS:
        detail = cg_get(f"/api/v3/onchain/networks/{NETWORK}/pools/{address}"
                        "?include=base_token,quote_token,dex")
        included = {i["id"]: i for i in detail.get("included", [])}
        pool = normalize_pool(detail["data"], included)

        # GT score lives on the token, not the pool — fetch base-token info.
        base_addr = pool["base_token"]["address"]
        if base_addr:
            try:
                info = cg_get(f"/api/v3/onchain/networks/{NETWORK}/tokens/{base_addr}/info")
                pool["gt_score"] = info.get("data", {}).get("attributes", {}).get("gt_score")
            except RuntimeError as err:
                print(f"  ! token info failed for {base_addr}: {err}", file=sys.stderr)
        time.sleep(0.3)

        rows = fetch_ohlcv(address)
        ohlcv[address] = rows
        traded = [r for r in rows if r[5] > 0]
        if traded:
            pool["last_active_at"] = iso(traded[-1][0])
        pools.append(pool)
        print(f"  {pool['name']:<16} candles={len(rows):<5} "
              f"last_active={pool['last_active_at']}  ({note})")
        time.sleep(0.3)

    snapshot = {
        "meta": {
            "kind": "live-snapshot",
            "network": NETWORK,
            "label": ("Live snapshot captured from the CoinGecko API on 2026-12-07 — "
                      "real market data as returned at capture time. It is a frozen "
                      "capture, NOT a live feed."),
            "fetched_at": FETCH_DATE,
            "generated_by": "tools/capture-snapshot.py (CoinGecko API capture via secure connector)",
            "ohlcv_timeframe": "hour",
            "ohlcv_note": ("Candles are the API's own hourly OHLCV rows "
                           "[timestamp, open, high, low, close, volume_usd] in USD, exactly as "
                           "returned. For the two inactive QST/SOL pools the API returned no "
                           "recent trades, so their candles were paged back (before_timestamp) "
                           "to each pool's final active period. last_active_at is derived from "
                           "each pool's last candle with volume > 0. gt_score is the base "
                           "token's GT score from the token /info endpoint (pool payloads do "
                           "not carry one)."),
        },
        "pools": pools,
        "ohlcv": ohlcv,
    }
    OUT.write_text(json.dumps(snapshot, indent=2) + "\n")
    print(f"Wrote {OUT} ({OUT.stat().st_size/1024:.0f} KiB, {len(pools)} pools)")


if __name__ == "__main__":
    main()

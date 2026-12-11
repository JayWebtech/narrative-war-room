// Pure metric helpers. No I/O, so they are easy to test (see metrics.test.js).
export const HOUR = 3600e3;

export const pct = (now, then) => (then > 0 && now != null ? (now / then - 1) * 100 : null);

// Observed change of a value between the latest snapshot and the one closest to `windowH` ago.
// If tracking started less than `windowH` ago, compares with the oldest snapshot and flags `partial`.
export function delta(snaps, get, windowH, now = Date.now()) {
  if (snaps.length < 2) return null;
  const last = snaps.at(-1);
  const cur = get(last);
  if (cur == null) return null;
  const target = now - windowH * HOUR;
  let base = null;
  for (const s of snaps) {
    if (s === last || s.t > target) break;
    if (get(s) != null) base = s;
  }
  const partial = !base;
  if (!base) base = snaps.find((s) => s !== last && get(s) != null);
  if (!base || now - base.t < 20 * 60e3) return null;
  const then = get(base);
  return { pct: pct(cur, then), abs: cur - then, hours: (now - base.t) / HOUR, partial };
}

// Change in liquidity of the same pools between two snapshots (pools present in both).
// Avoids counting pools that merely entered or left our tracked list as liquidity moving.
export function matchedPoolDelta(snaps, filter, windowH, now = Date.now()) {
  if (snaps.length < 2) return null;
  const last = snaps.at(-1);
  const target = now - windowH * HOUR;
  let base = [...snaps].reverse().find((s) => s !== last && s.t <= target);
  const partial = !base;
  if (!base) base = snaps[0] === last ? null : snaps[0];
  if (!base || now - base.t < 20 * 60e3) return null;
  let a = 0, b = 0, n = 0;
  for (const [addr, p] of Object.entries(last.pools || {})) {
    const old = base.pools?.[addr];
    if (!old || !filter(p, addr)) continue;
    a += p.r; b += old.r; n++;
  }
  if (!n) return null;
  return { pct: pct(a, b), abs: a - b, hours: (now - base.t) / HOUR, partial, pools: n };
}

// shortcut: assumes circulating supply unchanged over 7d, so this is price-weighted cap change; fine for sector trends.
export function marketCap7d(coins) {
  let now = 0, then = 0;
  for (const c of coins) {
    const p = c.price_change_percentage_7d_in_currency;
    if (!c.market_cap || p == null || p <= -100) continue;
    now += c.market_cap;
    then += c.market_cap / (1 + p / 100);
  }
  return then ? (now / then - 1) * 100 : null;
}

export const median = (xs) => {
  const s = xs.filter((x) => x != null && isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// Hype vs Money classification. `vol` = trading volume change, `liq` = observed liquidity change,
// `mc` = market cap change (used only when liquidity has no baseline yet).
export function verdict({ vol, liq, mc }) {
  const money = liq ?? mc;
  if (vol == null || money == null) return { key: 'unknown', label: 'Collecting data' };
  const lim = liq != null ? 3 : 5;
  if (vol > 15 && money < -lim) return { key: 'hype', label: 'Hype > Money' };
  if (vol > 15 && money > lim) return { key: 'confirmed', label: 'Money confirms hype' };
  if (vol < -15 && money > lim) return { key: 'accumulation', label: 'Quiet accumulation' };
  if (vol < -15 && money < -lim) return { key: 'cooling', label: 'Cooling off' };
  if (money > lim) return { key: 'inflow', label: 'Capital growing' };
  if (money < -lim) return { key: 'outflow', label: 'Capital shrinking' };
  return { key: 'steady', label: 'Steady' };
}

// 0..100 gauges for the UI: 50 = flat.
export const gauge = (x, scale) => (x == null ? null : Math.round(50 + 50 * Math.tanh(x / scale)));

// 7d market-cap curve for a basket: each coin's cap scaled by its 7d price path (sparkline). Aligned from the end.
export function capCurve(coins, points = 42) {
  const L = 168, out = new Array(points).fill(0);
  let used = 0;
  for (const c of coins) {
    const px = c.sparkline_in_7d?.price;
    if (!c.market_cap || !c.current_price || !px || px.length < L) continue;
    const tail = px.slice(-L);
    for (let i = 0; i < points; i++) out[i] += (c.market_cap * tail[Math.round((i * (L - 1)) / (points - 1))]) / c.current_price;
    used++;
  }
  return used ? out.map(Math.round) : [];
}

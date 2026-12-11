// Narrative War Room + Liquidity Radar. Local server: keeps API keys server-side, polls CoinGecko,
// stores snapshots so liquidity changes are *observed*, and writes weekly reports (DeepSeek if configured).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { delta, matchedPoolDelta, marketCap7d, median, verdict, gauge, capCurve, HOUR } from './metrics.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
// DATA_DIR: point at a persistent volume in production (e.g. /data on Railway).
const ROOT = process.env.DATA_DIR || DIR;
const DATA = path.join(ROOT, 'data');
const REPORTS = path.join(ROOT, 'reports');
const SNAP_FILE = path.join(DATA, 'snapshots.jsonl');
fs.mkdirSync(DATA, { recursive: true });
fs.mkdirSync(REPORTS, { recursive: true });

const { COINGECKO_API_KEY, COINGECKO_PLAN = 'pro', DEEPSEEK_API_KEY, PORT = 8787, HOST = '127.0.0.1', ADMIN_TOKEN } = process.env;
const LOCAL = HOST === '127.0.0.1' || HOST === 'localhost';
// Refresh/report spend API quota: open on localhost, token-only when public, disabled if public with no token.
const adminOk = (req) => (ADMIN_TOKEN ? req.headers['x-admin-token'] === ADMIN_TOKEN : LOCAL);
if (!COINGECKO_API_KEY) { console.error('Missing COINGECKO_API_KEY. Run: npm start (reads .env)'); process.exit(1); }
const CG = COINGECKO_PLAN === 'pro' ? 'https://pro-api.coingecko.com/api/v3' : 'https://api.coingecko.com/api/v3';
const CG_HEADER = COINGECKO_PLAN === 'pro' ? 'x-cg-pro-api-key' : 'x-cg-demo-api-key';
const REFRESH_MIN = 30;

// market = CoinGecko coin category id, onchain = CoinGecko onchain (DEX) category id.
const SECTORS = [
  { id: 'ai-agents', name: 'AI Agents', market: 'ai-agents', onchain: 'ai-agents' },
  { id: 'ai', name: 'AI (broad)', market: 'artificial-intelligence', onchain: 'ai' },
  { id: 'meme', name: 'Memes', market: 'meme-token', onchain: 'meme' },
  { id: 'pumpfun', name: 'Pump.fun', market: 'pump-fun', onchain: 'pump-fun' },
  { id: 'animal', name: 'Animal memes', market: null, onchain: 'animal' },
  { id: 'defi', name: 'DeFi', market: 'decentralized-finance-defi', onchain: 'defi' },
  { id: 'depin', name: 'DePIN', market: 'depin', onchain: null },
  { id: 'rwa', name: 'RWA', market: 'real-world-assets-rwa', onchain: 'tokenized-stocks' },
  { id: 'payments', name: 'Payments', market: 'payment-solutions', onchain: null },
  { id: 'gaming', name: 'Gaming', market: 'gaming', onchain: 'gaming' },
  { id: 'prediction', name: 'Prediction markets', market: 'prediction-markets', onchain: 'prediction-markets' },
];

// ---------- CoinGecko ----------
let active = 0;
const queue = [];
const slot = () => (active < 4 ? (active++, Promise.resolve()) : new Promise((r) => queue.push(r)));
const release = () => (queue.length ? queue.shift()() : active--);

async function cg(p, tries = 3) {
  await slot();
  try {
    for (let i = 0; ; i++) {
      const res = await fetch(CG + p, { headers: { [CG_HEADER]: COINGECKO_API_KEY, accept: 'application/json' } });
      if (res.ok) return res.json();
      if (i >= tries - 1 || (res.status !== 429 && res.status < 500)) throw new Error(`CoinGecko ${res.status} on ${p.split('?')[0]}`);
      await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
    }
  } finally { release(); }
}
const safe = (p) => p.catch((e) => (console.warn(e.message), null));
const num = (x) => (x == null || x === '' ? null : Number(x));

// ---------- snapshots ----------
let snaps = fs.existsSync(SNAP_FILE)
  ? fs.readFileSync(SNAP_FILE, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean)
  : [];

function saveSnap(s) {
  snaps.push(s);
  const cutoff = Date.now() - 30 * 24 * HOUR;
  if (snaps[0]?.t < cutoff) {
    snaps = snaps.filter((x) => x.t >= cutoff);
    fs.writeFileSync(SNAP_FILE, snaps.map((x) => JSON.stringify(x)).join('\n') + '\n');
  } else fs.appendFileSync(SNAP_FILE, JSON.stringify(s) + '\n');
}

// ---------- refresh ----------
let state = { status: 'loading', error: null };
let refreshing = null;

const poolRec = (p, sectors = []) => {
  const a = p.attributes, tx = a.transactions?.h24 || {};
  return {
    addr: a.address, name: a.name, dex: p.relationships?.dex?.data?.id, reserve: num(a.reserve_in_usd) || 0,
    vol24: num(a.volume_usd?.h24) || 0, vol6: num(a.volume_usd?.h6) || 0, vol1: num(a.volume_usd?.h1) || 0,
    price24: num(a.price_change_percentage?.h24), buys: tx.buys || 0, sells: tx.sells || 0,
    traders: tx.unique_traders ?? null, created: a.pool_created_at, fdv: num(a.fdv_usd), sectors,
  };
};

async function fetchAll() {
  const onchainIds = new Set(SECTORS.map((s) => s.onchain).filter(Boolean));
  const [cats, global, ...rest] = await Promise.all([
    cg('/coins/categories'),
    safe(cg('/global')),
    ...[1, 2, 3, 4, 5].map((pg) => safe(cg(`/onchain/categories?page=${pg}&sort=h24_volume_usd_desc`))),
  ]);
  const onCats = {};
  for (const page of rest) for (const c of page?.data || []) if (onchainIds.has(c.id)) onCats[c.id] = c.attributes;

  const markets = {}, topPools = {}, newPools = {};
  await Promise.all(SECTORS.flatMap((s) => [
    s.market && safe(cg(`/coins/markets?vs_currency=usd&category=${s.market}&per_page=250&sparkline=true&price_change_percentage=24h,7d`)).then((d) => (markets[s.id] = d || [])),
    s.onchain && Promise.all([1, 2, 3].map((pg) => safe(cg(`/onchain/categories/${s.onchain}/pools?page=${pg}&sort=h24_volume_usd_desc`))))
      .then((ps) => (topPools[s.id] = ps.flatMap((x) => x?.data || []))),
    s.onchain && (async () => {
      const out = [];
      for (const pg of [1, 2, 3]) {
        const d = await safe(cg(`/onchain/categories/${s.onchain}/pools?page=${pg}&sort=pool_created_at_desc`));
        out.push(...(d?.data || []));
        const oldest = Date.parse(out.at(-1)?.attributes.pool_created_at);
        if (!d?.data?.length || oldest < Date.now() - 7 * 24 * HOUR) break;
      }
      newPools[s.id] = out;
    })(),
  ].filter(Boolean)));

  const sol = await Promise.all([
    ...[1, 2, 3, 4, 5].map((pg) => safe(cg(`/onchain/networks/solana/pools?page=${pg}&sort=h24_volume_usd_desc`))),
    safe(cg('/onchain/networks/solana/trending_pools?page=1')),
    safe(cg('/onchain/networks/solana/new_pools?page=1')),
  ]);
  return { cats, global: global?.data, onCats, markets, topPools, newPools, solTop: sol.slice(0, 6).flatMap((x) => x?.data || []), solNew: sol[6]?.data || [] };
}

async function refresh() {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    state.status = 'refreshing';
    const raw = await fetchAll();
    const t = Date.now();

    // Solana pools, tagged with every sector whose category lists them.
    const pools = {};
    for (const s of SECTORS) for (const p of raw.topPools[s.id] || []) {
      if (!p.id.startsWith('solana_')) continue;
      const a = p.attributes.address;
      pools[a] ??= poolRec(p);
      if (!pools[a].sectors.includes(s.id)) pools[a].sectors.push(s.id);
    }
    for (const p of raw.solTop) pools[p.attributes.address] ??= poolRec(p);

    const catMap = Object.fromEntries((raw.cats || []).map((c) => [c.id, c]));
    const snap = { t, cats: {}, pools: {} };
    for (const s of SECTORS) {
      const m = catMap[s.market], o = raw.onCats[s.onchain];
      snap.cats[s.id] = { mcap: m?.market_cap ?? null, mvol: m?.volume_24h ?? null, reserve: num(o?.reserve_in_usd), dexVol: num(o?.h24_volume_usd) };
    }
    for (const p of Object.values(pools)) snap.pools[p.addr] = { r: Math.round(p.reserve), v: Math.round(p.vol24), s: p.sectors };
    saveSnap(snap);

    state = build(raw, pools, catMap, t);
    console.log(`[${new Date(t).toISOString()}] refreshed: ${Object.keys(pools).length} Solana pools, ${snaps.length} snapshots`);
    await maybeWeeklyReport().catch((e) => console.warn('report:', e.message));
  })().catch((e) => { state.status = 'error'; state.error = e.message; console.error(e); }).finally(() => (refreshing = null));
  return refreshing;
}

const tok = (c) => ({ id: c.id, name: c.name, symbol: c.symbol, image: c.image, price: c.current_price, mcap: c.market_cap, p24: c.price_change_percentage_24h_in_currency, p7: c.price_change_percentage_7d_in_currency });

function build(raw, pools, catMap, t) {
  const W = [24, 168];
  const within = (iso, h) => Date.parse(iso) >= t - h * HOUR;

  const narratives = SECTORS.map((s) => {
    const m = catMap[s.market], o = raw.onCats[s.onchain], coins = raw.markets[s.id] || [], np = raw.newPools[s.id] || [];
    const liq = Object.fromEntries(W.map((w) => [w, delta(snaps, (x) => x.cats?.[s.id]?.reserve, w, t)]));
    const mvol = Object.fromEntries(W.map((w) => [w, delta(snaps, (x) => x.cats?.[s.id]?.mvol, w, t)]));
    const capped = np.length >= 60;
    const n = {
      id: s.id, name: s.name, hasDex: !!o, hasMarket: !!m,
      marketCap: m?.market_cap ?? null, mc24: m?.market_cap_change_24h ?? null, mc7: coins.length ? marketCap7d(coins) : null,
      volume24: m?.volume_24h ?? null, volObs: mvol,
      dexVol24: num(o?.h24_volume_usd), dexVolChg24: num(o?.volume_change_percentage?.h24), dexTx24: o?.h24_tx_count ?? null,
      liquidity: num(o?.reserve_in_usd), liq,
      activeTokens: coins.filter((c) => c.total_volume >= 10_000).length, trackedTokens: coins.length,
      breadth7: coins.length ? Math.round((100 * coins.filter((c) => c.price_change_percentage_7d_in_currency > 0).length) / coins.length) : null,
      medianPrice7: median(coins.map((c) => c.price_change_percentage_7d_in_currency)),
      newPools24: o ? np.filter((p) => within(p.attributes.pool_created_at, 24)).length : null,
      newPools7: o ? np.filter((p) => within(p.attributes.pool_created_at, 168)).length : null,
      newPoolsCapped: capped,
      curve: capCurve(coins),
      top: coins.slice(0, 8).map(tok),
    };
    // Money = observed liquidity change once it covers a day or more; shorter windows are noise, so use 7d market cap until then.
    const liqBest = [liq[168], liq[24]].find((d) => d && d.hours >= 24) ?? null;
    const volChg = n.dexVolChg24 ?? mvol[24]?.pct ?? null;
    n.verdict = verdict({ vol: volChg, liq: liqBest?.pct ?? null, mc: n.mc7 });
    n.hype = gauge(volChg, 60);
    n.money = gauge(liqBest?.pct ?? n.mc7, 15);
    n.insight = insight(n, volChg, liqBest);
    return n;
  });

  // Liquidity Radar
  const list = Object.values(pools);
  const turnovers = list.filter((p) => p.reserve > 0).map((p) => p.vol24 / p.reserve);
  const medTurn = median(turnovers) || 1;
  for (const p of list) {
    p.turnover = p.reserve > 0 ? p.vol24 / p.reserve : null;
    p.accel = p.vol24 > 0 ? (p.vol6 * 4) / p.vol24 : null; // >1: last 6h pace above 24h average
    p.liq = Object.fromEntries(W.map((w) => [w, matchedPoolDelta(snaps, (_, a) => a === p.addr, w, t)]));
    p.url = `https://www.geckoterminal.com/solana/pools/${p.addr}`;
  }
  const byAbs = (w) => (a, b) => (b.liq[w]?.abs ?? 0) - (a.liq[w]?.abs ?? 0);
  const lists = Object.fromEntries(W.map((w) => {
    const known = list.filter((p) => p.liq[w]);
    return [w, {
      gaining: known.filter((p) => p.liq[w].abs > 0).sort(byAbs(w)).slice(0, 12).map((p) => p.addr),
      losing: known.filter((p) => p.liq[w].abs < 0).sort(byAbs(w)).reverse().slice(0, 12).map((p) => p.addr),
      hypeNoDepth: known.filter((p) => p.accel > 1.2 && p.liq[w].pct < -2).sort((a, b) => b.accel - a.accel).slice(0, 12).map((p) => p.addr),
    }];
  }));
  const hotSmall = list.filter((p) => p.reserve >= 20_000 && p.turnover > 5 * medTurn).sort((a, b) => b.turnover - a.turnover).slice(0, 12).map((p) => p.addr);

  const sectors = SECTORS.filter((s) => s.onchain).map((s) => {
    const mine = list.filter((p) => p.sectors.includes(s.id));
    return {
      id: s.id, name: s.name, reserve: mine.reduce((a, p) => a + p.reserve, 0), vol24: mine.reduce((a, p) => a + p.vol24, 0), pools: mine.length,
      liq: Object.fromEntries(W.map((w) => [w, matchedPoolDelta(snaps, (p) => p.s?.includes(s.id), w, t)])),
      series: snaps.slice(-200).map((x) => [x.t, Object.values(x.pools || {}).reduce((a, p) => a + (p.s?.includes(s.id) ? p.r : 0), 0)]),
    };
  });
  const migration = Object.fromEntries(W.map((w) => [w, migrationText(sectors, w)]));

  return {
    status: 'ok', error: null, updatedAt: t, trackingSince: snaps[0]?.t ?? t, snapshots: snaps.length, refreshMin: REFRESH_MIN,
    aiEnabled: !!DEEPSEEK_API_KEY, narratives, global: globalStats(raw), movers: movers(raw),
    radar: { pools: Object.fromEntries(list.map((p) => [p.addr, p])), lists, hotSmall, medianTurnover: medTurn, sectors, migration, newSolanaPools: raw.solNew.length },
  };
}

function globalStats(raw) {
  const g = raw.global;
  if (!g) return null;
  return { mcap: g.total_market_cap?.usd, vol: g.total_volume?.usd, mcap24: g.market_cap_change_percentage_24h_usd, btc: g.market_cap_percentage?.btc, eth: g.market_cap_percentage?.eth };
}

// Biggest 24h moves among tokens in tracked narratives (>= $50M cap, so dust doesn't dominate).
function movers(raw) {
  const seen = new Map();
  for (const [sid, coins] of Object.entries(raw.markets)) for (const c of coins) {
    if (c.market_cap < 50e6 || c.price_change_percentage_24h_in_currency == null) continue;
    if (!seen.has(c.id)) seen.set(c.id, { ...tok(c), sector: SECTORS.find((s) => s.id === sid).name, spark: (c.sparkline_in_7d?.price || []).filter((_, i, a) => i % 6 === 0 || i === a.length - 1) });
  }
  const all = [...seen.values()].sort((a, b) => b.p24 - a.p24);
  return { gainers: all.slice(0, 5), losers: all.slice(-5).reverse() };
}

const usd = (x) => { const a = Math.abs(x); const s = a >= 1e9 ? (a / 1e9).toFixed(2) + 'B' : a >= 1e6 ? (a / 1e6).toFixed(1) + 'M' : a >= 1e3 ? (a / 1e3).toFixed(0) + 'K' : a.toFixed(0); return (x < 0 ? '-$' : '$') + s; };
const sp = (x) => (x == null ? 'n/a' : (x > 0 ? '+' : '') + x.toFixed(1) + '%');
const span = (h) => (h >= 36 ? `${Math.round(h / 24)} days` : `${Math.round(h)} hours`);

function insight(n, vol, liq) {
  const L = liq ? `liquidity ${sp(liq.pct)} over the last ${span(liq.hours)}` : null;
  switch (n.verdict.key) {
    case 'hype': return `Trading volume ${sp(vol)}, but ${L ?? `market cap ${sp(n.mc7)} (7d)`}. Attention may be growing faster than sustainable market depth.`;
    case 'confirmed': return `Volume ${sp(vol)} and ${L ?? `market cap ${sp(n.mc7)} (7d)`}. Money is following the attention.`;
    case 'accumulation': return `Volume is down (${sp(vol)}) while ${L ?? `market cap is ${sp(n.mc7)} (7d)`}. Capital is building without the noise.`;
    case 'cooling': return `Volume ${sp(vol)} and ${L ?? `market cap ${sp(n.mc7)} (7d)`}. Both attention and capital are leaving.`;
    case 'unknown': return 'Not enough data yet. Liquidity changes appear after the next refresh.';
    default: return `Volume ${sp(vol)}, ${L ?? `market cap ${sp(n.mc7)} (7d)`}.`;
  }
}

function migrationText(sectors, w) {
  const k = sectors.filter((s) => s.liq[w]);
  if (!k.length) return { text: null, hours: null };
  const losers = k.filter((s) => s.liq[w].abs < 0).sort((a, b) => a.liq[w].abs - b.liq[w].abs);
  const gainers = k.filter((s) => s.liq[w].abs > 0).sort((a, b) => b.liq[w].abs - a.liq[w].abs);
  const h = Math.max(...k.map((s) => s.liq[w].hours));
  const L = losers[0], G = gainers[0];
  let text;
  if (L && G) text = `Over the last ${span(h)}, tracked Solana liquidity in ${L.name} pools changed ${usd(L.liq[w].abs)} (${sp(L.liq[w].pct)}), while ${G.name} pools changed +${usd(G.liq[w].abs).slice(1)} (${sp(G.liq[w].pct)}). This looks like a shift from ${L.name} toward ${G.name}, but a drop in one pool does not prove the same money entered another.`;
  else if (G) text = `Over the last ${span(h)}, liquidity grew in every tracked sector; ${G.name} gained most (${sp(G.liq[w].pct)}). No sector lost liquidity, so there is no sign of rotation.`;
  else text = `Over the last ${span(h)}, liquidity fell in every tracked sector; ${L.name} lost most (${sp(L.liq[w].pct)}). This looks like money leaving Solana DEXs, not moving between sectors.`;
  return { text, hours: h, partial: k.some((s) => s.liq[w].partial) };
}

// ---------- weekly report ----------
function isoWeek(d = new Date()) {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  x.setUTCDate(x.getUTCDate() + 4 - (x.getUTCDay() || 7));
  const y = x.getUTCFullYear();
  return `${y}-W${String(Math.ceil(((x - Date.UTC(y, 0, 1)) / 864e5 + 1) / 7)).padStart(2, '0')}`;
}

function reportFacts() {
  const r = state.radar, P = r.pools, l = r.lists[168];
  const pool = (a) => ({ name: P[a].name, liquidity: usd(P[a].reserve), liqChange: sp(P[a].liq[168]?.pct), vol24: usd(P[a].vol24) });
  return {
    generated: new Date(state.updatedAt).toISOString(),
    trackingSince: new Date(state.trackingSince).toISOString(),
    narratives: state.narratives.map((n) => ({
      name: n.name, verdict: n.verdict.label, marketCap: n.marketCap && usd(n.marketCap), marketCap7d: sp(n.mc7), dexVolumeChange24h: sp(n.dexVolChg24),
      liquidityChange: n.liq[168] ? `${sp(n.liq[168].pct)} over ${span(n.liq[168].hours)}` : 'no baseline yet',
      newPools7d: n.newPools7 == null ? null : (n.newPoolsCapped ? `${n.newPools7}+` : n.newPools7), activeTokens: n.activeTokens, pctTokensUp7d: n.breadth7,
    })),
    solanaSectors: r.sectors.map((s) => ({ name: s.name, liquidity: usd(s.reserve), observedChange: s.liq[168] ? `${usd(s.liq[168].abs)} (${sp(s.liq[168].pct)}) in ${s.liq[168].pools} matched pools` : 'no baseline yet' })),
    migration: r.migration[168].text,
    poolsGainingLiquidity: l.gaining.slice(0, 5).map(pool),
    poolsLosingLiquidity: l.losing.slice(0, 5).map(pool),
    volumeUpLiquidityDown: l.hypeNoDepth.slice(0, 5).map(pool),
    hotRelativeToSize: r.hotSmall.slice(0, 5).map((a) => ({ name: P[a].name, liquidity: usd(P[a].reserve), turnover: P[a].turnover.toFixed(1) + 'x daily' })),
  };
}

function templateReport(f) {
  const lines = [`# Narrative report ${isoWeek()}`, '', `_Data from CoinGecko, generated ${f.generated}. Tracking since ${f.trackingSince}. Not financial advice._`, '', '## Narratives', ''];
  for (const n of f.narratives) lines.push(`- **${n.name}** (${n.verdict}): market cap 7d ${n.marketCap7d}, DEX volume 24h ${n.dexVolumeChange24h}, liquidity ${n.liquidityChange}.`);
  lines.push('', '## Liquidity migration (Solana)', '', f.migration || 'Not enough snapshots yet.', '');
  for (const s of f.solanaSectors) lines.push(`- ${s.name}: ${s.liquidity}, ${s.observedChange}`);
  return lines.join('\n');
}

async function writeReport() {
  if (state.status !== 'ok') throw new Error('No data yet');
  const f = reportFacts();
  let md = templateReport(f), ai = false;
  if (DEEPSEEK_API_KEY) {
    try {
      const res = await fetch('https://api.deepseek.com/chat/completions', {
        method: 'POST', headers: { authorization: `Bearer ${DEEPSEEK_API_KEY}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          model: 'deepseek-chat', temperature: 0.3, max_tokens: 1400,
          messages: [
            { role: 'system', content: 'You write a weekly crypto narrative report in Markdown for non-experts. Use ONLY the numbers in the JSON. Always separate what was observed (measured changes) from interpretation (possible reasons, possible migration). Never claim money moved from one pool or sector to another; say it "looks like" or "is consistent with". If a value says "no baseline yet", say tracking is too recent. No price predictions, no buy/sell advice. Structure: title, 3-bullet TL;DR, "Hype vs Money" (one line per narrative), "Liquidity Radar" (gaining, losing, volume up but liquidity down, unusually active), "What to watch next week", one-line disclaimer.' },
            { role: 'user', content: `Week ${isoWeek()}. Data:\n${JSON.stringify(f)}` },
          ],
        }),
      });
      if (!res.ok) throw new Error(`DeepSeek ${res.status}`);
      const j = await res.json();
      const text = j.choices?.[0]?.message?.content?.trim();
      if (text) { md = text; ai = true; }
    } catch (e) { console.warn('DeepSeek failed, using template:', e.message); }
  }
  const name = `${isoWeek()}.md`;
  fs.writeFileSync(path.join(REPORTS, name), md);
  return { name, ai };
}

async function maybeWeeklyReport() {
  // Wait for a day of snapshots so the auto report can show observed liquidity changes.
  if (snaps.length > 1 && snaps.at(-1).t - snaps[0].t >= 24 * HOUR && !fs.existsSync(path.join(REPORTS, `${isoWeek()}.md`))) await writeReport();
}

// ---------- HTTP ----------
const DIST = path.join(DIR, 'web', 'dist');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };

// Built React app from web/dist. Unknown paths fall back to index.html.
function serveStatic(p, res) {
  const file = path.normalize(path.join(DIST, decodeURIComponent(p)));
  const inside = file.startsWith(DIST + path.sep);
  const target = inside && fs.existsSync(file) && fs.statSync(file).isFile() ? file : path.join(DIST, 'index.html');
  if (!fs.existsSync(target)) return send(res, 503, 'Frontend not built. Run: npm run build', 'text/plain; charset=utf-8');
  const hashed = target.includes(path.sep + 'assets' + path.sep);
  res.writeHead(200, { 'content-type': TYPES[path.extname(target)] || 'application/octet-stream', 'cache-control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache' });
  fs.createReadStream(target).pipe(res);
}
const send = (res, code, body, type = 'application/json') => {
  res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(type === 'application/json' ? JSON.stringify(body) : body);
};

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname === '/api/state') return send(res, 200, state);
    if (req.method === 'POST' && !adminOk(req)) return send(res, 403, { error: ADMIN_TOKEN ? 'Wrong admin token' : 'Disabled: set ADMIN_TOKEN to enable' });
    if (url.pathname === '/api/config') return send(res, 200, { adminLocked: !LOCAL || !!ADMIN_TOKEN });
    if (url.pathname === '/api/refresh' && req.method === 'POST') { await refresh(); return send(res, 200, { ok: state.status === 'ok', error: state.error }); }
    if (url.pathname === '/api/reports') return send(res, 200, fs.readdirSync(REPORTS).filter((f) => f.endsWith('.md')).sort().reverse());
    if (url.pathname === '/api/report' && req.method === 'POST') return send(res, 200, await writeReport());
    const m = url.pathname.match(/^\/api\/reports\/(\d{4}-W\d{2}\.md)$/); // strict name: no path traversal
    if (m && fs.existsSync(path.join(REPORTS, m[1]))) return send(res, 200, fs.readFileSync(path.join(REPORTS, m[1]), 'utf8'), 'text/markdown; charset=utf-8');
    if (url.pathname.startsWith('/api/')) return send(res, 404, { error: 'not found' });
    serveStatic(url.pathname, res);
  } catch (e) { send(res, 500, { error: e.message }); }
}).listen(PORT, HOST, () => console.log(`Narrative War Room on http://${HOST}:${PORT}`));

refresh();
setInterval(refresh, REFRESH_MIN * 60e3);

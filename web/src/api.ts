// Shapes returned by the Node server (server.js). Only fields the UI reads are typed.
export type Win = 24 | 168;
export interface Delta { pct: number | null; abs: number; hours: number; partial: boolean; pools?: number }
export type Windowed = Partial<Record<Win, Delta | null>>;
export type VerdictKey = 'hype' | 'confirmed' | 'accumulation' | 'cooling' | 'inflow' | 'outflow' | 'steady' | 'unknown';

export interface Token { id: string; name: string; symbol: string; image: string; price: number | null; mcap: number | null; p24: number | null; p7: number | null }
export interface Narrative {
  id: string; name: string; hasDex: boolean; hasMarket: boolean;
  marketCap: number | null; mc24: number | null; mc7: number | null; volume24: number | null;
  dexVol24: number | null; dexVolChg24: number | null; liquidity: number | null; liq: Windowed;
  activeTokens: number; trackedTokens: number; breadth7: number | null; medianPrice7: number | null;
  newPools24: number | null; newPools7: number | null; newPoolsCapped: boolean;
  curve: number[]; top: Token[];
  verdict: { key: VerdictKey; label: string }; hype: number | null; money: number | null; insight: string;
}
export interface Pool {
  addr: string; name: string; dex?: string; reserve: number; vol24: number; vol6: number; vol1: number;
  price24: number | null; buys: number; sells: number; created?: string; sectors: string[];
  turnover: number | null; accel: number | null; liq: Windowed; url: string;
}
export interface Sector { id: string; name: string; reserve: number; vol24: number; pools: number; liq: Windowed; series: [number, number][] }
export interface Mover extends Token { sector: string; spark: number[] }
export interface Lists { gaining: string[]; losing: string[]; hypeNoDepth: string[] }
export interface State {
  status: 'loading' | 'refreshing' | 'ok' | 'error'; error: string | null;
  updatedAt: number; trackingSince: number; snapshots: number; refreshMin: number; aiEnabled: boolean;
  narratives: Narrative[];
  global: { mcap: number; vol: number; mcap24: number; btc: number; eth: number } | null;
  movers: { gainers: Mover[]; losers: Mover[] };
  radar: {
    pools: Record<string, Pool>; lists: Record<Win, Lists>; hotSmall: string[]; medianTurnover: number;
    sectors: Sector[]; migration: Record<Win, { text: string | null; hours: number | null; partial?: boolean }>; newSolanaPools: number;
  };
}

export async function getState(): Promise<State> {
  const r = await fetch('/api/state');
  if (!r.ok) throw new Error(`Server returned ${r.status}`);
  return r.json();
}

// POSTs that spend API quota. The server asks for an admin token when it is public.
export async function adminPost<T>(path: string, token: string | null): Promise<{ status: number; body: T & { error?: string } }> {
  const r = await fetch(path, { method: 'POST', headers: token ? { 'x-admin-token': token } : {} });
  return { status: r.status, body: await r.json() };
}

export const adminLocked = async () => ((await (await fetch('/api/config')).json()) as { adminLocked: boolean }).adminLocked;

// ---------- formatting ----------
export function usd(x: number | null | undefined): string {
  if (x == null || !isFinite(x)) return '–';
  const a = Math.abs(x);
  const s = a >= 1e12 ? (a / 1e12).toFixed(2) + 'T' : a >= 1e9 ? (a / 1e9).toFixed(2) + 'B' : a >= 1e6 ? (a / 1e6).toFixed(1) + 'M' : a >= 1e3 ? (a / 1e3).toFixed(0) + 'K' : a.toFixed(0);
  return (x < 0 ? '-$' : '$') + s;
}
export const pct = (x: number | null | undefined, d = 1) => (x == null || !isFinite(x) ? '–' : (x > 0 ? '+' : '') + x.toFixed(d) + '%');
export const price = (x: number | null) => (x == null ? '–' : x >= 1 ? '$' + x.toLocaleString('en-US', { maximumFractionDigits: 2 }) : '$' + x.toPrecision(3));
export const span = (h: number) => (h >= 36 ? `${Math.round(h / 24)} days` : `${Math.max(1, Math.round(h))} hours`);
export const tone = (x: number | null | undefined): 'success' | 'danger' | 'neutral' => (x == null || x === 0 ? 'neutral' : x > 0 ? 'success' : 'danger');
export const trendColor = (x: number | null | undefined) => (x == null ? 'var(--text-muted)' : x >= 0 ? 'var(--success)' : 'var(--danger)');
export function ago(t: number) {
  const m = Math.round((Date.now() - t) / 60e3);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
}

export const VERDICT_TONE: Record<VerdictKey, 'neutral' | 'success' | 'info' | 'warning' | 'danger'> = {
  hype: 'warning', confirmed: 'success', accumulation: 'info', inflow: 'success', cooling: 'danger', outflow: 'danger', steady: 'neutral', unknown: 'neutral',
};

// Sum of observed sector changes; base is the matched pools' earlier liquidity.
export function sumDelta(sectors: Sector[], w: Win) {
  const k = sectors.filter((s) => s.liq[w]);
  if (!k.length) return null;
  const abs = k.reduce((a, s) => a + s.liq[w]!.abs, 0);
  const base = k.reduce((a, s) => a + s.reserve - s.liq[w]!.abs, 0);
  return { abs, pct: base ? (100 * abs) / base : null, hours: Math.max(...k.map((s) => s.liq[w]!.hours)) };
}

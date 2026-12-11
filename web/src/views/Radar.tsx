import { useState } from 'react';
import { Droplets } from 'lucide-react';
import { MetricCard } from '@/components/arc/metric-card/metric-card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/arc/tabs/tabs';
import { SortableDataTable } from '@/components/arc/sortable-data-table/sortable-data-table';
import { DonutChart } from '@/components/arc/donut-chart/donut-chart';
import { Badge } from '@/components/arc/badge/badge';
import { EmptyState } from '@/components/arc/empty-state/empty-state';
import { type Delta, type State, type Win, pct, span, sumDelta, trendColor, usd } from '@/api';
import { InfoTip } from './WarRoom';
import { HistoryLoader } from './HistoryLoader';
import s from '@/app.module.css';

const QUESTIONS = [
  { key: 'gaining', label: 'Attracting liquidity', text: 'Pools whose liquidity grew most in dollars. Only pools seen in both snapshots count.' },
  { key: 'losing', label: 'Losing liquidity', text: 'Pools whose liquidity fell most in dollars.' },
  { key: 'hypeNoDepth', label: 'Volume up, liquidity down', text: 'The last 6 hours trade faster than the 24 hour average while liquidity falls. Thin markets move sharply.' },
  { key: 'hotSmall', label: 'Busy for its size', text: 'Daily volume divided by liquidity is over 5 times the typical pool. Pools under $20K are hidden.' },
] as const;

const color = (l?: Delta | null) => (!l ? 'var(--text-muted)' : l.abs >= 0 ? 'var(--success)' : 'var(--danger)');

// Hubs are sectors sorted from losing to gaining; pools orbit their first sector.
function MigrationMap({ S, w }: { S: State; w: Win }) {
  const r = S.radar, W = 1160, H = 470;
  const hubs = [...r.sectors].filter((x) => x.pools).sort((a, b) => (a.liq[w]?.abs ?? 0) - (b.liq[w]?.abs ?? 0));
  if (!hubs.length) return <EmptyState icon={<Droplets size={24} />} title="No pools yet" description="Solana pools appear after the first refresh." />;
  const maxRes = Math.max(...hubs.map((x) => x.reserve)) || 1;
  const pos = new Map(hubs.map((x, i) => [x.id, { x: (W / hubs.length) * (i + 0.5), y: i % 2 ? H * 0.56 : H * 0.4, r: 14 + 22 * Math.sqrt(x.reserve / maxRes) }]));
  const seen = new Set<string>();
  const losers = hubs.filter((x) => (x.liq[w]?.abs ?? 0) < 0).slice(0, 2);
  const gainers = hubs.filter((x) => (x.liq[w]?.abs ?? 0) > 0).slice(-2);
  return (
    <svg className={s.chartSvg} viewBox={`0 0 ${W} ${H + 70}`} role="img" aria-label="Solana DEX liquidity by sector, sorted from losing to gaining">
      <defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0L10,5L0,10z" fill="var(--accent)" /></marker></defs>
      {hubs.map((hub) => {
        const h = pos.get(hub.id)!;
        const mine = Object.values(r.pools).filter((p) => p.sectors[0] === hub.id && !seen.has(p.addr)).sort((a, b) => b.reserve - a.reserve).slice(0, 26);
        mine.forEach((p) => seen.add(p.addr));
        return (
          <g key={hub.id}>
            {mine.map((p, i) => {
              const ang = i * 2.39996, dist = h.r + 22 + 22 * Math.sqrt(i); // golden-angle spiral
              const x = h.x + Math.cos(ang) * dist, y = h.y + Math.sin(ang) * dist * 0.9, c = color(p.liq[w]);
              return (
                <g key={p.addr}>
                  <line x1={h.x} y1={h.y} x2={x} y2={y} stroke={c} strokeOpacity=".3" />
                  <a href={p.url} target="_blank" rel="noopener noreferrer">
                    <circle cx={x} cy={y} r={3 + 7 * Math.sqrt(Math.sqrt(p.reserve / maxRes))} fill="var(--surface)" stroke={c} strokeWidth="1.5">
                      <title>{`${p.name} · ${usd(p.reserve)} · ${p.liq[w] ? pct(p.liq[w]!.pct) : 'no history yet'}`}</title>
                    </circle>
                  </a>
                </g>
              );
            })}
          </g>
        );
      })}
      {losers.flatMap((a) => gainers.map((b) => {
        const p = pos.get(a.id)!, q = pos.get(b.id)!;
        return <path key={a.id + b.id} d={`M${p.x},${p.y - p.r} Q${(p.x + q.x) / 2},20 ${q.x},${q.y - q.r}`} fill="none" stroke="var(--accent)" strokeWidth="1.5" strokeDasharray="6 6" markerEnd="url(#arr)"><title>{`Possible shift from ${a.name} to ${b.name}. Not proven.`}</title></path>;
      }))}
      {hubs.map((hub) => {
        const h = pos.get(hub.id)!, l = hub.liq[w], lx = Math.max(90, Math.min(W - 90, h.x));
        return (
          <g key={hub.id + 'hub'}>
            <circle cx={h.x} cy={h.y} r={h.r} fill="var(--surface-raised)" stroke={color(l)} strokeWidth="2.5"><title>{`${hub.name}: ${usd(hub.reserve)} in ${hub.pools} pools`}</title></circle>
            <text x={lx} y={h.y + h.r + 88} textAnchor="middle" fill="var(--foreground)" fontSize="15" fontWeight="500" paintOrder="stroke" stroke="var(--surface)" strokeWidth="5">{hub.name}</text>
            <text x={lx} y={h.y + h.r + 106} textAnchor="middle" fill={color(l)} fontSize="14" paintOrder="stroke" stroke="var(--surface)" strokeWidth="5">{l ? `${usd(l.abs)} (${pct(l.pct)})` : usd(hub.reserve)}</text>
          </g>
        );
      })}
    </svg>
  );
}

function PoolTable({ S, w, addrs }: { S: State; w: Win; addrs: string[] }) {
  if (!addrs.length) {
    const has = !!sumDelta(S.radar.sectors, w);
    return <EmptyState icon={<Droplets size={24} />} title={has ? 'Nothing matches right now' : 'Waiting for history'} description={has ? 'No pool meets this condition in the selected window.' : 'This needs two snapshots at least 20 minutes apart. Keep the app running.'} />;
  }
  const P = S.radar.pools;
  const rows = addrs.map((a) => {
    const p = P[a], l = p.liq[w];
    return {
      addr: a, name: p.name, url: p.url, dex: p.dex ?? '', sector: p.sectors.map((id) => S.radar.sectors.find((x) => x.id === id)?.name).filter(Boolean).join(', ') || 'Other',
      reserve: p.reserve, change: l?.abs ?? 0, changePct: l?.pct ?? null, vol24: p.vol24, turnover: p.turnover ?? 0, accel: p.accel ?? 0,
      buyShare: p.buys + p.sells ? Math.round((100 * p.buys) / (p.buys + p.sells)) : 50, price24: p.price24 ?? 0,
    };
  });
  type Row = (typeof rows)[number];
  return (
    <SortableDataTable<Row>
      rows={rows} rowKey="addr" caption="Pools" itemName={{ one: 'pool', other: 'pools' }}
      columns={[
        { key: 'name', label: 'Pool', render: (v, r) => <span><a className={s.linkBtn} href={r.url} target="_blank" rel="noopener noreferrer">{v as string}</a> <span className={s.small + ' ' + s.muted}>{r.dex}</span></span> },
        { key: 'sector', label: 'Sector', render: (v) => <span className={s.secondary}>{v as string}</span> },
        { key: 'reserve', label: 'Liquidity', render: (v) => usd(v as number) },
        { key: 'change', label: `Change ${w === 24 ? '24h' : '7d'}`, render: (v, r) => <span className={s.num} style={{ color: trendColor(v as number) }}>{usd(v as number)} <span className={s.muted}>{pct(r.changePct)}</span></span> },
        { key: 'vol24', label: 'Volume 24h', render: (v) => usd(v as number) },
        { key: 'turnover', label: 'Turnover', render: (v) => `${(v as number).toFixed(1)}x` },
        { key: 'accel', label: 'Pace', render: (v) => <span style={{ color: (v as number) > 1.2 ? 'var(--warning)' : undefined }}>{(v as number).toFixed(2)}x</span> },
        { key: 'buyShare', label: 'Buys', render: (v) => <span title={`${v}% of trades are buys`}><span className={s.split}><i style={{ width: `${v}%` }} /></span></span> },
        { key: 'price24', label: 'Price 24h', render: (v) => <span style={{ color: trendColor(v as number) }}>{pct(v as number)}</span> },
      ]}
    />
  );
}

export function Radar({ S, w }: { S: State; w: Win }) {
  const r = S.radar, pools = Object.values(r.pools), m = r.migration[w];
  const [q, setQ] = useState<string>('gaining');
  const tot = pools.reduce((a, p) => a + p.reserve, 0), vol = pools.reduce((a, p) => a + p.vol24, 0);
  const d = sumDelta(r.sectors, w);
  const best = r.sectors.filter((x) => x.liq[w]).sort((a, b) => b.liq[w]!.abs - a.liq[w]!.abs)[0];
  const flags = r.lists[w].hypeNoDepth.length + r.hotSmall.length;
  const rows = [...r.sectors].sort((a, b) => (b.liq[w]?.pct ?? -1e9) - (a.liq[w]?.pct ?? -1e9));
  const mx = Math.max(1, ...rows.map((x) => Math.abs(x.liq[w]?.pct ?? 0)));
  const listFor = (k: string) => (k === 'hotSmall' ? r.hotSmall : r.lists[w][k as 'gaining' | 'losing' | 'hypeNoDepth']);

  return (
    <>
      <HistoryLoader S={S} />
      <div className={s.kpis}>
        <MetricCard label="Pools tracked" value={pools.length} context={`${r.sectors.length} sectors on Solana DEXs`} />
        <MetricCard label="Tracked liquidity" value={Math.round(tot / 1e6)} suffix="M" context={`${usd(vol)} traded in 24 hours`} />
        <MetricCard label={`Net liquidity change, ${w === 24 ? '24h' : '7d'}`} value={d ? Math.round(d.abs / 1e3) : 0} suffix="K" context={d ? `Same pools, over ${span(d.hours)}` : 'Waiting for a second snapshot'} change={d ? pct(d.pct) : undefined} />
        <MetricCard label="Leading sector" value={best ? Math.round(best.liq[w]!.abs / 1e3) : 0} suffix="K" context={best ? best.name : 'Needs history'} change={best ? pct(best.liq[w]!.pct) : undefined} />
        <MetricCard label="Warning flags" value={flags} context={`${r.lists[w].hypeNoDepth.length} thin depth, ${r.hotSmall.length} busy for size`} />
      </div>

      <div className={s.row}>
        <section className={s.panel}>
          <div className={s.panelHead}>
            <div><h2>Liquidity migration map</h2><p>Sectors sorted from losing to gaining. Select a pool to open it on GeckoTerminal.</p></div>
            <span className={s.grow} />
            <InfoTip text="Hubs are sectors and dots are pools. Color shows observed liquidity change. Dashed arrows mark a possible shift, which is an assumption." />
          </div>
          <MigrationMap S={S} w={w} />
          <div className={s.legend}>
            <span><i style={{ background: 'var(--success)' }} />Liquidity grew</span>
            <span><i style={{ background: 'var(--danger)' }} />Liquidity fell</span>
            <span><i style={{ background: 'var(--text-muted)' }} />No history yet</span>
            <span>Dashed arrow: possible shift, not proven</span>
          </div>
        </section>
        <div className={s.stack}>
          <section className={s.panel}>
            <div className={s.panelHead}>
              <div><h2>Migration read</h2><p>What the snapshots show</p></div>
              <span className={s.grow} />
              <Badge tone={m.text ? 'info' : 'neutral'} size="sm">{m.text ? 'Observed' : 'Collecting'}</Badge>
            </div>
            <div className={s.panelBody}>
              <p className={s.story}>{m.text ?? `Migration needs two snapshots at least 20 minutes apart. The next one is due within ${S.refreshMin} minutes.`}{m.partial ? ' Tracking started recently, so this covers less than the selected window.' : ''}</p>
              {rows.map((x) => {
                const v = x.liq[w]?.pct ?? null, wd = v == null ? 0 : (Math.abs(v) / mx) * 50;
                return (
                  <div className={s.divRow} key={x.id}>
                    <span>{x.name}</span>
                    <span className={s.track}>{v != null && <i style={{ left: `${v >= 0 ? 50 : 50 - wd}%`, width: `${wd}%`, background: trendColor(v) }} />}</span>
                    <span className={s.num} style={{ textAlign: 'right', color: trendColor(v) }}>{v == null ? '–' : pct(v)}</span>
                  </div>
                );
              })}
            </div>
          </section>
          <section className={s.panel}>
            <div className={s.panelHead}><div><h2>Where liquidity sits</h2><p>Tracked Solana liquidity by sector</p></div></div>
            <div className={s.panelBody}>
              <DonutChart label="Solana liquidity by sector" data={r.sectors.filter((x) => x.reserve > 0).map((x) => ({ key: x.id, label: x.name, value: x.reserve }))} formatValue={(v) => usd(v)} size={170} />
            </div>
          </section>
        </div>
      </div>

      <section className={s.panel}>
        <div className={s.panelHead}><div><h2>Pool questions</h2><p>{QUESTIONS.find((x) => x.key === q)!.text}</p></div></div>
        <div className={s.tabsPad}>
          <Tabs value={q} onValueChange={setQ}>
            <TabsList aria-label="Pool questions">
              {QUESTIONS.map((x) => <TabsTrigger key={x.key} value={x.key}>{`${x.label} · ${listFor(x.key).length}`}</TabsTrigger>)}
            </TabsList>
            {QUESTIONS.map((x) => <TabsContent key={x.key} value={x.key}><PoolTable S={S} w={w} addrs={listFor(x.key)} /></TabsContent>)}
          </Tabs>
        </div>
      </section>
    </>
  );
}

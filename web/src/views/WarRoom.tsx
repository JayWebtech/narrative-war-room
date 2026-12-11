import { useMemo, useState } from 'react';
import { Info } from 'lucide-react';
import { Treemap, type TreemapNode } from '@/components/arc/treemap/treemap';
import SegmentedControl from '@/components/arc/segmented-control/segmented-control';
import { LineChart } from '@/components/arc/line-chart/line-chart';
import { Gauge } from '@/components/arc/gauge/gauge';
import { MetricCard } from '@/components/arc/metric-card/metric-card';
import { DonutChart } from '@/components/arc/donut-chart/donut-chart';
import { SortableDataTable } from '@/components/arc/sortable-data-table/sortable-data-table';
import { ChipGroup } from '@/components/arc/chip-group/chip-group';
import { Badge } from '@/components/arc/badge/badge';
import { Sparkline } from '@/components/arc/sparkline/sparkline';
import { Tooltip } from '@/components/arc/tooltip/tooltip';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/arc/tabs/tabs';
import { HistoryLoader } from './HistoryLoader';
import { EmptyState } from '@/components/arc/empty-state/empty-state';
import { type Mover, type Narrative, type State, type Win, VERDICT_TONE, pct, price, span, sumDelta, tone, trendColor, usd } from '@/api';
import s from '@/app.module.css';

export function InfoTip({ text }: { text: string }) {
  return <Tooltip content={text}><button type="button" className={s.infoBtn} aria-label={text}><Info size={12} /></button></Tooltip>;
}

type Measure = 'mcap' | 'dex' | 'liq';
const MEASURES = [
  { value: 'mcap', label: 'Market cap' },
  { value: 'dex', label: 'DEX volume' },
  { value: 'liq', label: 'DEX liquidity' },
];

function treeFor(ns: Narrative[], m: Measure, w: Win): TreemapNode {
  if (m === 'mcap') {
    return {
      id: 'all', label: 'All narratives',
      children: ns.filter((n) => n.marketCap).map((n) => {
        const top = n.top.filter((t) => t.mcap);
        const rest = n.marketCap! - top.reduce((a, t) => a + t.mcap!, 0);
        return {
          id: n.id, label: n.name,
          children: [
            ...top.map((t) => ({ id: `${n.id}:${t.id}`, label: t.symbol.toUpperCase(), value: t.mcap!, color: t.p7 ?? 0 })),
            ...(rest > 0 ? [{ id: `${n.id}:rest`, label: 'Other tokens', value: rest, color: n.mc7 ?? 0 }] : []),
          ],
        };
      }),
    };
  }
  return {
    id: 'all', label: 'All narratives',
    children: ns.filter((n) => (m === 'dex' ? n.dexVol24 : n.liquidity)).map((n) => ({
      id: n.id, label: n.name, value: (m === 'dex' ? n.dexVol24 : n.liquidity)!, color: (m === 'dex' ? n.dexVolChg24 : n.liq[w]?.pct) ?? 0,
    })),
  };
}

function Drill({ n, w }: { n: Narrative; w: Win }) {
  const liq = n.liq[w];
  const np = w === 24 ? n.newPools24 : n.newPools7;
  const points = n.curve.map((v, i, a) => {
    const hoursAgo = Math.round(((a.length - 1 - i) * 168) / (a.length - 1));
    const label = hoursAgo === 0 ? 'Now' : hoursAgo < 24 ? `${hoursAgo} h ago` : `${Math.round(hoursAgo / 24)} d ago`;
    return { key: String(i), label, axisLabel: i % 12 === 0 ? label : undefined, values: { cap: v } };
  });
  return (
    <section className={s.panel} aria-label={`${n.name} details`}>
      <div className={s.panelHead}>
        <div><h2>{n.name}</h2><p>Selected narrative</p></div>
        <span className={s.grow} />
        <Badge tone={VERDICT_TONE[n.verdict.key]} dot>{n.verdict.label}</Badge>
      </div>
      <div className={s.panelBody}>
        <div className={s.drillTop}>
          <strong className={s.num}>{usd(n.marketCap ?? n.liquidity)}</strong>
          <Badge tone={tone(n.mc7)} size="sm">{`${pct(n.mc7)} 7d`}</Badge>
        </div>
        {points.length > 1
          ? <LineChart label={`${n.name} market cap`} data={points} series={[{ key: 'cap', label: 'Market cap' }]} height={150} legend={false} categoryLabel="Time" formatValue={(v) => usd(v)} formatTick={(v) => usd(v)} />
          : <p className={s.small + ' ' + s.muted}>No market category, so no market cap curve.</p>}
        <p className={s.insight}>{n.insight}</p>
        <div className={s.gauges}>
          <Gauge label="Hype" value={n.hype ?? 50} detail="Trading volume change" thresholds={[{ from: 0, tone: 'accent', label: 'Quiet' }, { from: 60, tone: 'warning', label: 'Heating up' }]} />
          <Gauge label="Money" value={n.money ?? 50} detail={liq && liq.hours >= 24 ? 'Liquidity change' : 'Market cap change, 7d'} thresholds={[{ from: 0, tone: 'danger', label: 'Leaving' }, { from: 45, tone: 'accent', label: 'Flat' }, { from: 55, tone: 'success', label: 'Arriving' }]} />
        </div>
        <div className={s.facts}>
          <div><span>DEX volume 24h</span><strong style={{ color: trendColor(n.dexVolChg24) }}>{pct(n.dexVolChg24)}</strong><span>{usd(n.dexVol24)}</span></div>
          <div><span>Liquidity {liq ? span(liq.hours) : ''}</span><strong style={{ color: trendColor(liq?.pct) }}>{liq ? pct(liq.pct) : 'Collecting'}</strong><span>{usd(n.liquidity)}</span></div>
          <div><span>New pools, {w === 24 ? '24h' : '7d'}</span><strong>{np ?? '–'}{n.newPoolsCapped && w === 168 && np != null ? '+' : ''}</strong><span>All chains</span></div>
          <div><span>Tokens up this week</span><strong>{n.breadth7 ?? '–'}%</strong><span>{n.activeTokens} active tokens</span></div>
        </div>
        {n.top.length > 0 && (
          <div className={s.list}>
            {n.top.slice(0, 6).map((t) => (
              <div className={s.listRow} key={t.id}>
                <img src={t.image} alt="" loading="lazy" />
                <span><b>{t.symbol.toUpperCase()}</b> <span className={s.small + ' ' + s.muted}>{price(t.price)} · {usd(t.mcap)}</span></span>
                <Badge tone={tone(t.p24)} size="sm">{pct(t.p24)}</Badge>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

function Quadrant({ ns, sel, onSelect }: { ns: Narrative[]; sel: string; onSelect: (id: string) => void }) {
  const W = 420, H = 320, p = 30;
  const X = (v: number) => p + (v / 100) * (W - 2 * p), Y = (v: number) => H - p - (v / 100) * (H - 2 * p);
  const maxCap = Math.max(...ns.map((n) => n.marketCap ?? 0)) || 1;
  const dots = ns.filter((n) => n.hype != null && n.money != null);
  const corner = (x: number, y: number, t: string, c: string, a: 'start' | 'end') => <text x={x} y={y} fontSize="11" fill={c} textAnchor={a}>{t}</text>;
  return (
    <section className={s.panel}>
      <div className={s.panelHead}>
        <div><h2>Hype vs money</h2><p>Up means more trading. Right means more capital.</p></div>
        <span className={s.grow} />
        <InfoTip text="Each dot is a narrative, sized by market cap. Top left is where trading attention runs ahead of capital." />
      </div>
      <div className={s.quadGrid}>
      <svg className={s.chartSvg} style={{ maxWidth: 640 }} viewBox={`0 0 ${W} ${H}`} role="group" aria-label="Narratives by hype and money">
        <rect x={p} y={p} width={W / 2 - p} height={H / 2 - p} fill="var(--warning)" opacity=".07" />
        <rect x={W / 2} y={p} width={W / 2 - p} height={H / 2 - p} fill="var(--success)" opacity=".06" />
        <rect x={p} y={H / 2} width={W / 2 - p} height={H / 2 - p} fill="var(--danger)" opacity=".06" />
        <line x1={W / 2} y1={p} x2={W / 2} y2={H - p} stroke="var(--border-strong)" strokeDasharray="3 3" />
        <line x1={p} y1={H / 2} x2={W - p} y2={H / 2} stroke="var(--border-strong)" strokeDasharray="3 3" />
        {corner(p + 8, p + 16, 'Hype > money', 'var(--warning)', 'start')}
        {corner(W - p - 8, p + 16, 'Money confirms hype', 'var(--success)', 'end')}
        {corner(p + 8, H - p - 8, 'Cooling off', 'var(--danger)', 'start')}
        {corner(W - p - 8, H - p - 8, 'Quiet accumulation', 'var(--success)', 'end')}
        <text x={W / 2} y={H - 8} fontSize="11" fill="var(--text-muted)" textAnchor="middle">Money</text>
        <text x={12} y={H / 2} fontSize="11" fill="var(--text-muted)" textAnchor="middle" transform={`rotate(-90 12 ${H / 2})`}>Hype</text>
        {dots.map((n, i) => {
          const r = 5 + 12 * Math.sqrt((n.marketCap ?? 0) / maxCap), x = X(n.money!), y = Y(n.hype!), on = sel === n.id;
          const crowded = dots.slice(0, i).some((o) => Math.abs(X(o.money!) - x) < 70 && Math.abs(Y(o.hype!) - y) < 16);
          const ly = crowded ? y + r + 13 : y - r - 5;
          return (
            <g key={n.id} className={s.clickable} role="button" tabIndex={0} aria-label={`${n.name}: hype ${n.hype}, money ${n.money}`} aria-pressed={on}
              onClick={() => onSelect(n.id)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onSelect(n.id))}>
              <circle cx={x} cy={y} r={r} fill={on ? 'var(--accent-subtle)' : 'var(--surface-muted)'} stroke={on ? 'var(--accent)' : 'var(--border-strong)'} strokeWidth={on ? 2 : 1} />
              <text x={x} y={ly} fontSize="11" fill={on ? 'var(--foreground)' : 'var(--text-secondary)'} textAnchor="middle" paintOrder="stroke" stroke="var(--surface)" strokeWidth="3">{n.name}</text>
            </g>
          );
        })}
      </svg>
      <div>
        <p className={s.groupTitle}>Biggest gaps</p>
        <p className={s.small + ' ' + s.muted} style={{ margin: '0 0 8px' }}>Hype score minus money score. A high number means trading is running ahead of capital.</p>
        <div className={s.list}>
          {[...dots].sort((a, b) => (b.hype! - b.money!) - (a.hype! - a.money!)).map((n) => (
            <div className={s.listRow} key={n.id} style={{ gridTemplateColumns: '1fr auto' }}>
              <button type="button" className={s.linkBtn} aria-current={sel === n.id} onClick={() => onSelect(n.id)}>{n.name}</button>
              <Badge tone={n.hype! - n.money! > 15 ? 'warning' : n.hype! - n.money! < -15 ? 'success' : 'neutral'} size="sm">{`${n.hype! - n.money! > 0 ? '+' : ''}${n.hype! - n.money!}`}</Badge>
            </div>
          ))}
        </div>
      </div>
      </div>
    </section>
  );
}

function Movers({ m }: { m: State['movers'] }) {
  const row = (t: Mover) => (
    <div className={`${s.listRow} ${s.moverRow}`} key={t.id}>
      <span><b>{t.symbol.toUpperCase()}</b> <span className={s.small + ' ' + s.muted}>{t.name}</span><br /><span className={s.small + ' ' + s.muted}>{price(t.price)} · {t.sector}</span></span>
      <Sparkline label="7 day price" data={t.spark} tone={(t.p24 ?? 0) >= 0 ? 'success' : 'danger'} width={130} height={34} interactive={false} />
      <Badge tone={tone(t.p24)}>{pct(t.p24, 2)}</Badge>
    </div>
  );
  return (
    <section className={s.panel}>
      <div className={s.panelHead}><div><h2>Top movers</h2><p>Narrative tokens above $50M, last 24 hours</p></div></div>
      <div className={`${s.panelBody} ${s.movers}`}>
        <div><p className={s.groupTitle} style={{ color: 'var(--success)' }}>Gainers</p><div className={s.list}>{m.gainers.map(row)}</div></div>
        <div><p className={s.groupTitle} style={{ color: 'var(--danger)' }}>Losers</p><div className={s.list}>{m.losers.map(row)}</div></div>
      </div>
    </section>
  );
}

export function WarRoom({ S, w }: { S: State; w: Win }) {
  const ns = S.narratives;
  const [measure, setMeasure] = useState<Measure>('mcap');
  const [focus, setFocus] = useState('all');
  const [sel, setSel] = useState(() => (ns.find((n) => n.verdict.key === 'hype') ?? [...ns].sort((a, b) => (b.marketCap ?? 0) - (a.marketCap ?? 0))[0]).id);
  const [verdicts, setVerdicts] = useState<string[]>([]);
  const [sub, setSub] = useState('quadrant');
  const tree = useMemo(() => treeFor(ns, measure, w), [ns, measure, w]);
  const selected = ns.find((n) => n.id === sel) ?? ns[0];

  // Headline numbers
  const withMc = ns.filter((n) => n.mc7 != null);
  const ups = withMc.filter((n) => n.mc7! > 0).length;
  const avg = withMc.reduce((a, n) => a + n.mc7!, 0) / (withMc.length || 1);
  const tok = ns.reduce((a, n) => a + n.trackedTokens, 0);
  const upTok = ns.reduce((a, n) => a + Math.round(((n.breadth7 ?? 0) * n.trackedTokens) / 100), 0);
  const hype = ns.filter((n) => n.verdict.key === 'hype').length;
  const solLiq = S.radar.sectors.reduce((a, x) => a + x.reserve, 0);
  const solChg = sumDelta(S.radar.sectors, w);
  const withM = ns.filter((n) => n.money != null);
  const conf = Math.round(withM.reduce((a, n) => a + n.money!, 0) / (withM.length || 1));
  const g = S.global;

  const verdictOptions = [...new Set(ns.map((n) => n.verdict.label))].map((l) => ({ value: l, label: l }));
  const rows = ns.filter((n) => !verdicts.length || verdicts.includes(n.verdict.label)).map((n) => ({
    id: n.id, name: n.name, verdict: n.verdict.label, vKey: n.verdict.key, marketCap: n.marketCap ?? 0, mc7: n.mc7 ?? 0,
    dex: n.dexVolChg24 ?? 0, liq: n.liq[w]?.pct ?? 0, hasLiq: !!n.liq[w], newPools: (w === 24 ? n.newPools24 : n.newPools7) ?? 0, active: n.activeTokens, breadth: n.breadth7 ?? 0,
  }));
  type Row = (typeof rows)[number];
  const pctCell = (v: unknown) => <span className={s.num} style={{ color: trendColor(v as number) }}>{pct(v as number)}</span>;

  return (
    <>
      <div className={s.kpis}>
        {g && <MetricCard label="Crypto market cap" value={Math.round(g.mcap / 1e9)} suffix="B" context={`BTC ${g.btc.toFixed(1)}% · ETH ${g.eth.toFixed(1)}% of total`} change={pct(g.mcap24, 2)} />}
        <MetricCard label="Narratives rising" value={ups} suffix={`\u00a0of ${withMc.length}`} context="Market cap up over 7 days" change={pct(avg)} />
        <MetricCard label="Tokens up this week" value={tok ? Math.round((100 * upTok) / tok) : 0} suffix="%" context={`${upTok.toLocaleString()} of ${tok.toLocaleString()} tracked tokens`} />
        <MetricCard label="Hype ahead of money" value={hype} suffix={hype === 1 ? "\u00a0narrative" : "\u00a0narratives"} context="Trading growing while capital shrinks" />
        <MetricCard label="Solana DEX liquidity" value={Math.round(solLiq / 1e6)} suffix="M" context={solChg ? `Observed over ${span(solChg.hours)}` : `${Object.keys(S.radar.pools).length} pools, history building`} change={solChg ? pct(solChg.pct) : undefined} />
      </div>

      <HistoryLoader S={S} />

      <div className={s.row}>
        <section className={s.panel}>
          <div className={s.panelHead}>
            <div><h2>Narrative heatmap</h2><p>{measure === 'mcap' ? 'Sized by market cap, shaded by 7 day change. Select a narrative to see its tokens.' : measure === 'dex' ? 'Sized by DEX volume, shaded by 24 hour volume change.' : 'Sized by DEX liquidity, shaded by observed liquidity change.'}</p></div>
            <span className={s.grow} />
            <SegmentedControl label="Size by" value={measure} onValueChange={(v) => { setMeasure(v as Measure); setFocus('all'); }} options={MEASURES} />
          </div>
          <div className={s.panelBody}>
            <Treemap
              data={tree} label="Crypto narratives" height={460} focus={focus}
              onFocusChange={(id) => { setFocus(id); if (ns.some((n) => n.id === id)) setSel(id); }}
              formatValue={(v) => usd(v)} colorLabel={measure === 'mcap' ? '7 day change' : measure === 'dex' ? 'Volume change' : 'Liquidity change'}
              formatColor={(v) => pct(v)} colorDomain={measure === 'dex' ? [-100, 100] : [-20, 20]}
              emptyLabel="Liquidity history is still building"
            />
          </div>
        </section>
        <Drill n={selected} w={w} />
      </div>

      <div>
        <Tabs value={sub} onValueChange={setSub}>
          <TabsList aria-label="More views">
            <TabsTrigger value="quadrant">Hype vs money map</TabsTrigger>
            <TabsTrigger value="table">All narratives</TabsTrigger>
            <TabsTrigger value="movers">Top movers</TabsTrigger>
            <TabsTrigger value="backdrop">Market backdrop</TabsTrigger>
          </TabsList>
          <TabsContent value="quadrant" className={s.subPanel}><Quadrant ns={ns} sel={sel} onSelect={setSel} /></TabsContent>
          <TabsContent value="table" className={s.subPanel}>
            <section className={s.panel}>
              <div className={s.panelHead}><div><h2>All narratives</h2><p>Select a name to open it in the detail panel</p></div></div>
              <div className={s.filters}><ChipGroup label="Filter by verdict" options={verdictOptions} value={verdicts} onValueChange={setVerdicts} /></div>
              {rows.length ? (
                <SortableDataTable<Row>
                  rows={rows} rowKey="id" caption="Narratives" itemName={{ one: 'narrative', other: 'narratives' }}
                  defaultSort={{ key: 'marketCap', direction: 'desc' }}
                  columns={[
                    { key: 'name', label: 'Narrative', render: (v, r) => <button type="button" className={s.linkBtn} aria-current={r.id === sel} onClick={() => setSel(r.id)}>{v as string}</button> },
                    { key: 'verdict', label: 'Verdict', render: (v, r) => <Badge tone={VERDICT_TONE[r.vKey]} size="sm">{v as string}</Badge> },
                    { key: 'marketCap', label: 'Market cap', render: (v) => (v ? usd(v as number) : <span className={s.muted}>–</span>) },
                    { key: 'mc7', label: '7d', render: pctCell },
                    { key: 'dex', label: 'DEX volume 24h', render: pctCell },
                    { key: 'liq', label: `Liquidity ${w === 24 ? '24h' : '7d'}`, render: (v, r) => (r.hasLiq ? pctCell(v) : <span className={s.muted}>–</span>) },
                    { key: 'newPools', label: 'New pools' },
                    { key: 'breadth', label: 'Tokens up', render: (v) => <span title={`${v}% of tokens up over 7 days`}><span className={s.split}><i style={{ width: `${v}%` }} /></span></span> },
                  ]}
                />
              ) : <EmptyState title="No narratives match" description="Clear a filter to see more narratives." />}
            </section>
          </TabsContent>
          <TabsContent value="movers" className={s.subPanel}><Movers m={S.movers} /></TabsContent>
          <TabsContent value="backdrop" className={s.subPanel}>
            <section className={s.panel}>
              <div className={s.panelHead}><div><h2>Market backdrop</h2><p>Dominance and how much capital confirms the moves</p></div></div>
              <div className={s.panelBody} style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 180px', gap: 16, alignItems: 'center' }}>
                {g ? <DonutChart label="Crypto market cap share" data={[{ key: 'btc', label: 'Bitcoin', value: g.btc }, { key: 'eth', label: 'Ethereum', value: g.eth }, { key: 'alt', label: 'Everything else', value: 100 - g.btc - g.eth }]} formatValue={(v) => `${v.toFixed(1)}%`} totalLabel="Whole market" size={180} />
                  : <EmptyState title="No market data" description="CoinGecko global data is unavailable right now." />}
                <Gauge label="Money confirmation" value={conf} detail="Average money score across narratives" thresholds={[{ from: 0, tone: 'danger', label: 'Capital leaving' }, { from: 45, tone: 'warning', label: 'Mixed' }, { from: 55, tone: 'success', label: 'Capital arriving' }]} />
              </div>
            </section>
          </TabsContent>
        </Tabs>
      </div>
    </>
  );
}

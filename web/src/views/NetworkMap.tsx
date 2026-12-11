import { useEffect, useMemo, useRef, useState } from 'react';
import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationLinkDatum, type SimulationNodeDatum } from 'd3-force';
import { drag } from 'd3-drag';
import { pointer, select } from 'd3-selection';
import { zoom, zoomIdentity } from 'd3-zoom';
import 'd3-transition';
import { ExternalLink, Pause, Play, Maximize2 } from 'lucide-react';
import { Button } from '@/components/arc/button/button';
import { Badge } from '@/components/arc/badge/badge';
import { type Delta, type State, type Win, pct, tone, usd } from '@/api';
import s from '@/app.module.css';

interface Node extends SimulationNodeDatum {
  id: string; kind: 'hub' | 'pool'; name: string; r: number; liq: Delta | null | undefined;
  reserve: number; vol24: number; buys: number; sells: number; turnover: number; url?: string; sectors: string[]; order: number;
}
interface Link extends SimulationLinkDatum<Node> { kind: 'member' | 'shift'; speed: number; dots: number; inward: boolean }

const H = 600;
const OTHER = 'other';

function buildGraph(S: State, w: Win) {
  const r = S.radar;
  const tagged = Object.values(r.pools).filter((p) => p.sectors.length);
  const untagged = Object.values(r.pools).filter((p) => !p.sectors.length).sort((a, b) => b.reserve - a.reserve).slice(0, 40);
  const hubsRaw = [...r.sectors.filter((x) => x.pools), ...(untagged.length ? [{ id: OTHER, name: 'Other Solana pools', reserve: untagged.reduce((a, p) => a + p.reserve, 0), vol24: untagged.reduce((a, p) => a + p.vol24, 0), pools: untagged.length, liq: {} as Partial<Record<Win, Delta | null>> }] : [])]
    .sort((a, b) => (a.liq[w]?.abs ?? 0) - (b.liq[w]?.abs ?? 0)); // losing on the left, gaining on the right
  const hubs: Node[] = hubsRaw.map((h, i) => ({
    id: 'hub:' + h.id, kind: 'hub', name: h.name, r: Math.max(16, Math.min(34, 10 + 4 * Math.log10(Math.max(h.reserve, 1e4) / 1e3))),
    liq: h.liq[w], reserve: h.reserve, vol24: h.vol24, buys: 0, sells: 0, turnover: h.reserve ? h.vol24 / h.reserve : 0, sectors: [h.id], order: hubsRaw.length > 1 ? i / (hubsRaw.length - 1) : 0.5,
  }));
  const hubOrder = new Map(hubs.map((h) => [h.sectors[0], h.order]));
  const pools: Node[] = [...tagged, ...untagged].map((p) => {
    const secs = p.sectors.length ? p.sectors : [OTHER];
    return {
      id: p.addr, kind: 'pool', name: p.name, r: 2.5 + 2.1 * Math.log10(Math.max(p.reserve, 1e3) / 1e3), liq: p.liq[w], reserve: p.reserve, vol24: p.vol24,
      buys: p.buys, sells: p.sells, turnover: p.turnover ?? 0, url: p.url, sectors: secs,
      order: secs.reduce((a, id) => a + (hubOrder.get(id) ?? 0.5), 0) / secs.length,
    };
  });
  const links: Link[] = pools.flatMap((p) => p.sectors.filter((id) => hubOrder.has(id)).map((id) => {
    const t = Math.min(p.turnover, 20);
    return { source: p.id, target: 'hub:' + id, kind: 'member' as const, speed: 0.08 + (t / 20) * 0.5, dots: p.vol24 > 0 ? (t > 5 ? 3 : t > 0.5 ? 2 : 1) : 0, inward: p.buys >= p.sells };
  }));
  // Possible shifts between the biggest losing and gaining sectors. An assumption, drawn dashed.
  const losers = hubs.filter((h) => (h.liq?.abs ?? 0) < 0).slice(0, 2), gainers = hubs.filter((h) => (h.liq?.abs ?? 0) > 0).slice(-2);
  for (const a of losers) for (const b of gainers) links.push({ source: a.id, target: b.id, kind: 'shift', speed: 0.12, dots: 2, inward: true });
  return { nodes: [...hubs, ...pools], links };
}

function readColors(el: Element) {
  const c = getComputedStyle(el);
  const v = (n: string) => c.getPropertyValue(n).trim();
  return { up: v('--success'), down: v('--danger'), muted: v('--text-muted'), fg: v('--foreground'), bg: v('--surface'), raised: v('--surface-raised'), border: v('--border-strong'), accent: v('--accent'), font: v('--font-body') || 'sans-serif' };
}

export function NetworkMap({ S, w }: { S: State; w: Win }) {
  const graph = useMemo(() => buildGraph(S, w), [S, w]);
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const fitRef = useRef<() => void>(() => {});
  const [hover, setHover] = useState<Node | null>(null);
  const [selected, setSelected] = useState<Node | null>(null);
  const [paused, setPaused] = useState(false);
  const live = useRef({ hover: null as Node | null, selected: null as Node | null, paused: false });
  live.current = { hover, selected, paused };

  useEffect(() => {
    const el = canvas.current!, wrap = box.current!;
    const ctx = el.getContext('2d')!;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let width = wrap.clientWidth, colors = readColors(wrap), t = zoomIdentity.translate(width / 2, H / 2), raf = 0;
    const dpr = Math.min(2, devicePixelRatio || 1);
    const { nodes, links } = graph;
    const neighbors = new Map<string, Set<string>>();
    for (const l of links) {
      const a = typeof l.source === 'object' ? (l.source as Node).id : String(l.source), b = typeof l.target === 'object' ? (l.target as Node).id : String(l.target);
      if (!neighbors.has(a)) neighbors.set(a, new Set()); if (!neighbors.has(b)) neighbors.set(b, new Set());
      neighbors.get(a)!.add(b); neighbors.get(b)!.add(a);
    }

    const size = () => { width = wrap.clientWidth; el.width = width * dpr; el.height = H * dpr; el.style.width = width + 'px'; el.style.height = H + 'px'; };
    size();
    const spread = () => Math.min(width * 0.7, 1000);
    const sim = forceSimulation<Node>(nodes)
      .force('link', forceLink<Node, Link>(links).id((d) => d.id).distance((l) => (l.kind === 'shift' ? 0 : (l.target as Node).r + 26 + (l.source as Node).r * 2)).strength((l) => (l.kind === 'shift' ? 0 : 0.5)))
      .force('charge', forceManyBody<Node>().strength((d) => (d.kind === 'hub' ? -500 : -14)))
      .force('collide', forceCollide<Node>((d) => d.r + 1.5))
      .force('x', forceX<Node>((d) => (d.order - 0.5) * spread()).strength((d) => (d.kind === 'hub' ? 0.35 : 0.04)))
      .force('y', forceY<Node>((d) => (d.kind === 'hub' ? (d.order * 7) % 2 > 1 ? 50 : -50 : 0)).strength((d) => (d.kind === 'hub' ? 0.2 : 0.03)));

    const hit = (px: number, py: number) => {
      const x = (px - t.x) / t.k, y = (py - t.y) / t.k;
      let best: Node | null = null, bestD = Infinity;
      for (const n of nodes) {
        const d = Math.hypot(n.x! - x, n.y! - y);
        if (d < n.r + 4 / t.k && d < bestD) { best = n; bestD = d; }
      }
      return best;
    };
    const ringColor = (n: Node) => (!n.liq ? colors.muted : n.liq.abs >= 0 ? colors.up : colors.down);

    const draw = (now: number) => {
      const { hover: hv, selected: sel, paused: ps } = live.current;
      const focus = hv ?? sel;
      const near = focus ? new Set([focus.id, ...(neighbors.get(focus.id) ?? [])]) : null;
      const alpha = (id: string) => (!near || near.has(id) ? 1 : 0.12);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, H);
      ctx.translate(t.x, t.y); ctx.scale(t.k, t.k);

      // links
      for (const l of links) {
        const a = l.source as Node, b = l.target as Node;
        const on = !near || (near.has(a.id) && near.has(b.id));
        ctx.globalAlpha = on ? (l.kind === 'shift' ? 0.8 : 0.28) : 0.04;
        ctx.strokeStyle = l.kind === 'shift' ? colors.accent : ringColor(a);
        ctx.lineWidth = (l.kind === 'shift' ? 1.6 : 0.8) / Math.sqrt(t.k);
        ctx.setLineDash(l.kind === 'shift' ? [6 / t.k, 6 / t.k] : []);
        ctx.beginPath();
        if (l.kind === 'shift') { const mx = (a.x! + b.x!) / 2, my = Math.min(a.y!, b.y!) - 140; ctx.moveTo(a.x!, a.y!); ctx.quadraticCurveTo(mx, my, b.x!, b.y!); }
        else { ctx.moveTo(a.x!, a.y!); ctx.lineTo(b.x!, b.y!); }
        ctx.stroke();
      }
      ctx.setLineDash([]);

      // moving dots: trading activity along each pool link, and possible shifts between sectors
      if (!reduce && !ps) {
        for (const l of links) {
          if (!l.dots) continue;
          const a = l.source as Node, b = l.target as Node;
          if (near && !(near.has(a.id) && near.has(b.id))) continue;
          ctx.fillStyle = l.kind === 'shift' ? colors.accent : a.liq ? ringColor(a) : colors.fg;
          ctx.globalAlpha = l.kind === 'shift' ? 0.95 : 0.7;
          for (let i = 0; i < l.dots; i++) {
            let f = ((now / 1000) * l.speed + i / l.dots + (a.index ?? 0) * 0.137) % 1;
            if (!l.inward) f = 1 - f; // inward: hub to pool (more buys than sells)
            let x: number, y: number;
            if (l.kind === 'shift') { const mx = (a.x! + b.x!) / 2, my = Math.min(a.y!, b.y!) - 140, u = 1 - f; x = u * u * a.x! + 2 * u * f * mx + f * f * b.x!; y = u * u * a.y! + 2 * u * f * my + f * f * b.y!; }
            else { x = b.x! + (a.x! - b.x!) * f; y = b.y! + (a.y! - b.y!) * f; }
            ctx.beginPath(); ctx.arc(x, y, (l.kind === 'shift' ? 2.6 : 1.5) / Math.sqrt(t.k), 0, Math.PI * 2); ctx.fill();
          }
        }
      }

      // nodes: pools first, hubs on top
      for (const kind of ['pool', 'hub'] as const) for (const n of nodes) {
        if (n.kind !== kind) continue;
        ctx.globalAlpha = alpha(n.id);
        ctx.beginPath(); ctx.arc(n.x!, n.y!, n.r, 0, Math.PI * 2);
        ctx.fillStyle = kind === 'hub' ? colors.raised : colors.bg; ctx.fill();
        ctx.lineWidth = (kind === 'hub' ? 2.5 : n === focus ? 2.5 : 1.3) / Math.sqrt(t.k);
        ctx.strokeStyle = n === focus ? colors.fg : ringColor(n); ctx.stroke();
      }

      // labels
      ctx.textAlign = 'center';
      for (const n of nodes) {
        const show = n.kind === 'hub' || n === focus || (near?.has(n.id) && t.k > 1.4) || (t.k > 2.4 && n.r > 6);
        if (!show) continue;
        ctx.globalAlpha = alpha(n.id);
        const fs = (n.kind === 'hub' ? 13 : 11) / Math.sqrt(t.k);
        ctx.font = `500 ${fs}px ${colors.font}`;
        ctx.lineWidth = 4 / t.k; ctx.strokeStyle = colors.bg; ctx.fillStyle = colors.fg;
        const y = n.y! + n.r + fs + 2;
        ctx.strokeText(n.name, n.x!, y); ctx.fillText(n.name, n.x!, y);
        if (n.kind === 'hub') {
          const sub = n.liq ? `${usd(n.liq.abs)} (${pct(n.liq.pct)})` : usd(n.reserve);
          ctx.font = `${fs * 0.9}px ${colors.font}`; ctx.fillStyle = ringColor(n);
          ctx.strokeText(sub, n.x!, y + fs + 1); ctx.fillText(sub, n.x!, y + fs + 1);
        }
      }
      ctx.globalAlpha = 1;
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);

    // zoom and pan on empty space, drag on nodes
    const zb = zoom<HTMLCanvasElement, unknown>().scaleExtent([0.3, 6]).on('zoom', (e) => { t = e.transform; });
    const db = drag<HTMLCanvasElement, unknown>()
      .subject((e) => hit(e.x, e.y))
      .on('start', (e) => { if (!e.active) sim.alphaTarget(0.25).restart(); const n = e.subject as Node; n.fx = n.x; n.fy = n.y; })
      .on('drag', (e) => { const [px, py] = pointer(e.sourceEvent, el); const n = e.subject as Node; n.fx = (px - t.x) / t.k; n.fy = (py - t.y) / t.k; })
      .on('end', (e) => { if (!e.active) sim.alphaTarget(0); const n = e.subject as Node; n.fx = null; n.fy = null; });
    const sel = select(el);
    sel.call(db).call(zb).call(zb.transform, t);
    // Fit every node in view, with room for labels.
    const fit = () => {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const n of nodes) { x0 = Math.min(x0, n.x! - n.r); x1 = Math.max(x1, n.x! + n.r); y0 = Math.min(y0, n.y! - n.r); y1 = Math.max(y1, n.y! + n.r + 34); }
      const k = Math.min(1.6, (width - 60) / (x1 - x0), (H - 70) / (y1 - y0));
      sel.transition().duration(reduce ? 0 : 600).call(zb.transform, zoomIdentity.translate(width / 2 - k * (x0 + x1) / 2, H / 2 + 12 - k * (y0 + y1) / 2).scale(k));
    };
    fitRef.current = fit;
    let fitted = false;
    sim.on('end.fit', () => { if (!fitted) { fitted = true; fit(); } });
    const early = setTimeout(() => { if (!fitted) fit(); }, 900);

    const move = (ev: PointerEvent) => {
      const [px, py] = pointer(ev, el);
      const n = hit(px, py);
      if (n !== live.current.hover) setHover(n);
      el.style.cursor = n ? 'pointer' : 'grab';
      if (tip.current) tip.current.style.transform = `translate(${Math.min(px + 14, width - 240)}px, ${py + 14}px)`;
    };
    const leave = () => setHover(null);
    const click = (ev: MouseEvent) => { const [px, py] = pointer(ev, el); setSelected(hit(px, py)); };
    el.addEventListener('pointermove', move); el.addEventListener('pointerleave', leave); el.addEventListener('click', click);

    const ro = new ResizeObserver(() => { size(); sim.force('x', forceX<Node>((d) => (d.order - 0.5) * spread()).strength((d) => (d.kind === 'hub' ? 0.35 : 0.04))).alpha(0.3).restart(); });
    ro.observe(wrap);
    const mo = new MutationObserver(() => { colors = readColors(wrap); });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-accent'] });

    return () => {
      cancelAnimationFrame(raf); clearTimeout(early); sim.stop(); ro.disconnect(); mo.disconnect();
      el.removeEventListener('pointermove', move); el.removeEventListener('pointerleave', leave); el.removeEventListener('click', click);
      sel.on('.zoom', null).on('.drag', null);
    };
  }, [graph]);

  const reset = () => fitRef.current();
  const info = selected ?? null;

  return (
    <div className={s.netWrap} ref={box}>
      <canvas ref={canvas} className={s.netCanvas} role="img" aria-label="Network of Solana pools linked to their sectors. Drag to move, scroll to zoom." />
      <div className={s.netControls}>
        <Button variant="secondary" size="sm" onClick={() => setPaused((p) => !p)} aria-pressed={paused}>{paused ? <Play size={14} /> : <Pause size={14} />}{paused ? 'Play motion' : 'Pause motion'}</Button>
        <Button variant="secondary" size="sm" onClick={reset}><Maximize2 size={14} />Reset view</Button>
      </div>
      {hover && (
        <div ref={tip} className={s.netTip} role="status">
          <b>{hover.name}</b>
          <span>{hover.kind === 'hub' ? `Sector · ${(graph.links.filter((l) => (l.target as Node).id === hover.id && l.kind === 'member').length)} pools` : `Pool · ${hover.sectors.join(', ')}`}</span>
          <span>{`Liquidity ${usd(hover.reserve)} · ${hover.liq ? `change ${pct(hover.liq.pct)}` : 'no history yet'}`}</span>
          <span>{`Volume 24h ${usd(hover.vol24)}`}</span>
        </div>
      )}
      {!hover && <div ref={tip} className={s.netTip} hidden />}
      {info && (
        <div className={s.netCard}>
          <div className={s.netCardHead}><b>{info.name}</b><Badge tone={tone(info.liq?.abs)} size="sm">{info.liq ? pct(info.liq.pct) : 'No history'}</Badge></div>
          <div className={s.small + ' ' + s.secondary}>
            {info.kind === 'hub' ? 'Sector' : 'Pool'} · liquidity {usd(info.reserve)} · volume 24h {usd(info.vol24)}
            {info.kind === 'pool' && ` · ${info.buys.toLocaleString()} buys, ${info.sells.toLocaleString()} sells`}
          </div>
          <div className={s.netCardActions}>
            {info.url && <Button variant="secondary" size="sm" onClick={() => window.open(info.url, '_blank', 'noopener')}><ExternalLink size={14} />Open on GeckoTerminal</Button>}
            <Button variant="ghost" size="sm" onClick={() => setSelected(null)}>Close</Button>
          </div>
        </div>
      )}
    </div>
  );
}

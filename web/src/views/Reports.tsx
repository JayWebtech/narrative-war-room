import { useEffect, useState, type ReactNode } from 'react';
import { FileText } from 'lucide-react';
import { Button } from '@/components/arc/button/button';
import { Skeleton } from '@/components/arc/skeleton/skeleton';
import { EmptyState } from '@/components/arc/empty-state/empty-state';
import { Badge } from '@/components/arc/badge/badge';
import s from '@/app.module.css';

// Minimal markdown: headings, bullet and numbered lists, bold, italics, paragraphs. React escapes all text.
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|\*[^*]+\*|_[^_]+_)/g).filter(Boolean).map((part, i) =>
    part.startsWith('**') ? <strong key={i}>{part.slice(2, -2)}</strong> : /^[*_].+[*_]$/.test(part) ? <em key={i}>{part.slice(1, -1)}</em> : part);
}
function Markdown({ src }: { src: string }) {
  const out: ReactNode[] = [];
  let list: ReactNode[] = [];
  const flush = () => { if (list.length) { out.push(<ul key={out.length}>{list}</ul>); list = []; } };
  src.split('\n').forEach((line, i) => {
    const h = line.match(/^(#{1,3})\s+(.*)/), li = line.match(/^\s*(?:[-*]|\d+\.)\s+(.*)/);
    if (li) { list.push(<li key={i}>{inline(li[1])}</li>); return; }
    flush();
    if (h) { const H = `h${h[1].length}` as 'h1' | 'h2' | 'h3'; out.push(<H key={i}>{inline(h[2])}</H>); }
    else if (/^-{3,}$/.test(line.trim())) out.push(<hr key={i} />);
    else if (line.trim()) out.push(<p key={i}>{inline(line)}</p>);
  });
  flush();
  return <>{out}</>;
}

export function Reports({ aiEnabled, onWrite, version }: { aiEnabled: boolean; onWrite: () => Promise<string | null>; version: number }) {
  const [list, setList] = useState<string[] | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const [body, setBody] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);

  useEffect(() => {
    fetch('/api/reports').then((r) => r.json()).then((l: string[]) => { setList(l); setCurrent((c) => (c && l.includes(c) ? c : l[0] ?? null)); });
  }, [version]);
  useEffect(() => {
    if (!current) return;
    setBody(null);
    fetch('/api/reports/' + current).then((r) => r.text()).then(setBody);
  }, [current, version]);

  const write = async () => {
    setWriting(true);
    try { const name = await onWrite(); if (name) setCurrent(name); } finally { setWriting(false); }
  };

  return (
    <div className={s.reportLayout}>
      <section className={s.panel}>
        <div className={s.panelHead}><div><h2>Weekly reports</h2><p>{`Written weekly${aiEnabled ? ' by DeepSeek' : ''} once a day of history exists`}</p></div></div>
        <div className={s.panelBody}><Button variant="primary" loading={writing} onClick={write} style={{ width: '100%' }}>Write this week's report</Button></div>
        <nav className={s.reportList} aria-label="Reports">
          {list === null ? <Skeleton lines={3} label="Loading reports" />
            : list.map((f) => <button key={f} type="button" aria-current={f === current} onClick={() => setCurrent(f)}>{f.replace('.md', '').replace('-W', ', week ')}</button>)}
        </nav>
      </section>
      <section className={s.panel}>
        <div className={s.panelHead}>
          <div><h2>{current ? current.replace('.md', '').replace('-W', ', week ') : 'Report'}</h2><p>Observed numbers are kept apart from interpretation</p></div>
          <span className={s.grow} />
          <Badge tone="warning" size="sm">Not financial advice</Badge>
        </div>
        {list?.length === 0 ? (
          <EmptyState icon={<FileText size={24} />} title="No reports yet" description="The first report is written after a day of data. You can also write one now." />
        ) : (
          <article className={s.report}><Skeleton lines={6} loading={body === null} label="Loading report">{body !== null && <Markdown src={body} />}</Skeleton></article>
        )}
      </section>
    </div>
  );
}

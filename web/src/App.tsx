import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/arc/tabs/tabs';
import SegmentedControl from '@/components/arc/segmented-control/segmented-control';
import { Button } from '@/components/arc/button/button';
import { Badge } from '@/components/arc/badge/badge';
import { ThemeSwitch, type Theme } from '@/components/arc/theme-switch/theme-switch';
import Toast from '@/components/arc/toast/toast';
import { Dialog, DialogClose, DialogContent } from '@/components/arc/dialog/dialog';
import { PasswordField } from '@/components/arc/password-field/password-field';
import { Alert } from '@/components/arc/alert/alert';
import { Skeleton } from '@/components/arc/skeleton/skeleton';
import { TextShimmer } from '@/components/arc/text-shimmer/text-shimmer';
import { type State, type Win, adminLocked, adminPost, ago, getState } from '@/api';
import { WarRoom } from '@/views/WarRoom';
import { Radar } from '@/views/Radar';
import { Reports } from '@/views/Reports';
import s from '@/app.module.css';

const TABS = ['war', 'radar', 'reports'] as const;
type Tab = (typeof TABS)[number];
const tabFromHash = (): Tab => (TABS as readonly string[]).includes(location.hash.slice(1)) ? (location.hash.slice(1) as Tab) : 'war';

export default function App() {
  const [S, setS] = useState<State | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>(tabFromHash);
  const [w, setW] = useState<Win>(168);
  const [theme, setTheme] = useState<Theme>(() => (localStorage.theme === 'light' ? 'light' : 'dark'));
  const [toast, setToast] = useState<{ open: boolean; title: string; description?: string }>({ open: false, title: '' });
  const [busy, setBusy] = useState(false);
  const [reportsVersion, setReportsVersion] = useState(0);
  const [askToken, setAskToken] = useState(false);
  const pending = useRef<((token: string | null) => void) | null>(null);

  const load = useCallback(async () => {
    try { const next = await getState(); setS(next); setLoadError(null); return next; }
    catch (e) { setLoadError((e as Error).message); return null; }
  }, []);

  useEffect(() => {
    let timer: number;
    const tick = async () => {
      const next = await load();
      timer = window.setTimeout(tick, next && next.status !== 'ok' && next.status !== 'error' ? 3000 : 5 * 60e3);
    };
    tick();
    return () => clearTimeout(timer);
  }, [load]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.theme = theme;
  }, [theme]);

  useEffect(() => {
    const onHash = () => setTab(tabFromHash());
    addEventListener('hashchange', onHash);
    return () => removeEventListener('hashchange', onHash);
  }, []);

  // Resolves with a token from the dialog, or null when cancelled.
  const getToken = async (): Promise<string | null | undefined> => {
    if (!(await adminLocked())) return undefined;
    if (localStorage.adminToken) return localStorage.adminToken;
    setAskToken(true);
    return new Promise((resolve) => { pending.current = resolve; });
  };

  const runAdmin = async <T,>(path: string, done: (body: T) => string): Promise<T | null> => {
    const token = await getToken();
    if (token === null) return null;
    setBusy(true);
    try {
      const { status, body } = await adminPost<T>(path, token ?? null);
      if (status === 403) { delete localStorage.adminToken; setToast({ open: true, title: 'Admin token needed', description: body.error }); return null; }
      if (body.error) { setToast({ open: true, title: 'Something went wrong', description: body.error }); return null; }
      setToast({ open: true, title: done(body) });
      await load();
      return body;
    } finally { setBusy(false); }
  };

  const refresh = () => runAdmin<{ ok: boolean }>('/api/refresh', () => 'Data refreshed');
  const writeReport = async () => {
    const r = await runAdmin<{ name: string; ai: boolean }>('/api/report', (b) => (b.ai ? 'Report written by DeepSeek' : 'Report written from the template'));
    setReportsVersion((v) => v + 1);
    return r?.name ?? null;
  };

  const changeTab = (v: string) => { setTab(v as Tab); history.replaceState(null, '', '#' + v); };
  const live = S?.status === 'ok';

  return (
    <div className={s.shell}>
      <Tabs value={tab} onValueChange={changeTab}>
        <header className={s.header}>
          <div className={s.brand}><strong>Narrative war room</strong><span>Where crypto attention and money move</span></div>
          <TabsList aria-label="Sections" className={s.headerTabs}>
            <TabsTrigger value="war">Hype vs money</TabsTrigger>
            <TabsTrigger value="radar">Liquidity radar</TabsTrigger>
            <TabsTrigger value="reports">Reports</TabsTrigger>
          </TabsList>
          <span className={s.grow} />
          {S?.updatedAt ? (
            <span className={s.status} aria-live="polite">
              <Badge tone={live ? 'success' : 'warning'} dot size="sm">{live ? 'Live' : S.status === 'error' ? 'Error' : 'Refreshing'}</Badge>
              {`Updated ${ago(S.updatedAt)} · ${S.snapshots} snapshots`}
            </span>
          ) : null}
          <SegmentedControl label="Time window" value={String(w)} onValueChange={(v) => setW(Number(v) as Win)} options={[{ value: '24', label: '24h' }, { value: '168', label: '7d' }]} />
          <Button variant="secondary" size="sm" loading={busy} onClick={refresh}><RefreshCw size={14} /> Refresh</Button>
          <ThemeSwitch theme={theme} iconOnly onThemeChange={(next) => (document.startViewTransition ? document.startViewTransition(() => setTheme(next)) : setTheme(next))} />
        </header>

        <main className={s.main}>
          {loadError && <Alert tone="danger" title="Cannot reach the server">{loadError}</Alert>}
          {S?.status === 'error' && <Alert tone="danger" title="Data refresh failed">{S.error ?? 'Unknown error'}</Alert>}
          {!S?.narratives ? (
            <div className={s.loading}>
              <TextShimmer as="h2">Fetching market data from CoinGecko</TextShimmer>
              <p className={s.small + ' ' + s.muted}>The first load makes about 80 requests and takes around 30 seconds.</p>
              <Skeleton lines={5} label="Loading dashboard" />
            </div>
          ) : (
            <>
              <TabsContent value="war"><div className={s.main} style={{ padding: 0 }}><WarRoom S={S} w={w} /></div></TabsContent>
              <TabsContent value="radar"><div className={s.main} style={{ padding: 0 }}><Radar S={S} w={w} /></div></TabsContent>
              <TabsContent value="reports"><Reports aiEnabled={S.aiEnabled} onWrite={writeReport} version={reportsVersion} /></TabsContent>
            </>
          )}
        </main>
      </Tabs>

      <Toast open={toast.open} title={toast.title} description={toast.description} onOpenChange={(open) => setToast((t) => ({ ...t, open }))} />

      <Dialog open={askToken} onOpenChange={(open) => { setAskToken(open); if (!open) { pending.current?.(null); pending.current = null; } }}>
        <DialogContent title="Admin token" description="Refreshing and writing reports use API quota, so they need the token set on the server. Data still refreshes on its own every 30 minutes.">
          <form className={s.dialogBody} onSubmit={(e) => {
            e.preventDefault();
            const token = String(new FormData(e.currentTarget).get('token') ?? '').trim();
            if (!token) return;
            localStorage.adminToken = token;
            const resolve = pending.current; pending.current = null;
            setAskToken(false); resolve?.(token);
          }}>
            <PasswordField label="Token" name="token" autoComplete="off" required autoFocus />
            <div className={s.dialogActions}>
              <DialogClose asChild><Button type="button" variant="secondary">Cancel</Button></DialogClose>
              <Button type="submit">Continue</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

import { useEffect, useState } from 'react';
import { Progress } from '@/components/arc/progress/progress';
import { TextShimmer } from '@/components/arc/text-shimmer/text-shimmer';
import type { State } from '@/api';
import s from '@/app.module.css';

const GOAL_HOURS = 24; // verdicts trust observed liquidity from 24h of history (server.js build())

// Shows that liquidity tracking is running: hours collected toward the first full day, and when the next snapshot lands.
export function HistoryLoader({ S }: { S: State }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15e3);
    return () => clearInterval(t);
  }, []);

  const hours = (S.updatedAt - S.trackingSince) / 3600e3;
  if (hours >= GOAL_HOURS) return null;
  const busy = S.status === 'refreshing';
  const mins = Math.max(0, Math.ceil((S.updatedAt + S.refreshMin * 60e3 - now) / 60e3));
  const status = busy ? 'Taking a snapshot now' : mins > 0 ? `Collecting liquidity history, next snapshot in ${mins} min` : 'Collecting liquidity history, next snapshot any moment';

  return (
    <section className={`${s.panel} ${s.loader}`} aria-label="Liquidity history progress">
      <div className={s.loaderText}>
        <TextShimmer as="p" active className={s.loaderTitle}>{status}</TextShimmer>
        <p className={s.small + ' ' + s.muted}>
          {`${S.snapshots} snapshots so far. Until a full day is collected, the money side of each verdict uses the 7 day market cap change. Keep the server running.`}
        </p>
      </div>
      <Progress label={hours < 1 ? `${Math.round(hours * 60)} min of ${GOAL_HOURS} hours collected` : `${Math.floor(hours)} of ${GOAL_HOURS} hours collected`} value={hours} max={GOAL_HOURS} showValue />
    </section>
  );
}

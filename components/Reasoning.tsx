'use client';

// Staged progress for the agent and the Alert run. The steps mirror what the live path actually does.
// Steps advance on a timer; the last one holds until the real (or sample) result arrives.
import { Check, Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { SAMPLE_DELAY_MS } from '@/lib/sample-timing';

export type ReasoningKind = 'ask' | 'alert';

const STEPS: Record<ReasoningKind, string[]> = {
  ask: [
    'Sending the question to the Cortex Agent PAYMENTS_AGENT',
    'Planning with the PAYMENTS_SV semantic view',
    'Generating SQL with Cortex Analyst and running it on RTP_LAKEHOUSE_WH',
    'Writing the answer from the query results',
  ],
  alert: [
    'EXECUTE ALERT PAYMENT_BREACH_ALERT',
    'Checking the condition against BREACH_EPISODES (Dynamic Tables over the Iceberg table)',
    'Calling OPEN_INCIDENTS when a breach is new or has grown',
    'Reading the run from ALERT_HISTORY',
  ],
};

export function Reasoning({ kind }: { kind: ReasoningKind }) {
  const steps = STEPS[kind];
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const t0 = Date.now();
    const id = window.setInterval(() => { setElapsed(Date.now() - t0); }, 120);
    return () => { window.clearInterval(id); };
  }, []);
  const step = Math.min(steps.length - 1, Math.floor(elapsed / (SAMPLE_DELAY_MS[kind] / steps.length)));
  return (
    <div className="reasoning fade-up" role="status" aria-live="polite">
      <div className="flex items-center justify-between gap-3 mb-2">
        <span className="eyebrow" style={{ color: 'var(--signal)' }}>Working</span>
        <span className="text-[11px] muted tabular">{(elapsed / 1000).toFixed(1)} s</span>
      </div>
      <ol className="space-y-1.5">
        {steps.map((s, i) => {
          const st = i < step ? 'done' : i === step ? 'active' : 'todo';
          return (
            <li key={s} className={`flex items-center gap-2 text-xs ${st === 'todo' ? 'muted' : ''}`}>
              {st === 'done' ? <Check className="w-3.5 h-3.5" style={{ color: 'var(--ok)' }} aria-hidden />
                : st === 'active' ? <Loader2 className="w-3.5 h-3.5 animate-spin" style={{ color: 'var(--signal)' }} aria-hidden />
                : <span className="w-3.5 h-3.5 rounded-full border" style={{ borderColor: 'var(--line)' }} aria-hidden />}
              <span className={i === 0 && kind === 'alert' ? 'mono' : ''}>{s}</span>
            </li>
          );
        })}
      </ol>
      <div className="reasoning-bar mt-3" aria-hidden><span style={{ width: `${Math.min(96, (elapsed / SAMPLE_DELAY_MS[kind]) * 100)}%` }} /></div>
    </div>
  );
}

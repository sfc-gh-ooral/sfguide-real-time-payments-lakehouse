'use client';

import { BellRing, GitCommitHorizontal } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { fetchIncident, fetchIncidents, runAlertNow } from '@/lib/client';
import { fmtInt, fmtMs, fmtPct, hhmm, RAIL_LABEL, ymdhm } from '@/lib/metrics';
import type { AlertRun, Incident } from '@/lib/types';
import { Reasoning } from '@/components/Reasoning';
import { ErrorBox, Powered, Section, Skeleton, SourceNote } from '@/components/ui';
import { useAsync } from '@/components/useAsync';

const axis = { stroke: 'var(--ink-2)', fontSize: 11, tickLine: false, axisLine: false } as const;

function metric(i: Pick<Incident, 'RULE_ID'>, v: number | null) {
  if (v === null) return '–';
  if (i.RULE_ID === 'DECLINE_SPIKE') return fmtPct(v);
  if (i.RULE_ID === 'SETTLE_LATENCY') return fmtMs(v);
  return fmtInt(v);
}
function subject(i: Incident) {
  if (i.RULE_ID === 'SMALL_AUTH_BURST') return i.MERCHANTS[0]?.name ?? i.SUBJECT;
  if (i.RULE_ID === 'RETURN_SPIKE') { const [r, c] = i.SUBJECT.split(':'); return `${RAIL_LABEL[r] ?? r} · code ${c}`; }
  return RAIL_LABEL[i.SUBJECT] ?? i.SUBJECT;
}
const READ: Record<string, string> = {
  DECLINE_SPIKE: 'The decline rate on this rail crossed the threshold. When most declines share a processor code (P91, processor unavailable) across many merchants, suspect the processor rather than the merchants.',
  SMALL_AUTH_BURST: 'One merchant received a burst of authorizations under $5. Many tiny authorizations in minutes, with a share declined, is a common card-testing pattern worth a fraud review.',
  SETTLE_LATENCY: 'Average settlement time on this rail rose above the threshold and stayed there. A slow, steady climb points at capacity or a downstream queue, not a single outage.',
  RETURN_SPIKE: 'Returns with one reason code rose above the hourly threshold. Check the change log: a rule or file-format change just before the rise is the first suspect.',
};

function useHash(): [string, (v: string) => void] {
  const [h, setH] = useState('');
  useEffect(() => {
    const read = () => { setH(decodeURIComponent(window.location.hash.slice(1))); };
    read();
    window.addEventListener('hashchange', read);
    return () => { window.removeEventListener('hashchange', read); };
  }, []);
  return [h, (v: string) => { window.location.hash = v; }];
}

export default function IncidentsPage() {
  const [tick, setTick] = useState(0);
  const list = useAsync(fetchIncidents, [tick], 30_000);
  const [sel, setSel] = useHash();
  const [run, setRun] = useState<{ busy: boolean; result?: AlertRun; error?: string }>({ busy: false });
  const rows = list.data?.rows ?? [];
  const selected = sel && rows.some((r) => r.INCIDENT_ID === sel) ? sel : rows[0]?.INCIDENT_ID;

  const runNow = async () => {
    setRun({ busy: true });
    try { const result = await runAlertNow(); setRun({ busy: false, result }); setTick((t) => t + 1); }
    catch (e) { setRun({ busy: false, error: String((e as Error).message ?? e) }); }
  };

  if (list.error && !list.data) return <ErrorBox error={list.error} />;
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Incidents</h1>
          <p className="muted text-sm mt-0.5">Opened by the Alert when a rail, a merchant or a return code breaches its threshold.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Powered>Snowflake Alert PAYMENT_BREACH_ALERT · every 5 min</Powered>
          <button className="btn btn-primary" onClick={runNow} disabled={run.busy}><BellRing className="w-4 h-4" />Run alert now</button>
        </div>
      </div>
      {run.busy && <Reasoning kind="alert" />}
      {run.result && (
        <div className={`panel p-3 text-sm fade-up ${run.result.state === 'TRIGGERED' ? '' : ''}`} role="status">
          <span className={`pill ${run.result.state === 'TRIGGERED' ? 'pill-watch' : run.result.state === 'CONDITION_FALSE' ? 'pill-ok' : 'pill-breach'} mr-2`}>
            {run.result.source === 'sample' ? 'Sample run' : `Live run · ${(run.result.ms / 1000).toFixed(1)} s`}</span>
          {run.result.message}
          {run.result.source === 'sample' && <span className="muted"> This replays the result recorded in the captured live run; nothing ran.</span>}
        </div>
      )}
      {run.error && <ErrorBox error={run.error} />}

      <div className="grid xl:grid-cols-[minmax(0,420px)_minmax(0,1fr)] gap-4 items-start">
        <section className="panel overflow-hidden" aria-label="Incident list">
          {!list.data ? <div className="p-4"><Skeleton h={300} /></div> : rows.length === 0 ? <p className="p-4 muted">No incidents. Stream with <code>--inject outage</code> and run the alert.</p> : (
            <ul>
              {rows.map((i) => {
                const on = i.INCIDENT_ID === selected;
                return (
                  <li key={i.INCIDENT_ID}>
                    <button onClick={() => { setSel(i.INCIDENT_ID); }} aria-current={on ? 'true' : undefined}
                      className="w-full text-left px-4 py-3 border-b flex gap-3" style={{ borderColor: 'var(--line)', background: on ? 'var(--signal-soft)' : undefined }}>
                      <span className="w-1 rounded self-stretch" style={{ background: i.RULE_ID === 'SETTLE_LATENCY' || i.RULE_ID === 'RETURN_SPIKE' ? 'var(--watch)' : 'var(--breach)' }} aria-hidden />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-2">
                          <span className="font-semibold">{i.RULE_NAME}</span>
                          <span className="tabular text-xs muted">{hhmm(i.WINDOW_START)}–{hhmm(i.WINDOW_END)}</span>
                        </span>
                        <span className="block text-sm mt-0.5">{subject(i)}</span>
                        <span className="flex flex-wrap gap-1.5 mt-1.5">
                          <span className="pill tabular">peak {metric(i, i.PEAK_METRIC)} vs {metric(i, i.THRESHOLD)}</span>
                          <span className={`pill ${i.OPENED_BY === 'ALERT' ? 'pill-signal' : ''}`}>{i.OPENED_BY === 'ALERT' ? 'opened by Alert' : 'opened at setup'}</span>
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
        {selected ? <Detail id={selected} key={selected + tick} /> : list.data ? null : <Skeleton h={400} />}
      </div>
      <SourceNote source={list.data?.source} extra="Incidents opened at setup cover the 24-hour history; ones opened by the Alert come from streamed events." />
    </div>
  );
}

function Detail({ id }: { id: string }) {
  const d = useAsync(() => fetchIncident(id), [id]);
  if (d.error) return <ErrorBox error={d.error} />;
  if (!d.data) return <Skeleton h={420} />;
  const { incident: i, series, changes, contributors } = d.data;
  const step = d.data.bucketMin * 60;
  const data = series.map((s) => ({ t: s.t, v: s.value }));
  const ws = Math.floor(i.WINDOW_START / step) * step, we = Math.ceil(i.WINDOW_END / step) * step - step;
  return (
    <Section title={`${i.RULE_NAME}: ${subject(i)}`} right={<span className="mono text-xs muted">{i.INCIDENT_ID}</span>} className="fade-up">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
        <div className="inset p-3"><div className="eyebrow">Window (UTC)</div><div className="tabular mt-1">{hhmm(i.WINDOW_START)}–{hhmm(i.WINDOW_END)}</div><div className="text-xs muted">{i.DURATION_MIN} min</div></div>
        <div className="inset p-3"><div className="eyebrow">Peak</div><div className="tabular mt-1" style={{ color: 'var(--breach)' }}>{metric(i, i.PEAK_METRIC)}</div><div className="text-xs muted">threshold {metric(i, i.THRESHOLD)}</div></div>
        <div className="inset p-3"><div className="eyebrow">Volume</div><div className="tabular mt-1">{fmtInt(i.VOLUME)}</div><div className="text-xs muted">{i.WINDOWS} breached window{i.WINDOWS === 1 ? '' : 's'}</div></div>
        <div className="inset p-3"><div className="eyebrow">Opened</div><div className="tabular mt-1">{ymdhm(i.OPENED_AT).slice(5)}</div><div className="text-xs muted">{i.OPENED_BY === 'ALERT' ? 'by the Alert' : 'by setup'}</div></div>
      </div>
      <h3 className="eyebrow mb-2">{d.data.seriesLabel}</h3>
      <div className="h-60">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ left: -8, right: 8, top: 6 }}>
            <CartesianGrid stroke="var(--line)" vertical={false} />
            <XAxis dataKey="t" tickFormatter={hhmm} {...axis} minTickGap={36} />
            <YAxis {...axis} width={52} tickFormatter={(v) => (i.RULE_ID === 'DECLINE_SPIKE' ? `${Math.round(v * 100)}%` : i.RULE_ID === 'SETTLE_LATENCY' ? `${(v / 1000).toFixed(0)} s` : String(v))} />
            <Tooltip contentStyle={{ background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 8, fontSize: 12 }}
              labelFormatter={(v) => `${hhmm(Number(v))} UTC`} formatter={(v) => metric(i, Number(v))} cursor={{ fill: 'var(--signal-soft)' }} />
            <ReferenceArea x1={ws} x2={we} fill="var(--breach)" fillOpacity={0.1} />
            <ReferenceLine y={i.THRESHOLD} stroke="var(--watch)" strokeDasharray="4 4" />
            <Bar dataKey="v" name="value" fill="var(--signal)" isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <p className="text-xs muted mt-1">Dashed line: threshold. Shaded: incident window. {i.RULE_DESCRIPTION}.</p>

      <div className="grid md:grid-cols-2 gap-4 mt-5">
        <div>
          <h3 className="eyebrow mb-2">{d.data.contributorLabel}</h3>
          <ul className="space-y-1.5">
            {contributors.map((c) => (
              <li key={c.MERCHANT_ID} className="flex justify-between gap-3 text-sm"><span className="min-w-0 truncate">{c.MERCHANT_NAME} <span className="mono text-xs muted">{c.MERCHANT_ID}</span></span><span className="tabular">{fmtInt(c.N)}</span></li>
            ))}
          </ul>
        </div>
        <div>
          <h3 className="eyebrow mb-2">Changes in the 12 hours before</h3>
          {changes.length === 0 ? <p className="text-sm muted">No changes logged on this rail.</p> : (
            <ul className="space-y-2">{changes.map((c) => (
              <li key={c.CHANGED_AT} className="flex gap-2 text-sm"><GitCommitHorizontal className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--watch)' }} aria-hidden />
                <span><span className="tabular muted">{hhmm(c.CHANGED_AT)} UTC</span> {c.CHANGE_NOTE}</span></li>))}</ul>
          )}
          <h3 className="eyebrow mt-4 mb-1.5">How to read it</h3>
          <p className="text-sm muted">{READ[i.RULE_ID]}</p>
        </div>
      </div>
    </Section>
  );
}

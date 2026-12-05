'use client';

import { Pause, Play, RotateCcw } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Area, AreaChart, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { fetchMonitor } from '@/lib/client';
import { ago, fmtInt, fmtMs, fmtPct, hhmm, RAIL_COLOR, RAIL_LABEL, rate, series, totals } from '@/lib/metrics';
import { RAILS, type Monitor } from '@/lib/types';
import { ErrorBox, Kpi, Powered, Section, Skeleton, SourceNote } from '@/components/ui';
import { useAsync } from '@/components/useAsync';

const REFRESH_MS = 15_000;
const DECLINE_LIMIT = 0.15;
const SETTLE_LIMIT = 8000;

const axis = { stroke: 'var(--ink-2)', fontSize: 11, tickLine: false, axisLine: false } as const;
const tip = { contentStyle: { background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 8, fontSize: 12 }, labelStyle: { color: 'var(--ink-2)' } };

/** Sample mode replays the last 45 recorded minutes, one minute every 2 seconds. */
function useReplay(data?: Monitor) {
  const sample = !!data && data.source !== 'live';
  const [offset, setOffset] = useState(45);
  const [playing, setPlaying] = useState(true);
  useEffect(() => {
    if (!sample || !playing) return;
    const id = window.setInterval(() => { setOffset((o) => Math.max(0, o - 1)); }, 2000);
    return () => { window.clearInterval(id); };
  }, [sample, playing]);
  const cursor = data ? data.now - (sample ? offset * 60 : 0) : 0;
  return { sample, cursor, offset, playing, setPlaying, restart: () => { setOffset(45); setPlaying(true); } };
}

export default function MonitorPage() {
  const m = useAsync(fetchMonitor, [], REFRESH_MS);
  const data = m.data;
  const live = data?.source === 'live';
  const rp = useReplay(data);
  const end = rp.cursor; // the cursor minute is still filling, so windows end before it

  const view = useMemo(() => {
    if (!data) return null;
    const rows = data.rows;
    const last5 = totals(rows, end - 300, end), last60 = totals(rows, end - 3600, end), last15 = totals(rows, end - 900, end);
    const rails = RAILS.map((r, i) => {
      const t = totals(rows, end - 900, end, i);
      const spark = series(rows.filter((x) => x[1] === i), end, 1, 1, (b) => b.events);
      return { rail: r, events: t.events / 900, approval: rate(t.approved, t.auths), decline: rate(t.declined, t.auths), lat: rate(t.authLat, t.auths), spark };
    });
    return {
      eps: last5.events / 300, approval: rate(last60.approved, last60.auths), decline: rate(last60.declined, last60.auths),
      failure: rate(last60.failed, last60.auths), lat: rate(last15.authLat, last15.auths), returns: last60.returns, rails,
      tape: series(rows, end, 1, 1, (b) => b.events),
      declines: series(rows, end, 24, 15, (b) => rate(b.declined, b.auths)),
      settle: series(rows, end, 24, 30, (b) => rate(b.settleLat, b.settlements)),
    };
  }, [data, end]);

  if (m.error && !data) return <ErrorBox error={m.error} />;
  if (!data || !view) return <div className="grid gap-4"><Skeleton h={90} /><Skeleton h={260} /><Skeleton h={260} /></div>;

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Live monitor</h1>
          <p className="muted text-sm mt-0.5">Every payment event on five rails, a minute after it lands. Times are UTC.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {live ? (
            <span className="pill pill-ok"><span className="live-dot" aria-hidden />Auto-refresh every 15 s · updated {m.at ? new Date(m.at).toISOString().slice(11, 19) : ''} UTC</span>
          ) : (
            <span className="pill pill-watch tabular">{rp.offset === 0 ? 'Replay finished' : 'Replaying recorded minutes'} · {hhmm(rp.cursor)}</span>
          )}
          {rp.sample && (
            <>
              <button className="btn !py-1" onClick={() => rp.setPlaying(!rp.playing)} aria-label={rp.playing ? 'Pause replay' : 'Play replay'}>
                {rp.playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}{rp.playing ? 'Pause' : 'Play'}</button>
              <button className="btn !py-1" onClick={rp.restart}><RotateCcw className="w-3.5 h-3.5" />Restart</button>
            </>
          )}
          <Powered>Dynamic Table RAIL_MINUTE · 1-minute target lag</Powered>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <Kpi label="Events per second" value={view.eps.toFixed(1)} sub="last 5 minutes, all rails" />
        <Kpi label="Approval rate" value={fmtPct(view.approval)} sub="authorizations, last 60 min" tone={view.approval !== null && view.approval < 0.9 ? 'watch' : 'ok'} />
        <Kpi label="Decline rate" value={fmtPct(view.decline)} sub={`failures ${fmtPct(view.failure)} · last 60 min`} tone={view.decline !== null && view.decline >= 0.08 ? 'breach' : undefined} />
        <Kpi label="Auth latency" value={fmtMs(view.lat)} sub="average, last 15 min" />
        <Kpi label="Streamed rows" value={fmtInt(data.streamed.rows)}
          sub={data.streamed.rows ? <>newest event {ago(data.streamed.freshnessSec)}{live ? '' : ' (at capture)'}</> : 'run scripts/stream_events.py'} />
      </div>

      <div className="grid sm:grid-cols-2 xl:grid-cols-5 gap-3" aria-label="Rails, last 15 minutes">
        {view.rails.map((r) => {
          const tone = r.decline !== null && r.decline >= DECLINE_LIMIT ? 'breach' : r.decline !== null && r.decline >= 0.08 ? 'watch' : null;
          return (
            <div key={r.rail} className="panel p-3" style={tone ? { borderColor: `var(--${tone})` } : undefined}>
              <div className="lane mb-2.5" style={{ background: RAIL_COLOR[r.rail] }} aria-hidden />
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold">{RAIL_LABEL[r.rail]}</span>
                {tone && <span className={`pill pill-${tone}`}>{tone === 'breach' ? 'Breach' : 'Watch'}</span>}
              </div>
              <div className="h-10 mt-1" aria-hidden>
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={r.spark}><Line dataKey={r.rail} stroke={RAIL_COLOR[r.rail]} dot={false} strokeWidth={1.5} isAnimationActive={false} /></LineChart>
                </ResponsiveContainer>
              </div>
              <dl className="grid grid-cols-3 gap-1 text-xs mt-1">
                <div><dt className="muted">ev/s</dt><dd className="tabular">{r.events.toFixed(1)}</dd></div>
                <div><dt className="muted">declines</dt><dd className="tabular" style={tone ? { color: `var(--${tone})` } : undefined}>{fmtPct(r.decline)}</dd></div>
                <div><dt className="muted">latency</dt><dd className="tabular">{fmtMs(r.lat)}</dd></div>
              </dl>
            </div>
          );
        })}
      </div>

      <Section title="Events per minute, last 60 minutes" right={<Powered>Snowpipe Streaming → Apache Iceberg table</Powered>}>
        <div className="h-56">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={view.tape} margin={{ left: -12, right: 8, top: 4 }}>
              <CartesianGrid stroke="var(--line)" vertical={false} />
              <XAxis dataKey="t" tickFormatter={hhmm} {...axis} minTickGap={40} />
              <YAxis {...axis} width={48} />
              <Tooltip {...tip} labelFormatter={(v) => `${hhmm(Number(v))} UTC`} />
              {RAILS.map((r) => <Area key={r} dataKey={r} name={RAIL_LABEL[r]} stackId="1" stroke={RAIL_COLOR[r]} fill={RAIL_COLOR[r]} fillOpacity={0.25} isAnimationActive={false} />)}
            </AreaChart>
          </ResponsiveContainer>
        </div>
        <Legend />
      </Section>

      <div className="grid lg:grid-cols-2 gap-4">
        <Section title="Decline rate by rail, last 24 hours" right={<span className="pill pill-watch">Alert threshold 15%</span>}>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={view.declines} margin={{ left: -12, right: 8, top: 4 }}>
                <CartesianGrid stroke="var(--line)" vertical={false} />
                <XAxis dataKey="t" tickFormatter={hhmm} {...axis} minTickGap={40} />
                <YAxis {...axis} width={48} tickFormatter={(v) => `${Math.round(v * 100)}%`} />
                <Tooltip {...tip} labelFormatter={(v) => `${hhmm(Number(v))} UTC, 15 min`} formatter={(v) => fmtPct(Number(v))} />
                <ReferenceLine y={DECLINE_LIMIT} stroke="var(--watch)" strokeDasharray="4 4" />
                {RAILS.map((r) => <Line key={r} dataKey={r} name={RAIL_LABEL[r]} stroke={RAIL_COLOR[r]} dot={false} strokeWidth={1.6} isAnimationActive={false} />)}
              </LineChart>
            </ResponsiveContainer>
          </div>
          <Legend />
        </Section>
        <Section title="Settlement latency by rail, last 24 hours" right={<span className="pill pill-watch">Alert threshold 8 s</span>}>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={view.settle} margin={{ left: -12, right: 8, top: 4 }}>
                <CartesianGrid stroke="var(--line)" vertical={false} />
                <XAxis dataKey="t" tickFormatter={hhmm} {...axis} minTickGap={40} />
                <YAxis {...axis} width={48} tickFormatter={(v) => `${(v / 1000).toFixed(0)} s`} />
                <Tooltip {...tip} labelFormatter={(v) => `${hhmm(Number(v))} UTC, 30 min`} formatter={(v) => fmtMs(Number(v))} />
                <ReferenceLine y={SETTLE_LIMIT} stroke="var(--watch)" strokeDasharray="4 4" />
                {RAILS.filter((r) => r !== 'WIRE').map((r) => <Line key={r} dataKey={r} name={RAIL_LABEL[r]} stroke={RAIL_COLOR[r]} dot={false} strokeWidth={1.6} isAnimationActive={false} connectNulls />)}
              </LineChart>
            </ResponsiveContainer>
          </div>
          <Legend omit={['WIRE']} />
        </Section>
      </div>

      <Section title="Merchants with the most declines, last hour" right={<Powered>Dynamic Table MERCHANT_MINUTE</Powered>}>
        {/* Phones: one row per merchant so every number is visible; the table from md. */}
        <ul className="md:hidden divide-y" style={{ borderColor: 'var(--line)' }}>
          {data.topMerchants.map((t) => (
            <li key={t.MERCHANT_ID} className="py-2.5" style={{ borderColor: 'var(--line)' }}>
              <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                <span><span className="font-medium">{t.MERCHANT_NAME}</span> <span className="muted mono text-xs">{t.MERCHANT_ID}</span></span>
                <span className="muted text-xs">{t.CATEGORY}</span>
              </div>
              <dl className="grid grid-cols-4 gap-1 text-xs mt-1">
                <div><dt className="muted">auths</dt><dd className="tabular">{fmtInt(t.AUTHS)}</dd></div>
                <div><dt className="muted">declines</dt><dd className="tabular">{fmtInt(t.DECLINED)}</dd></div>
                <div><dt className="muted">rate</dt><dd className="tabular" style={t.DECLINE_RATE >= DECLINE_LIMIT ? { color: 'var(--breach)' } : undefined}>{fmtPct(t.DECLINE_RATE)}</dd></div>
                <div><dt className="muted">under $5</dt><dd className="tabular">{fmtInt(t.SMALL_AUTHS)}</dd></div>
              </dl>
            </li>
          ))}
        </ul>
        <div className="hidden md:block overflow-x-auto relative">
          <table className="tbl min-w-[560px]">
            <thead><tr><th>Merchant</th><th>Category</th><th className="text-right">Authorizations</th><th className="text-right">Declines</th><th className="text-right">Decline rate</th><th className="text-right">Under $5</th></tr></thead>
            <tbody>
              {data.topMerchants.map((t) => (
                <tr key={t.MERCHANT_ID}>
                  <td><span className="font-medium">{t.MERCHANT_NAME}</span> <span className="muted mono text-xs">{t.MERCHANT_ID}</span></td>
                  <td className="muted">{t.CATEGORY}</td>
                  <td className="text-right tabular">{fmtInt(t.AUTHS)}</td>
                  <td className="text-right tabular">{fmtInt(t.DECLINED)}</td>
                  <td className="text-right tabular" style={t.DECLINE_RATE >= DECLINE_LIMIT ? { color: 'var(--breach)' } : undefined}>{fmtPct(t.DECLINE_RATE)}</td>
                  <td className="text-right tabular">{fmtInt(t.SMALL_AUTHS)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-2"><SourceNote source={data.source} extra={live ? `Read in ${fmtInt(data.queryMs)} ms.` : 'The merchant table shows the recorded last hour; it does not replay.'} /></div>
      </Section>
    </div>
  );
}

function Legend({ omit = [] }: { omit?: string[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-xs muted">
      {RAILS.filter((r) => !omit.includes(r)).map((r) => (
        <li key={r} className="flex items-center gap-1.5"><span className="inline-block w-3 h-[3px] rounded" style={{ background: RAIL_COLOR[r] }} />{RAIL_LABEL[r]}</li>
      ))}
    </ul>
  );
}

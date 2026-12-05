'use client';

import { ArrowRight, Bell, Database, Layers, Radio, Snowflake, TableProperties } from 'lucide-react';
import type { ReactNode } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { fetchPipeline } from '@/lib/client';
import { ago, fmtInt, hhmm, ymdhm } from '@/lib/metrics';
import { ErrorBox, Kpi, Powered, Section, Skeleton, SourceNote } from '@/components/ui';
import { useAsync } from '@/components/useAsync';

const axis = { stroke: 'var(--ink-2)', fontSize: 11, tickLine: false, axisLine: false } as const;
const lag = (s: number | null) => (s === null ? '–' : `${fmtInt(s)} s`);

function Node({ icon, title, name, children }: { icon: ReactNode; title: string; name: string; children: ReactNode }) {
  return (
    <div className="panel p-3 flex-1 min-w-[170px]">
      <div className="flex items-center gap-2 text-xs eyebrow">{icon}{title}</div>
      <div className="mono text-[12px] mt-1 break-all">{name}</div>
      <div className="text-xs muted mt-2 space-y-0.5">{children}</div>
    </div>
  );
}
const Arrow = () => <ArrowRight className="w-4 h-4 shrink-0 self-center hidden xl:block" style={{ color: 'var(--signal)' }} aria-hidden />;

export default function PipelinePage() {
  const p = useAsync(fetchPipeline, [], 20_000);
  const d = p.data;
  if (p.error && !d) return <ErrorBox error={p.error} />;
  if (!d) return <div className="grid gap-4"><Skeleton h={140} /><Skeleton h={260} /></div>;
  const live = d.source === 'live';
  const t = d.table;
  const worst = Math.max(0, ...d.dts.map((x) => x.MAXIMUM_LAG_SEC ?? 0));
  const refreshChart = [...d.refreshes].reverse().map((r) => ({ t: r.END_TS, [r.NAME]: r.DURATION_MS / 1000 }));

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Pipeline</h1>
          <p className="muted text-sm mt-0.5">From producer to incident: what landed, how fresh it is, and where the open table lives.</p>
        </div>
        {live && <span className="pill pill-ok"><span className="live-dot" aria-hidden />Refreshes every 20 s</span>}
      </div>

      <div className="flex flex-col xl:flex-row gap-2" aria-label="Data flow">
        <Node icon={<Radio className="w-3.5 h-3.5" />} title="Producer" name="scripts/stream_events.py">
          <div>Snowpipe Streaming Python SDK</div><div>{fmtInt(t.STREAMED_10M)} events in the last 10 min</div>
        </Node><Arrow />
        <Node icon={<Layers className="w-3.5 h-3.5" />} title="Pipe" name="RAW.PAYMENT_EVENTS_PIPE">
          <div>{d.channels.length} channel{d.channels.length === 1 ? '' : 's'}</div><div>newest event {ago(t.FRESHNESS_SEC)}</div>
        </Node><Arrow />
        <Node icon={<Database className="w-3.5 h-3.5" />} title="Apache Iceberg table" name="RAW.PAYMENT_EVENTS">
          <div>{fmtInt(t.ROWS)} rows · Iceberg v{d.iceberg.FORMAT_VERSION}</div><div>metadata version {d.iceberg.METADATA_VERSION}</div>
        </Node><Arrow />
        <Node icon={<TableProperties className="w-3.5 h-3.5" />} title="Dynamic Tables" name="APP.RAIL_MINUTE + 2">
          <div>target lag 1 minute</div><div>worst lag {lag(worst)}</div>
        </Node><Arrow />
        <Node icon={<Bell className="w-3.5 h-3.5" />} title="Alert" name="APP.PAYMENT_BREACH_ALERT">
          <div>{d.alert.STATE || '–'} · every 5 min</div><div>last run {d.alert.RUNS[0] ? `${hhmm(d.alert.RUNS[0].SCHEDULED_TS)} UTC` : '–'}</div>
        </Node>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi label="Ingest freshness" value={t.FRESHNESS_SEC === null ? 'no stream yet' : ago(t.FRESHNESS_SEC)}
          sub={live ? 'now minus the newest streamed event time' : 'at capture time'} tone={t.FRESHNESS_SEC !== null && t.FRESHNESS_SEC < 30 ? 'ok' : undefined} />
        <Kpi label="Streamed rows" value={fmtInt(t.STREAMED)} sub={`plus ${fmtInt(t.BACKFILL)} backfilled by setup`} />
        <Kpi label="Dynamic Table mean lag" value={lag(Math.max(0, ...d.dts.map((x) => x.MEAN_LAG_SEC ?? 0)))} sub="against a 60 s target" />
        <Kpi label="Within target lag" value={d.dts.length ? `${Math.round(100 * Math.min(...d.dts.map((x) => x.WITHIN_RATIO ?? 1)))}%` : '–'} sub="lowest of the three tables" />
      </div>

      <div className="grid lg:grid-cols-2 gap-4">
        <Section title="Iceberg table" right={<Powered>Snowflake-managed Apache Iceberg</Powered>}>
          <dl className="grid grid-cols-[minmax(0,140px)_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
            <dt className="muted">Table</dt><dd className="mono break-all">{d.iceberg.NAME}</dd>
            <dt className="muted">Catalog</dt><dd className="mono">{d.iceberg.CATALOG}</dd>
            <dt className="muted">Storage</dt><dd className="mono">{d.iceberg.EXTERNAL_VOLUME} <span className="muted font-sans">(Snowflake storage, no external volume to set up)</span></dd>
            <dt className="muted">Table type</dt><dd className="mono">{d.iceberg.TABLE_TYPE} · format v{d.iceberg.FORMAT_VERSION}</dd>
            <dt className="muted">Base location</dt><dd className="mono break-all">{d.iceberg.BASE_LOCATION}</dd>
            <dt className="muted">Current metadata</dt><dd className="mono break-all">metadata/{d.iceberg.METADATA_FILE}</dd>
          </dl>
          <p className="text-xs muted mt-3">Each commit writes Parquet data files and a new Iceberg metadata file; the version number above counts them.
            Engines that speak Iceberg can read this table through Snowflake as the catalog
            (<a className="underline" href="https://docs.snowflake.com/en/user-guide/tables-iceberg" target="_blank" rel="noreferrer">Iceberg tables in Snowflake</a>). The storage bucket name is hidden.</p>
        </Section>

        <Section title="Snowpipe Streaming channels" right={<Powered>Snowpipe Streaming</Powered>}>
          {d.channels.length === 0 ? <p className="muted text-sm">No channel yet. Run <code>scripts/stream_events.py</code> to open one.</p> : (
            <>
            <ul className="md:hidden divide-y text-sm">
              {d.channels.map((c) => (
                <li key={c.NAME} className="py-2" style={{ borderColor: 'var(--line)' }}>
                  <div className="mono">{c.NAME}</div>
                  <dl className="grid grid-cols-2 gap-1 text-xs mt-1">
                    <div><dt className="muted">opened (UTC)</dt><dd className="tabular">{ymdhm(c.CREATED_TS)}</dd></div>
                    <div><dt className="muted">committed offset</dt><dd className="tabular break-all">{c.OFFSET_TOKEN}</dd></div>
                  </dl>
                </li>
              ))}
            </ul>
            <div className="hidden md:block overflow-x-auto relative"><table className="tbl min-w-[420px]">
              <thead><tr><th>Channel</th><th>Opened (UTC)</th><th className="text-right">Committed offset</th></tr></thead>
              <tbody>{d.channels.map((c) => <tr key={c.NAME}><td className="mono">{c.NAME}</td><td className="tabular">{ymdhm(c.CREATED_TS)}</td><td className="text-right tabular">{c.OFFSET_TOKEN}</td></tr>)}</tbody>
            </table></div>
            </>
          )}
          <details className="mt-3 text-xs"><summary className="muted cursor-pointer">Pipe definition</summary>
            <pre className="inset p-3 mt-2 overflow-x-auto whitespace-pre-wrap break-all mono text-[11px]">{d.pipe.DEFINITION}</pre></details>
        </Section>
      </div>

      <Section title="Dynamic Tables" right={<Powered>Dynamic Tables · incremental refresh</Powered>}>
        {/* Phones: one row per table so lags and state stay visible; the table from md. */}
        <ul className="md:hidden divide-y text-sm">
          {d.dts.map((x) => (
            <li key={x.NAME} className="py-2.5" style={{ borderColor: 'var(--line)' }}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="mono">APP.{x.NAME}</span>
                <span className={`pill ${x.LAST_STATE === 'SUCCEEDED' ? 'pill-ok' : 'pill-breach'}`}>{x.LAST_STATE || '–'}</span>
              </div>
              <dl className="grid grid-cols-4 gap-1 text-xs mt-1">
                <div><dt className="muted">rows</dt><dd className="tabular">{fmtInt(x.ROWS)}</dd></div>
                <div><dt className="muted">target</dt><dd className="tabular">{lag(x.TARGET_LAG_SEC)}</dd></div>
                <div><dt className="muted">mean lag</dt><dd className="tabular">{lag(x.MEAN_LAG_SEC)}</dd></div>
                <div><dt className="muted">max lag</dt><dd className="tabular" style={(x.MAXIMUM_LAG_SEC ?? 0) > x.TARGET_LAG_SEC ? { color: 'var(--watch)' } : undefined}>{lag(x.MAXIMUM_LAG_SEC)}</dd></div>
              </dl>
              <div className="text-xs muted mt-1">{x.REFRESH_MODE.toLowerCase()} refresh</div>
            </li>
          ))}
        </ul>
        <div className="hidden md:block overflow-x-auto relative"><table className="tbl min-w-[720px]">
          <thead><tr><th>Table</th><th>Refresh mode</th><th className="text-right">Rows</th><th className="text-right">Target lag</th><th className="text-right">Mean lag</th><th className="text-right">Max lag</th><th>Last refresh</th></tr></thead>
          <tbody>{d.dts.map((x) => (
            <tr key={x.NAME}>
              <td className="mono">APP.{x.NAME}</td><td>{x.REFRESH_MODE}</td><td className="text-right tabular">{fmtInt(x.ROWS)}</td>
              <td className="text-right tabular">{lag(x.TARGET_LAG_SEC)}</td><td className="text-right tabular">{lag(x.MEAN_LAG_SEC)}</td>
              <td className="text-right tabular" style={(x.MAXIMUM_LAG_SEC ?? 0) > x.TARGET_LAG_SEC ? { color: 'var(--watch)' } : undefined}>{lag(x.MAXIMUM_LAG_SEC)}</td>
              <td><span className={`pill ${x.LAST_STATE === 'SUCCEEDED' ? 'pill-ok' : 'pill-breach'}`}>{x.LAST_STATE || '–'}</span></td>
            </tr>))}</tbody>
        </table></div>
        <h3 className="eyebrow mt-5 mb-2">Recent refreshes: duration (s)</h3>
        <div className="h-44">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={refreshChart} margin={{ left: -12, right: 8 }}>
              <CartesianGrid stroke="var(--line)" vertical={false} />
              <XAxis dataKey="t" tickFormatter={hhmm} {...axis} minTickGap={40} />
              <YAxis {...axis} width={40} />
              <Tooltip contentStyle={{ background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 8, fontSize: 12 }}
                labelFormatter={(v) => `${hhmm(Number(v))} UTC`} formatter={(v) => `${Number(v).toFixed(1)} s`} cursor={{ fill: 'var(--signal-soft)' }} />
              <Bar dataKey="RAIL_MINUTE" stackId="a" fill="#7AA7FF" isAnimationActive={false} />
              <Bar dataKey="MERCHANT_MINUTE" stackId="a" fill="#36D3C5" isAnimationActive={false} />
              <Bar dataKey="RETURN_CODE_HOUR" stackId="a" fill="#C792EA" isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
        <p className="text-xs muted mt-1">{d.refreshes.length} recent refreshes. A refresh with no new rows in the Iceberg table is skipped and uses no warehouse time.</p>
      </Section>

      <Section title="Alert runs" right={<Powered>Snowflake Alert (serverless)</Powered>}>
        <div className="flex flex-wrap gap-2">
          {d.alert.RUNS.length === 0 && <span className="muted text-sm">No runs yet.</span>}
          {d.alert.RUNS.map((r) => (
            <span key={r.SCHEDULED_TS + r.STATE} className={`pill tabular ${r.STATE === 'TRIGGERED' ? 'pill-watch' : r.STATE === 'CONDITION_FALSE' ? 'pill-ok' : r.STATE === 'FAILED' ? 'pill-breach' : ''}`}>
              {hhmm(r.SCHEDULED_TS)} {r.STATE.replace('_', ' ').toLowerCase()}
            </span>))}
        </div>
        <p className="text-xs muted mt-3">Triggered means the condition found a new or growing breach and the Alert called <code>OPEN_INCIDENTS</code>. Schedule: {d.alert.SCHEDULE || '–'}.</p>
      </Section>
      <SourceNote source={d.source} extra={live ? `Read in ${fmtInt(d.queryMs)} ms from SHOW commands and INFORMATION_SCHEMA.` : <><Snowflake className="w-3 h-3 inline" aria-hidden /> Times and lags are from the captured run.</>} />
    </div>
  );
}

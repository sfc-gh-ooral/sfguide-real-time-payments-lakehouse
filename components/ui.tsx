'use client';

import { AlertTriangle, Zap } from 'lucide-react';
import type { ReactNode } from "react";
import type { Source } from '@/lib/types';

export function Powered({ children }: { children: ReactNode }) {
  return <span className="pill pill-signal"><Zap className="w-3 h-3 shrink-0" aria-hidden />{children}</span>;
}

export function Kpi({ label, value, sub, tone }: { label: string; value: string; sub?: ReactNode; tone?: 'breach' | 'watch' | 'ok' }) {
  const color = tone ? `var(--${tone})` : 'var(--ink)';
  return (
    <div className="panel p-4">
      <div className="eyebrow">{label}</div>
      <div className="tabular text-2xl font-semibold mt-1.5 fade-up" key={value} style={{ color }}>{value}</div>
      {sub && <div className="text-xs muted mt-1">{sub}</div>}
    </div>
  );
}

export function Section({ title, right, children, className = '' }: { title: string; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`panel p-4 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <h2 className="font-semibold text-[15px]">{title}</h2>
        {right && <div className="flex flex-wrap items-center gap-2">{right}</div>}
      </div>
      {children}
    </section>
  );
}

export function ErrorBox({ error }: { error: string }) {
  return (
    <div className="panel p-4 flex gap-3" role="alert" style={{ borderColor: 'var(--breach)' }}>
      <AlertTriangle className="w-5 h-5 shrink-0" style={{ color: 'var(--breach)' }} aria-hidden />
      <div><div className="font-semibold">Live query failed</div><div className="text-sm muted mt-1 break-words">{error}</div>
        <div className="text-xs muted mt-2">The app doesn’t fall back to sample data in Live mode. Check that <code>sql/setup.sql</code> ran, or switch to Sample.</div></div>
    </div>
  );
}

export function Skeleton({ h = 120 }: { h?: number }) { return <div className="skeleton" style={{ height: h }} aria-hidden />; }

export function SourceNote({ source, extra }: { source?: Source; extra?: ReactNode }) {
  if (!source) return null;
  return (
    <p className="text-xs muted">
      {source === 'live' ? 'Live from RTP_LAKEHOUSE in your Snowflake account.' : 'Sample mode: rows captured from a live run of this pack (synthetic data).'}
      {extra && <> {extra}</>}
    </p>
  );
}
function inline(s: string, key: number): ReactNode {
  const parts = s.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g).filter(Boolean);
  return <span key={key}>{parts.map((p, i) =>
    p.startsWith('**') ? <strong key={i}>{p.slice(2, -2)}</strong>
      : (p.startsWith('*') && p.endsWith('*')) ? <em key={i}>{p.slice(1, -1)}</em>
        : p)}</span>;
}
export function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r/g, '').split('\n');
  const out: ReactNode[] = [];
  let i = 0, k = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (l.trim().startsWith('|')) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) { rows.push(lines[i].split('|').slice(1, -1).map((c) => c.trim())); i++; }
      const body = rows.filter((r) => !r.every((c) => /^:?-{2,}:?$/.test(c)));
      // Phones: each row as label/value pairs so no column hides behind horizontal scroll; the table from md.
      out.push(<ul key={k++} className="md:hidden my-2 space-y-2 list-none pl-0">{body.slice(1).map((r, ri) => (
        <li key={ri} className="inset p-2.5"><dl className="grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-xs">
          {r.map((c, j) => <div key={j} className="contents"><dt className="muted">{inline(body[0][j] ?? '', j)}</dt><dd className="tabular text-right break-words">{inline(c, j)}</dd></div>)}
        </dl></li>))}</ul>);
      out.push(<table key={k++} className="hidden md:table"><thead><tr>{body[0].map((c, j) => <th key={j}>{inline(c, j)}</th>)}</tr></thead>
        <tbody>{body.slice(1).map((r, ri) => <tr key={ri}>{r.map((c, j) => <td key={j}>{inline(c, j)}</td>)}</tr>)}</tbody></table>);
      continue;
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(l)) {
      const ordered = /^\s*\d+\./.test(l);
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) { items.push(lines[i].replace(/^\s*([-*]|\d+\.)\s+/, '')); i++; }
      const li = items.map((t, j) => <li key={j}>{inline(t, j)}</li>);
      out.push(ordered ? <ol key={k++}>{li}</ol> : <ul key={k++}>{li}</ul>);
      continue;
    }
    if (/^\s*([-*_])\1{2,}\s*$/.test(l)) { i++; continue; } // horizontal rule
    if (/^#{1,4}\s/.test(l)) { out.push(<p key={k++}><strong>{l.replace(/^#+\s/, '')}</strong></p>); i++; continue; }
    if (l.trim()) out.push(<p key={k++}>{inline(l, 0)}</p>);
    i++;
  }
  return <div className="md text-sm leading-relaxed overflow-x-auto">{out}</div>;
}

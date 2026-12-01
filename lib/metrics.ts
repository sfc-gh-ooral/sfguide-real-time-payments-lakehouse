// Monitor math shared by every screen. Works on RAIL_MINUTE rows, so Sample (captured rows) and
// Live (rows read from the Dynamic Table) give the same numbers for the same data.
import { RAILS, type RailMinuteRow } from '@/lib/types';

export const RAIL_LABEL: Record<string, string> = { CARD: 'Card', INSTANT: 'Instant credit', ACH: 'ACH batch', WALLET: 'Digital wallet', WIRE: 'Wire' };
export const RAIL_COLOR: Record<string, string> = { CARD: '#7AA7FF', INSTANT: '#36D3C5', ACH: '#C792EA', WALLET: '#F3B33D', WIRE: '#8FA3B8' };

export interface Totals { events: number; auths: number; approved: number; declined: number; failed: number; settlements: number; returns: number; authLat: number; settleLat: number; streamed: number }
const zero = (): Totals => ({ events: 0, auths: 0, approved: 0, declined: 0, failed: 0, settlements: 0, returns: 0, authLat: 0, settleLat: 0, streamed: 0 });
function add(t: Totals, r: RailMinuteRow) {
  t.events += r[2]; t.auths += r[3]; t.approved += r[4]; t.declined += r[5]; t.failed += r[6];
  t.settlements += r[7]; t.returns += r[8]; t.authLat += r[9]; t.settleLat += r[10]; t.streamed += r[11];
}

/** Totals over minutes in [from, to), optionally for one rail index. */
export function totals(rows: RailMinuteRow[], from: number, to: number, rail?: number): Totals {
  const t = zero();
  for (const r of rows) if (r[0] >= from && r[0] < to && (rail === undefined || r[1] === rail)) add(t, r);
  return t;
}
export const rate = (n: number, d: number) => (d > 0 ? n / d : null);

/** Per-bucket series over the last `hours` before `now` (exclusive), one value per rail, for charts.
 * Only complete buckets are returned, so a minute or window still filling never shows as a dip. */
export function series(rows: RailMinuteRow[], now: number, hours: number, bucketMin: number, pick: (t: Totals) => number | null) {
  const start = now - hours * 3600, step = bucketMin * 60;
  const buckets = new Map<number, Totals[]>();
  for (const r of rows) {
    if (r[0] < start || r[0] >= now) continue;
    const b = start + Math.floor((r[0] - start) / step) * step;
    if (!buckets.has(b)) buckets.set(b, RAILS.map(zero));
    add(buckets.get(b)![r[1]], r);
  }
  return [...buckets.keys()].filter((b) => b + step <= now).sort((a, b) => a - b).map((b) => {
    const row: Record<string, number | null> = { t: b };
    RAILS.forEach((rail, i) => { row[rail] = pick(buckets.get(b)![i]); });
    return row;
  });
}

export const fmtInt = (n: number) => Math.round(n).toLocaleString('en-US');
export const fmtPct = (n: number | null, d = 1) => (n === null ? '–' : `${(n * 100).toFixed(d)}%`);
export const fmtMs = (n: number | null) => (n === null ? '–' : n >= 10000 ? `${(n / 1000).toFixed(1)} s` : `${fmtInt(n)} ms`);
export const hhmm = (s: number) => new Date(s * 1000).toISOString().slice(11, 16);
export const ymdhm = (s: number) => new Date(s * 1000).toISOString().slice(0, 16).replace('T', ' ');
export function ago(seconds: number | null) {
  if (seconds === null) return 'never';
  if (seconds < 90) return `${Math.max(0, Math.round(seconds))} s ago`;
  if (seconds < 5400) return `${Math.round(seconds / 60)} min ago`;
  return `${(seconds / 3600).toFixed(1)} h ago`;
}

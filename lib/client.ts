'use client';

// Browser-side data access. Sample mode reads the bundled capture (lib/mock/sample.json: rows captured
// from a live run of this pack). Live mode calls the API routes, and a failed live call surfaces as an
// error: it never falls back to sample data.
import sample from '@/lib/mock/sample.json';
import { HOSTED_EXAMPLE } from '@/lib/hosted';
import { preferSample } from '@/lib/mode';
import { SAMPLE_DELAY_MS } from '@/lib/sample-timing';
import type { AiText, AlertRun, IncidentDetail, IncidentList, Monitor, Pipeline } from '@/lib/types';

interface SampleBundle {
  capturedAt: string; monitor: Monitor; pipeline: Pipeline; incidents: IncidentList;
  details: Record<string, IncidentDetail>; answers: { question: string; text: string; sql?: string }[]; alertRun: AlertRun;
}
const S = sample as unknown as SampleBundle;
export const CAPTURED_AT = S.capturedAt;
export const SAMPLE_QUESTIONS = S.answers.map((a) => a.question);

let modePromise: Promise<boolean> | undefined;
/** True when the server has a Snowflake connection and the reader hasn't chosen Sample. */
export function isLive(): Promise<boolean> {
  if (HOSTED_EXAMPLE) return Promise.resolve(false);
  modePromise ??= fetch('/api/mode').then((r) => r.json()).then((j) => j.mode === 'live' && !preferSample()).catch(() => false);
  return modePromise;
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, { cache: 'no-store', ...init });
  const j = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
  if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
  return j as T;
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const jitter = (ms: number) => ms - 800 + Math.round(Math.random() * 1600);

export async function fetchMonitor(): Promise<Monitor> {
  if (await isLive()) return api('/api/monitor');
  return { ...S.monitor, source: 'captured' };
}
export async function fetchPipeline(): Promise<Pipeline> {
  if (await isLive()) return api('/api/pipeline');
  return { ...S.pipeline, source: 'captured' };
}
export async function fetchIncidents(): Promise<IncidentList> {
  if (await isLive()) return api('/api/incidents');
  return { ...S.incidents, source: 'captured' };
}
export async function fetchIncident(id: string): Promise<IncidentDetail> {
  if (await isLive()) return api(`/api/incident?id=${encodeURIComponent(id)}`);
  const d = S.details[id];
  if (!d) throw new Error(`${id} isn’t in the bundled sample.`);
  return { ...d, source: 'captured' };
}
export async function runAlertNow(): Promise<AlertRun> {
  if (await isLive()) return api('/api/alert', { method: 'POST' });
  await wait(jitter(SAMPLE_DELAY_MS.alert));
  return { ...S.alertRun, ms: 0, source: 'sample' };
}
export async function ask(question: string): Promise<AiText> {
  if (await isLive()) return api('/api/ask', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question }) });
  const hit = S.answers.find((a) => a.question.toLowerCase() === question.trim().toLowerCase());
  await wait(jitter(SAMPLE_DELAY_MS.ask));
  if (!hit) return { text: 'This sample only has recorded answers for the suggested questions. Pick one of them, or run Live mode to ask the Cortex Agent anything about the payment stream.', latencyMs: 0, model: 'scripted', source: 'sample' };
  return { text: hit.text, sql: hit.sql, latencyMs: 0, model: 'scripted', source: 'sample' };
}

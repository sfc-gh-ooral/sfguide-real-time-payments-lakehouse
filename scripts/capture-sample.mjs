// Captures the Sample-mode bundle (lib/mock/sample.json) from a running Live dev server, so the
// no-account example shows rows, lags and agent answers measured on a real run of this pack.
// Usage: npm run dev (Live, with .env.local) then: node scripts/capture-sample.mjs [http://localhost:3000]
import { writeFileSync } from 'node:fs';

const base = process.argv[2] ?? 'http://localhost:3000';
const QUESTIONS = [
  'Which merchants had the most declines in the last hour?',
  'Which merchants had the most authorizations under $5 today?',
  'What is the decline rate by rail in the last hour?',
];
async function call(path, init) {
  const r = await fetch(base + path, init);
  const j = await r.json();
  if (!r.ok) throw new Error(`${path}: ${j.error}`);
  return j;
}
const post = (path, body) => call(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });

const alertRun = await post('/api/alert');
const [monitor, pipeline, incidents] = await Promise.all([call('/api/monitor'), call('/api/pipeline'), call('/api/incidents')]);
const details = {};
for (const i of incidents.rows) details[i.INCIDENT_ID] = await call(`/api/incident?id=${encodeURIComponent(i.INCIDENT_ID)}`);
const answers = [];
for (const question of QUESTIONS) {
  const a = await post('/api/ask', { question });
  answers.push({ question, text: a.text, sql: a.sql, latencyMs: a.latencyMs });
  console.log(`asked: ${question} (${a.latencyMs} ms)`);
}
const bundle = { capturedAt: new Date().toISOString(), monitor, pipeline, incidents, details, answers, alertRun };
const text = JSON.stringify(bundle).replaceAll(process.env.USER ?? '\u0000', '<YOUR_USER>');
writeFileSync('lib/mock/sample.json', text);
console.log(`lib/mock/sample.json: ${(text.length / 1024).toFixed(0)} KB, ${incidents.rows.length} incidents, alert ${alertRun.state}`);

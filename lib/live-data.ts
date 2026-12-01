// Live-mode queries against RTP_LAKEHOUSE (created by sql/setup.sql). Server only.
// Inputs are validated by the API routes and passed as bind variables.
import { query } from '@/lib/snowflake';
import type { AiText, AlertRun, Channel, DtInfo, DtRefresh, Incident, IncidentDetail, IncidentList, Monitor, Pipeline, RailMinuteRow, TopMerchant } from '@/lib/types';

const EP = (col: string) => `DATE_PART(EPOCH_SECOND, ${col})`;
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const arr = <T,>(v: unknown): T[] => (Array.isArray(v) ? v : typeof v === 'string' ? JSON.parse(v) : []) as T[];

export async function getMonitor(): Promise<Monitor> {
  const t0 = Date.now();
  const [clock, rows, top, streamed] = await Promise.all([
    query<{ NOW: number; ANCHOR: number }>(`SELECT ${EP('NOW_TS')} AS NOW, ${EP('ANCHOR_TS')} AS ANCHOR FROM CLOCK`),
    query<{ R: string }>(`SELECT ARRAY_CONSTRUCT(${EP('MINUTE_TS')}, ARRAY_POSITION(RAIL::VARIANT, ['CARD','INSTANT','ACH','WALLET','WIRE']),
        EVENTS, AUTHS, APPROVED, DECLINED, FAILED, SETTLEMENTS, RETURNS, AUTH_LATENCY_SUM, SETTLE_LATENCY_SUM, STREAMED)::STRING AS R
      FROM RAIL_MINUTE WHERE MINUTE_TS > DATEADD(hour, -24, (SELECT NOW_TS FROM CLOCK)) ORDER BY MINUTE_TS, RAIL`),
    query<TopMerchant>(`SELECT MERCHANT_ID, MERCHANT_NAME, CATEGORY, SUM(AUTHS) AS AUTHS, SUM(DECLINED) AS DECLINED, SUM(SMALL_AUTHS) AS SMALL_AUTHS,
        SUM(DECLINED) / NULLIF(SUM(AUTHS), 0)::FLOAT AS DECLINE_RATE
      FROM MERCHANT_ACTIVITY WHERE IN_LAST_HOUR = 'Yes' GROUP BY 1, 2, 3 ORDER BY DECLINED DESC, MERCHANT_ID LIMIT 8`),
    query<{ N: number; LAST: number | null; FRESH: number | null }>(`SELECT COUNT(*) AS N, ${EP('MAX(EVENT_TS)')} AS LAST,
        DATEDIFF(second, MAX(EVENT_TS), SYSDATE()) AS FRESH FROM RTP_LAKEHOUSE.RAW.PAYMENT_EVENTS WHERE SOURCE = 'STREAM'`),
  ]);
  return {
    now: Number(clock[0].NOW), anchor: Number(clock[0].ANCHOR),
    rows: rows.map((r) => JSON.parse(r.R) as RailMinuteRow),
    topMerchants: top.map((m) => ({ ...m, AUTHS: Number(m.AUTHS), DECLINED: Number(m.DECLINED), SMALL_AUTHS: Number(m.SMALL_AUTHS), DECLINE_RATE: Number(m.DECLINE_RATE ?? 0) })),
    streamed: { rows: Number(streamed[0].N), lastEventTs: num(streamed[0].LAST), freshnessSec: num(streamed[0].FRESH) },
    queryMs: Date.now() - t0, source: 'live',
  };
}

type ShowRow = Record<string, unknown>;
export async function getPipeline(): Promise<Pipeline> {
  const t0 = Date.now();
  const [clock, table, ice, info, channels, pipes, dtInfo, dtShow, refreshes, alerts, runs] = await Promise.all([
    query<{ NOW: number }>(`SELECT ${EP('NOW_TS')} AS NOW FROM CLOCK`),
    query<Omit<Pipeline['table'], 'ROWS'> & { TOTAL_ROWS: number }>(`SELECT COUNT(*) AS TOTAL_ROWS, COUNT_IF(SOURCE = 'STREAM') AS STREAMED, COUNT_IF(SOURCE = 'BACKFILL') AS BACKFILL,
        ${EP("MAX(IFF(SOURCE = 'STREAM', EVENT_TS, NULL))")} AS LAST_STREAM_TS,
        DATEDIFF(second, MAX(IFF(SOURCE = 'STREAM', EVENT_TS, NULL)), SYSDATE()) AS FRESHNESS_SEC,
        COUNT_IF(SOURCE = 'STREAM' AND EVENT_TS > DATEADD(minute, -10, SYSDATE())) AS STREAMED_10M
      FROM RTP_LAKEHOUSE.RAW.PAYMENT_EVENTS`),
    query<ShowRow>(`SHOW ICEBERG TABLES LIKE 'PAYMENT_EVENTS' IN SCHEMA RTP_LAKEHOUSE.RAW`),
    query<{ I: string }>(`SELECT SYSTEM$GET_ICEBERG_TABLE_INFORMATION('RTP_LAKEHOUSE.RAW.PAYMENT_EVENTS') AS I`),
    query<ShowRow>(`SHOW CHANNELS IN PIPE RTP_LAKEHOUSE.RAW.PAYMENT_EVENTS_PIPE`),
    query<ShowRow>(`SHOW PIPES LIKE 'PAYMENT_EVENTS_PIPE' IN SCHEMA RTP_LAKEHOUSE.RAW`),
    query<ShowRow>(`SELECT NAME, TARGET_LAG_SEC, MEAN_LAG_SEC, MAXIMUM_LAG_SEC, TIME_WITHIN_TARGET_LAG_RATIO::FLOAT AS WITHIN_RATIO,
        LAST_COMPLETED_REFRESH_STATE AS LAST_STATE, ${EP('LATEST_DATA_TIMESTAMP')} AS LATEST_DATA_TS
      FROM TABLE(INFORMATION_SCHEMA.DYNAMIC_TABLES()) WHERE SCHEMA_NAME = 'APP' ORDER BY NAME`),
    query<ShowRow>(`SHOW DYNAMIC TABLES IN SCHEMA RTP_LAKEHOUSE.APP`),
    query<DtRefresh>(`SELECT NAME, ${EP('REFRESH_END_TIME')} AS END_TS, DATEDIFF(millisecond, REFRESH_START_TIME, REFRESH_END_TIME) AS DURATION_MS,
        STATE, REFRESH_ACTION AS ACTION, COALESCE(STATISTICS:numInsertedRows::NUMBER, 0) AS INSERTED
      FROM TABLE(INFORMATION_SCHEMA.DYNAMIC_TABLE_REFRESH_HISTORY(RESULT_LIMIT => 200))
      WHERE QUALIFIED_NAME ILIKE 'RTP_LAKEHOUSE.APP.%' AND REFRESH_END_TIME IS NOT NULL
      ORDER BY REFRESH_END_TIME DESC LIMIT 60`),
    query<ShowRow>(`SHOW ALERTS LIKE 'PAYMENT_BREACH_ALERT' IN SCHEMA RTP_LAKEHOUSE.APP`),
    query<{ STATE: string; SCHEDULED_TS: number; COMPLETED_TS: number | null }>(`SELECT STATE, ${EP('SCHEDULED_TIME')} AS SCHEDULED_TS, ${EP('COMPLETED_TIME')} AS COMPLETED_TS
      FROM TABLE(INFORMATION_SCHEMA.ALERT_HISTORY(SCHEDULED_TIME_RANGE_START => DATEADD(hour, -6, CURRENT_TIMESTAMP()), RESULT_LIMIT => 100))
      WHERE NAME = 'PAYMENT_BREACH_ALERT' AND DATABASE_NAME = 'RTP_LAKEHOUSE'
        AND DATE_PART(EPOCH_SECOND, SCHEDULED_TIME) >= (SELECT DATE_PART(EPOCH_SECOND, ANCHOR_TS) FROM RTP_LAKEHOUSE.RAW.CONFIG) -- this setup's runs only
      ORDER BY SCHEDULED_TIME DESC LIMIT 12`),
  ]);
  const i = ice[0] ?? {};
  const meta = String(JSON.parse(info[0]?.I ?? '{}').metadataLocation ?? '');
  const metaFile = meta.split('/').pop() ?? '';
  const show = new Map(dtShow.map((d) => [String(d.name), d]));
  const t = table[0];
  return {
    now: Number(clock[0].NOW),
    table: { ROWS: Number(t.TOTAL_ROWS), STREAMED: Number(t.STREAMED), BACKFILL: Number(t.BACKFILL), LAST_STREAM_TS: num(t.LAST_STREAM_TS),
      FRESHNESS_SEC: num(t.FRESHNESS_SEC), STREAMED_10M: Number(t.STREAMED_10M) },
    iceberg: {
      NAME: 'RTP_LAKEHOUSE.RAW.PAYMENT_EVENTS', CATALOG: String(i.catalog_name ?? ''), EXTERNAL_VOLUME: String(i.external_volume_name ?? ''),
      TABLE_TYPE: String(i.iceberg_table_type ?? ''), FORMAT_VERSION: String(i.iceberg_table_format_version ?? ''),
      BASE_LOCATION: String(i.base_location ?? ''),
      // The storage bucket is Snowflake's, not yours; keep only the path inside the table.
      METADATA_FILE: metaFile, METADATA_VERSION: Number(metaFile.split('-')[0] || 0),
    },
    channels: channels.map((c) => ({ NAME: String(c.name), OFFSET_TOKEN: String(c.offset_token ?? ''), CREATED_TS: Math.floor(new Date(String(c.created_on)).getTime() / 1000) }) as Channel),
    pipe: { NAME: 'RTP_LAKEHOUSE.RAW.PAYMENT_EVENTS_PIPE', DEFINITION: String(pipes[0]?.definition ?? '') },
    dts: dtInfo.map((d) => {
      const s = show.get(String(d.NAME)) ?? {};
      return { NAME: String(d.NAME), TARGET_LAG_SEC: Number(d.TARGET_LAG_SEC), MEAN_LAG_SEC: num(d.MEAN_LAG_SEC), MAXIMUM_LAG_SEC: num(d.MAXIMUM_LAG_SEC),
        WITHIN_RATIO: num(d.WITHIN_RATIO), LAST_STATE: String(d.LAST_STATE ?? ''), REFRESH_MODE: String(s.refresh_mode ?? ''), ROWS: Number(s.rows ?? 0),
        LATEST_DATA_TS: num(d.LATEST_DATA_TS) } as DtInfo;
    }),
    refreshes: refreshes.map((r) => ({ ...r, END_TS: Number(r.END_TS), DURATION_MS: Number(r.DURATION_MS), INSERTED: Number(r.INSERTED) })),
    alert: { NAME: 'PAYMENT_BREACH_ALERT', STATE: String(alerts[0]?.state ?? ''), SCHEDULE: String(alerts[0]?.schedule ?? ''),
      RUNS: runs.map((r) => ({ STATE: r.STATE, SCHEDULED_TS: Number(r.SCHEDULED_TS), COMPLETED_TS: num(r.COMPLETED_TS) })) },
    queryMs: Date.now() - t0, source: 'live',
  };
}

const INCIDENT_COLS = `i.INCIDENT_ID, i.RULE_ID, i.RULE_NAME, i.SUBJECT, ${EP('i.WINDOW_START')} AS WINDOW_START, ${EP('i.WINDOW_END')} AS WINDOW_END,
  i.DURATION_MIN, i.PEAK_METRIC::FLOAT AS PEAK_METRIC, i.THRESHOLD::FLOAT AS THRESHOLD, i.UNIT, i.VOLUME, i.WINDOWS, i.OPENED_BY,
  ${EP('i.OPENED_AT')} AS OPENED_AT, i.RULE_DESCRIPTION`;

const fixIncident = (r: Record<string, unknown>): Incident => ({
  ...(r as unknown as Incident), WINDOW_START: Number(r.WINDOW_START), WINDOW_END: Number(r.WINDOW_END), DURATION_MIN: Number(r.DURATION_MIN),
  VOLUME: Number(r.VOLUME), WINDOWS: Number(r.WINDOWS), OPENED_AT: Number(r.OPENED_AT), MERCHANTS: arr(r.MERCHANTS ?? '[]'),
});

async function incidentRows(where = '', binds: string[] = []) {
  // Merchant names come from a lateral flatten of AFFECTED_MERCHANTS joined to MERCHANTS.
  const rows = await query<Record<string, unknown>>(`
    WITH m AS (
      SELECT i.INCIDENT_ID, ARRAY_AGG(OBJECT_CONSTRUCT('id', r.MERCHANT_ID, 'name', r.MERCHANT_NAME)) WITHIN GROUP (ORDER BY f.INDEX)::STRING AS MERCHANTS
      FROM INCIDENTS i, LATERAL FLATTEN(i.AFFECTED_MERCHANTS) f JOIN RTP_LAKEHOUSE.RAW.MERCHANTS r ON r.MERCHANT_ID = f.VALUE::STRING
      GROUP BY i.INCIDENT_ID)
    SELECT ${INCIDENT_COLS}, m.MERCHANTS
    FROM INCIDENTS_V i LEFT JOIN m ON m.INCIDENT_ID = i.INCIDENT_ID ${where}
    ORDER BY i.WINDOW_START DESC, i.INCIDENT_ID`, binds);
  return rows.map(fixIncident);
}

export async function getIncidents(): Promise<IncidentList> {
  const [clock, rows] = await Promise.all([query<{ NOW: number }>(`SELECT ${EP('NOW_TS')} AS NOW FROM CLOCK`), incidentRows()]);
  return { now: Number(clock[0].NOW), rows, source: 'live' };
}

export async function getIncident(id: string): Promise<IncidentDetail> {
  const [incident] = await incidentRows('WHERE i.INCIDENT_ID = ?', [id]);
  if (!incident) throw new Error(`Incident ${id} was not found.`);
  const ws = incident.WINDOW_START, we = incident.WINDOW_END, subj = incident.SUBJECT;
  const ts = (s: number) => new Date(s * 1000).toISOString().slice(0, 19).replace('T', ' ');
  let series: { T: number; V: number | null }[] = [], seriesLabel = '', bucketMin = 5;
  let contributors: IncidentDetail['contributors'] = [], contributorLabel = '';
  const [rail, code] = subj.split(':');
  if (incident.RULE_ID === 'DECLINE_SPIKE') {
    bucketMin = 5; seriesLabel = `Decline rate on ${subj}, 5-minute windows`;
    series = await query(`SELECT ${EP("TIME_SLICE(MINUTE_TS, 5, 'MINUTE')")} AS T, SUM(DECLINED) / NULLIF(SUM(AUTHS), 0)::FLOAT AS V FROM RAIL_MINUTE
      WHERE RAIL = ? AND MINUTE_TS >= DATEADD(minute, -120, ?::TIMESTAMP_NTZ) AND MINUTE_TS < DATEADD(minute, 60, ?::TIMESTAMP_NTZ) GROUP BY 1 ORDER BY 1`, [subj, ts(ws), ts(we)]);
    contributorLabel = 'Declines in the window';
    contributors = await query(`SELECT m.MERCHANT_ID, r.MERCHANT_NAME, SUM(m.DECLINED) AS N FROM MERCHANT_MINUTE m JOIN RTP_LAKEHOUSE.RAW.MERCHANTS r USING (MERCHANT_ID)
      WHERE m.RAIL = ? AND m.MINUTE_TS >= ?::TIMESTAMP_NTZ AND m.MINUTE_TS < ?::TIMESTAMP_NTZ GROUP BY 1, 2 ORDER BY N DESC, 1 LIMIT 8`, [subj, ts(ws), ts(we)]);
  } else if (incident.RULE_ID === 'SMALL_AUTH_BURST') {
    bucketMin = 1; seriesLabel = 'Authorizations under $5 per minute';
    series = await query(`SELECT ${EP('MINUTE_TS')} AS T, SUM(SMALL_AUTHS)::FLOAT AS V FROM MERCHANT_MINUTE
      WHERE MERCHANT_ID = ? AND MINUTE_TS >= DATEADD(minute, -60, ?::TIMESTAMP_NTZ) AND MINUTE_TS < DATEADD(minute, 60, ?::TIMESTAMP_NTZ) GROUP BY 1 ORDER BY 1`, [subj, ts(ws), ts(we)]);
    contributorLabel = 'Authorizations in the window (declined)';
    contributors = await query(`SELECT m.MERCHANT_ID, r.MERCHANT_NAME || ' (' || SUM(m.DECLINED) || ' declined)' AS MERCHANT_NAME, SUM(m.AUTHS) AS N
      FROM MERCHANT_MINUTE m JOIN RTP_LAKEHOUSE.RAW.MERCHANTS r USING (MERCHANT_ID)
      WHERE m.MERCHANT_ID = ? AND m.MINUTE_TS >= ?::TIMESTAMP_NTZ AND m.MINUTE_TS < ?::TIMESTAMP_NTZ GROUP BY 1, r.MERCHANT_NAME`, [subj, ts(ws), ts(we)]);
  } else if (incident.RULE_ID === 'SETTLE_LATENCY') {
    bucketMin = 30; seriesLabel = `Average settlement latency on ${subj} (ms), 30-minute windows`;
    series = await query(`SELECT ${EP("TIME_SLICE(MINUTE_TS, 30, 'MINUTE')")} AS T, SUM(SETTLE_LATENCY_SUM) / NULLIF(SUM(SETTLEMENTS), 0)::FLOAT AS V FROM RAIL_MINUTE
      WHERE RAIL = ? AND MINUTE_TS > DATEADD(hour, -24, (SELECT NOW_TS FROM CLOCK)) GROUP BY 1 ORDER BY 1`, [subj]);
    contributorLabel = 'Settlements in the window';
    contributors = await query(`SELECT p.MERCHANT_ID, r.MERCHANT_NAME, COUNT(*) AS N FROM RTP_LAKEHOUSE.RAW.PAYMENT_EVENTS p JOIN RTP_LAKEHOUSE.RAW.MERCHANTS r USING (MERCHANT_ID)
      WHERE p.RAIL = ? AND p.EVENT_TYPE = 'SETTLEMENT' AND p.EVENT_TS >= ?::TIMESTAMP_NTZ AND p.EVENT_TS < ?::TIMESTAMP_NTZ GROUP BY 1, 2 ORDER BY N DESC, 1 LIMIT 8`, [subj, ts(ws), ts(we)]);
  } else {
    bucketMin = 60; seriesLabel = `Returns with code ${code} on ${rail} per hour`;
    series = await query(`WITH h AS (SELECT DATEADD(hour, -SEQ4(), DATE_TRUNC('hour', (SELECT NOW_TS FROM CLOCK))) AS T FROM TABLE(GENERATOR(ROWCOUNT => 24)))
      SELECT ${EP('h.T')} AS T, COALESCE(SUM(r.RETURNS), 0)::FLOAT AS V FROM h LEFT JOIN RETURN_CODE_HOUR r ON r.HOUR_TS = h.T AND r.RAIL = ? AND r.ERROR_CODE = ?
      GROUP BY 1 ORDER BY 1`, [rail, code]);
    contributorLabel = `${code} returns in the window`;
    contributors = await query(`SELECT r.MERCHANT_ID, m.MERCHANT_NAME, SUM(r.RETURNS) AS N FROM RETURN_CODE_HOUR r JOIN RTP_LAKEHOUSE.RAW.MERCHANTS m USING (MERCHANT_ID)
      WHERE r.RAIL = ? AND r.ERROR_CODE = ? AND r.HOUR_TS >= ?::TIMESTAMP_NTZ AND r.HOUR_TS < ?::TIMESTAMP_NTZ GROUP BY 1, 2 ORDER BY N DESC, 1 LIMIT 8`, [rail, code, ts(ws), ts(we)]);
  }
  const changes = await query<{ CHANGED_AT: number; RAIL: string; CHANGE_NOTE: string }>(`SELECT ${EP('CHANGED_AT')} AS CHANGED_AT, RAIL, CHANGE_NOTE
    FROM RTP_LAKEHOUSE.RAW.CHANGE_LOG WHERE RAIL = ? AND CHANGED_AT BETWEEN DATEADD(hour, -12, ?::TIMESTAMP_NTZ) AND ?::TIMESTAMP_NTZ ORDER BY CHANGED_AT`,
    [rail, ts(ws), ts(we)]);
  return {
    incident, seriesLabel, bucketMin,
    series: series.map((s) => ({ t: Number(s.T), value: s.V === null ? null : Number(s.V) })),
    changes: changes.map((c) => ({ ...c, CHANGED_AT: Number(c.CHANGED_AT) })),
    contributors: contributors.map((c) => ({ ...c, N: Number(c.N) })), contributorLabel, source: 'live',
  };
}

/** Runs the Alert now (EXECUTE ALERT) and waits for that run to finish in ALERT_HISTORY. */
export async function runAlert(): Promise<AlertRun> {
  const t0 = Date.now();
  const [{ N: before }] = await query<{ N: number }>('SELECT COUNT(*) AS N FROM INCIDENTS');
  const [{ T: started }] = await query<{ T: string }>(`SELECT TO_VARCHAR(CURRENT_TIMESTAMP(), 'YYYY-MM-DD HH24:MI:SS.FF3 TZHTZM') AS T`);
  await query('EXECUTE ALERT PAYMENT_BREACH_ALERT');
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    const runs = await query<{ STATE: string; ERR: string | null }>(`SELECT STATE, SQL_ERROR_MESSAGE AS ERR
      FROM TABLE(INFORMATION_SCHEMA.ALERT_HISTORY(SCHEDULED_TIME_RANGE_START => DATEADD(minute, -1, ?::TIMESTAMP_LTZ), RESULT_LIMIT => 20))
      WHERE NAME = 'PAYMENT_BREACH_ALERT' AND DATABASE_NAME = 'RTP_LAKEHOUSE' AND SCHEDULED_TIME >= DATEADD(second, -2, ?::TIMESTAMP_LTZ)
        AND STATE NOT IN ('SCHEDULED', 'EXECUTING') ORDER BY SCHEDULED_TIME DESC LIMIT 1`, [started, started]);
    if (runs[0]) {
      const [{ N: after }] = await query<{ N: number }>('SELECT COUNT(*) AS N FROM INCIDENTS');
      const added = Number(after) - Number(before);
      const st = runs[0].STATE;
      const message = st === 'TRIGGERED' ? `Condition met: the Alert called OPEN_INCIDENTS (${added} new incident${added === 1 ? '' : 's'}; existing ones extended if they grew).`
        : st === 'CONDITION_FALSE' ? 'Condition false: no new or growing breach, so no action ran.'
        : `${st}${runs[0].ERR ? `: ${runs[0].ERR}` : ''}`;
      return { state: st, ms: Date.now() - t0, message, newIncidents: added, source: 'live' };
    }
  }
  throw new Error('The Alert run did not finish within 80 seconds. Check ALERT_HISTORY.');
}

/** Ask: sends the question to the Cortex Agent over PAYMENTS_SV and returns its final answer. */
export async function askAgent(question: string): Promise<AiText> {
  const payload = JSON.stringify({ messages: [{ role: 'user', content: [{ type: 'text', text: question }] }] });
  const t0 = Date.now();
  const rows = await query<{ C: string }>(
    "SELECT TRY_PARSE_JSON(SNOWFLAKE.CORTEX.DATA_AGENT_RUN('RTP_LAKEHOUSE.APP.PAYMENTS_AGENT', ?, TRUE)):content::STRING AS C", [payload]);
  type Block = { type: string; text?: string; table?: { result_set?: { data: string[][]; resultSetMetaData: { rowType: { name: string }[] } } };
    tool_result?: { content?: { json?: { sql?: string } }[] } };
  const blocks: Block[] = JSON.parse(rows[0]?.C ?? '[]');
  // The answer is the text and tables after the agent's last tool call; earlier text is planning.
  const lastTool = blocks.reduce((m, b, i) => (b.type === 'tool_use' || b.type === 'tool_result' ? i : m), -1);
  const parts: string[] = [];
  for (const b of blocks.slice(lastTool + 1)) {
    if (b.type === 'text' && b.text) parts.push(b.text.trim());
    if (b.type === 'table' && b.table?.result_set) {
      const cols = b.table.result_set.resultSetMetaData.rowType.map((c) => c.name);
      parts.push([`| ${cols.join(' | ')} |`, `| ${cols.map(() => '---').join(' | ')} |`, ...b.table.result_set.data.slice(0, 20).map((r) => `| ${r.join(' | ')} |`)].join('\n'));
    }
  }
  const sql = blocks.flatMap((b) => b.tool_result?.content ?? []).map((c) => c.json?.sql).filter(Boolean).pop();
  const text = parts.filter(Boolean).join('\n\n');
  if (!text) throw new Error('The Cortex Agent returned no text. Check that sql/setup.sql ran.');
  return { text, sql, latencyMs: Date.now() - t0, model: 'Cortex Agent (orchestration: auto)', source: 'live' };
}

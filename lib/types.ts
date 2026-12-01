// Shapes shared by the Sample and Live data sources. Times are epoch seconds (UTC).
export type Source = 'live' | 'captured' | 'sample';
export const RAILS = ['CARD', 'INSTANT', 'ACH', 'WALLET', 'WIRE'] as const;
export type Rail = (typeof RAILS)[number];

/** One row of the RAIL_MINUTE Dynamic Table, packed as an array to keep the sample bundle small:
 * [minute epoch s, rail index, events, auths, approved, declined, failed, settlements, returns,
 *  auth latency sum ms, settlement latency sum ms, streamed events] */
export type RailMinuteRow = [number, number, number, number, number, number, number, number, number, number, number, number];

export interface TopMerchant { MERCHANT_ID: string; MERCHANT_NAME: string; CATEGORY: string; AUTHS: number; DECLINED: number; SMALL_AUTHS: number; DECLINE_RATE: number }

export interface Monitor {
  now: number; anchor: number; rows: RailMinuteRow[]; topMerchants: TopMerchant[];
  streamed: { rows: number; lastEventTs: number | null; freshnessSec: number | null };
  queryMs: number; source: Source;
}

export interface DtInfo { NAME: string; TARGET_LAG_SEC: number; MEAN_LAG_SEC: number | null; MAXIMUM_LAG_SEC: number | null; WITHIN_RATIO: number | null; LAST_STATE: string; REFRESH_MODE: string; ROWS: number; LATEST_DATA_TS: number | null }
export interface DtRefresh { NAME: string; END_TS: number; DURATION_MS: number; STATE: string; ACTION: string; INSERTED: number }
export interface Channel { NAME: string; OFFSET_TOKEN: string; CREATED_TS: number }
export interface Pipeline {
  now: number;
  table: { ROWS: number; STREAMED: number; BACKFILL: number; LAST_STREAM_TS: number | null; FRESHNESS_SEC: number | null; STREAMED_10M: number };
  iceberg: { NAME: string; CATALOG: string; EXTERNAL_VOLUME: string; TABLE_TYPE: string; FORMAT_VERSION: string; BASE_LOCATION: string; METADATA_FILE: string; METADATA_VERSION: number };
  channels: Channel[]; pipe: { NAME: string; DEFINITION: string };
  dts: DtInfo[]; refreshes: DtRefresh[];
  alert: { NAME: string; STATE: string; SCHEDULE: string; RUNS: { STATE: string; SCHEDULED_TS: number; COMPLETED_TS: number | null }[] };
  queryMs: number; source: Source;
}

export interface Incident {
  INCIDENT_ID: string; RULE_ID: string; RULE_NAME: string; SUBJECT: string; WINDOW_START: number; WINDOW_END: number;
  DURATION_MIN: number; PEAK_METRIC: number; THRESHOLD: number; UNIT: string; VOLUME: number; WINDOWS: number;
  MERCHANTS: { id: string; name: string }[]; OPENED_BY: string; OPENED_AT: number; RULE_DESCRIPTION: string;
}
export interface IncidentList { now: number; rows: Incident[]; source: Source }
export interface IncidentDetail {
  incident: Incident; series: { t: number; value: number | null }[]; seriesLabel: string; bucketMin: number;
  changes: { CHANGED_AT: number; RAIL: string; CHANGE_NOTE: string }[];
  contributors: { MERCHANT_ID: string; MERCHANT_NAME: string; N: number }[]; contributorLabel: string; source: Source;
}

export interface AlertRun { state: string; ms: number; message: string; newIncidents: number; source: Source }
export interface AiText { text: string; sql?: string; latencyMs: number; model: string; source: Source }

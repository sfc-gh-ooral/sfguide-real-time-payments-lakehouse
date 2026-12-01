# Build guide: Real-Time Payments Lakehouse

How the pack is put together, how its numbers are defined, and how to adapt it to your own payment
stream with Cortex Code (CoCo). Commands, objects, cost and limitations live in the [README](README.md).

## 1. Outcome and users

Payments operations teams need to know within a minute when a rail, a processor or a merchant
misbehaves, and they increasingly want the same events in open tables that their other engines can read.

| User | Uses | Decision |
|---|---|---|
| Payments operations analyst | Live monitor, Incidents | Is a rail or processor failing right now, and who is affected? |
| Fraud analyst | Incidents (small-ticket burst), Ask | Is this merchant being card-tested? |
| Data platform engineer | Pipeline | Is ingest fresh, are Dynamic Tables within target lag, where does the open table live? |
| Operations lead | Ask payments | Which merchants or rails need attention this hour? |

## 2. Architecture

```mermaid
flowchart LR
  P[scripts/stream_events.py<br/>Snowpipe Streaming SDK] -->|channel| PIPE[RAW.PAYMENT_EVENTS_PIPE]
  S[sql/setup.sql backfill<br/>24 h, INSERT] --> T
  PIPE --> T[(RAW.PAYMENT_EVENTS<br/>Snowflake-managed Iceberg)]
  T --> D1[APP.RAIL_MINUTE]
  T --> D2[APP.MERCHANT_MINUTE]
  T --> D3[APP.RETURN_CODE_HOUR]
  D1 & D2 & D3 --> B[APP.BREACH_WINDOWS<br/>APP.BREACH_EPISODES]
  B --> A{{APP.PAYMENT_BREACH_ALERT<br/>every 5 min}}
  A -->|CALL OPEN_INCIDENTS| I[(APP.INCIDENTS)]
  D2 --> V[APP.MERCHANT_ACTIVITY] --> SV[APP.PAYMENTS_SV] --> AG[APP.PAYMENTS_AGENT]
  D1 & I & AG --> APP[Next.js app<br/>Monitor · Pipeline · Incidents · Ask]
```

| Capability | Where it is used |
|---|---|
| Snowpipe Streaming (high-performance architecture) | `scripts/stream_events.py` opens a channel on `PAYMENT_EVENTS_PIPE`; the pipe maps JSON fields to columns |
| Snowflake-managed Apache Iceberg tables (Snowflake storage) | `RAW.PAYMENT_EVENTS`: Parquet data files plus Iceberg metadata, with Snowflake as the catalog |
| Dynamic Tables (incremental, 1-minute target lag) | `RAIL_MINUTE`, `MERCHANT_MINUTE`, `RETURN_CODE_HOUR` over the Iceberg table |
| Alerts (serverless) and a SQL stored procedure | `PAYMENT_BREACH_ALERT` checks `BREACH_EPISODES` and calls `OPEN_INCIDENTS` |
| Semantic view + Cortex Agent (Cortex Analyst tool) | `PAYMENTS_SV` and `PAYMENTS_AGENT`, called with `SNOWFLAKE.CORTEX.DATA_AGENT_RUN` |

**Detection method.** Each rule cuts minute rollups into fixed windows with `TIME_SLICE` (5, 10 or 30
minutes) or uses the hourly rollup, and keeps windows over the threshold in `THRESHOLDS`
(`BREACH_WINDOWS`). Back-to-back breached windows on the same subject become one episode with a
gaps-and-islands pass (`BREACH_EPISODES`). The Alert's condition is "an episode is new, or has grown
since its incident was written"; its action merges episodes into `INCIDENTS`, so re-runs extend an
incident instead of duplicating it. `EPISODE_MERCHANTS` attaches the five merchants that contributed most.

**Governance.** The app and the agent connect as `RTP_LAKEHOUSE_ROLE` with secondary roles off. The
role owns only this database and warehouse and holds three account privileges (`EXECUTE ALERT`,
`EXECUTE MANAGED ALERT`, `SNOWFLAKE.CORTEX_USER`). The agent's only tool is Cortex Analyst on
`PAYMENTS_SV`, so it can read merchant activity and nothing else. All app SQL uses bind variables.

## 3. KPIs

| KPI | Definition | Formula | Source | Screen | On the synthetic data |
|---|---|---|---|---|---|
| Events per second | Events of any type per second | `SUM(EVENTS) / 300` over the last 5 minutes | `RAIL_MINUTE` | Monitor | About 3 per second, matching the generator default |
| Approval rate | Approved share of authorizations | `SUM(APPROVED) / SUM(AUTHS)`, last 60 min | `RAIL_MINUTE` | Monitor | About 96% normally; drops when the wallet outage runs |
| Decline rate | Declined share of authorizations | `SUM(DECLINED) / SUM(AUTHS)` | `RAIL_MINUTE`, `MERCHANT_MINUTE` | Monitor, Incidents | About 3.5% baseline; wallet reaches about 42% in story 1 |
| Auth latency | Average authorization latency | `SUM(AUTH_LATENCY_SUM) / SUM(AUTHS)`, last 15 min | `RAIL_MINUTE` | Monitor | 140–520 ms on card and wallet normally |
| Settlement latency | Average settlement latency | `SUM(SETTLE_LATENCY_SUM) / SUM(SETTLEMENTS)` per 30 min | `RAIL_MINUTE` | Monitor, Incidents | Instant credit climbs past 8 s late in the day, peaking about 11 s (story 3) |
| Small-ticket authorizations | Authorizations under $5 | `SUM(SMALL_AUTHS)` per merchant per 10 min | `MERCHANT_MINUTE` | Incidents, Ask | Quillmarsh Digital peaks over 450 in 10 min (story 2) |
| Returns by code | Returns per rail and return code per hour | `SUM(RETURNS)` | `RETURN_CODE_HOUR` | Incidents | ACH `AC01` reaches about 38 an hour after the change (story 4) |
| Ingest freshness | Age of the newest streamed event | `DATEDIFF(second, MAX(EVENT_TS) WHERE SOURCE = 'STREAM', SYSDATE())` | `PAYMENT_EVENTS` | Pipeline, Monitor | A few seconds while the generator runs |
| Dynamic Table lag | How far behind the source each table is | `MEAN_LAG_SEC`, `MAXIMUM_LAG_SEC` | `INFORMATION_SCHEMA.DYNAMIC_TABLES` | Pipeline | Mean under 30 s, max under 60 s in our run |

Thresholds (`APP.THRESHOLDS`): decline rate ≥ 15% with at least 50 authorizations in 5 minutes;
at least 60 authorizations under $5 at one merchant in 10 minutes; settlement latency ≥ 8,000 ms
with at least 50 settlements in 30 minutes; at least 15 returns with one code on one rail in an hour.

## 4. Build it with CoCo

| Phase | Prompt | Done when |
|---|---|---|
| Understand | "Read `sql/setup.sql` and `lib/live-data.ts` and explain how an event becomes an incident, object by object." | You can name the pipe, the three Dynamic Tables and the Alert's condition. |
| Deploy as-is | "Run `sql/setup.sql`, start the app in Live mode, and stream for 10 minutes with an outage after 5." | A new incident opened by the Alert appears on Incidents. |
| Map your stream | "Point the stream at my Kafka topic `<topic>` and map my payment schema onto `RAW.PAYMENT_EVENTS`. Show the pipe's column mapping first." | Your events land with the right rails, statuses and amounts, and the monitor shows them. |
| Tune the rules | "Set thresholds per rail in `APP.THRESHOLDS` from my last 30 days of `RAIL_MINUTE` at the 99.5th percentile, and show how many incidents each choice would have opened." | You've agreed a threshold per rule with operations, with the expected incident count. |
| Open the table | "Show which other engines can read `RAW.PAYMENT_EVENTS` through Snowflake's Iceberg catalog, and write the steps for Spark without changing objects." | Another engine reads the same rows the monitor counts. |
| Notify | "Add a notification integration so the Alert also posts to our on-call channel, with the incident id and affected merchants." | A test incident reaches the channel. |

## 5. Map your data

| Pack column | Meaning | Your source | Notes |
|---|---|---|---|
| `EVENT_ID` | Unique event id | | Used only for traceability |
| `EVENT_TS` | When the event happened, UTC | | Drives every window and the freshness KPI; stamp it at the producer |
| `EVENT_TYPE` | AUTHORIZATION, CLEARING, SETTLEMENT, RETURN | | Rules use AUTHORIZATION, SETTLEMENT and RETURN |
| `RAIL` | Payment rail | | Rules group by rail; add your own values in `RAILS` |
| `MERCHANT_ID` | Merchant | | Join key to `MERCHANTS` |
| `AMOUNT` | Amount in `CURRENCY` | | The small-ticket rule uses `AMOUNT < 5` |
| `STATUS` | APPROVED, DECLINED, FAILED, SETTLED, RETURNED | | Approval and decline rates count these |
| `ERROR_CODE` | Decline or return reason | | The return rule groups by it |
| `LATENCY_MS` | Processing time | | Auth and settlement latency KPIs |

## 6. Validate

- **Reconcile counts.** Compare a day of `SUM(EVENTS)` from `RAIL_MINUTE` with your source system's
  count for the same UTC day, per rail. They should match exactly once the Dynamic Tables are within lag.
- **Reconcile rates.** Recompute decline rate for one rail and hour directly from `PAYMENT_EVENTS`
  and compare it with the monitor tile.
- **Test each rule.** Replay one known past outage, burst and return spike and confirm each opens
  exactly one incident. Run the Alert twice and confirm the second run extends rather than duplicates.
- **Test freshness.** Stop the producer and confirm the Pipeline screen's freshness KPI grows.
- **Agent guardrails.** Ask a question outside `PAYMENTS_SV` (for example about card numbers) and
  confirm the agent says it can't answer rather than guessing.

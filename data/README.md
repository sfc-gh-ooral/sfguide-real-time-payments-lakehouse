# Synthetic data

Everything here is synthetic. Northwind Payments and its 40 merchants are fictional; the merchant
names are coined (for example Quillmarsh Digital, Vantorel Market) and were chosen not to match real firms.

## Where it comes from

| Source | What | Rows |
|---|---|---|
| `sql/setup.sql` section 5 (backfill) | 24 hours of payment events ending at the minute setup ran, plus the planted stories | about 260,300 |
| `scripts/stream_events.py` | New events streamed live through Snowpipe Streaming, at 3 per second by default | as many as you stream |
| `sql/setup.sql` section 3 | Reference tables `RAILS`, `ERROR_CODES`, `MERCHANTS`, `CHANGE_LOG` | 5, 12, 40, 2 |

Both write to one table, `RTP_LAKEHOUSE.RAW.PAYMENT_EVENTS` (Snowflake-managed Apache Iceberg). The
`SOURCE` column says which: `BACKFILL` or `STREAM`.

**Determinism.** The backfill draws every random value from `HASH(row number, salt)`, so each setup
run produces the same events at the same offsets from "now"; only the wall-clock times move. The
generator uses Python's `random.Random(seed)` (default seed 24), so the same arguments give the same
event mix, though arrival times depend on when you run it.

**Columns.** `EVENT_ID`, `EVENT_TS` (UTC, stamped by the producer), `EVENT_TYPE` (AUTHORIZATION,
CLEARING, SETTLEMENT, RETURN), `RAIL` (CARD, INSTANT, ACH, WALLET, WIRE), `MERCHANT_ID`, `AMOUNT`,
`CURRENCY`, `STATUS` (APPROVED, DECLINED, FAILED, CLEARED, SETTLED, RETURNED), `ERROR_CODE`, `LATENCY_MS`, `SOURCE`.

**Baseline.** Rail mix 45% card, 20% instant, 15% ACH, 15% wallet, 5% wire. About 3.5% of
authorizations decline and 0.5% fail (timeouts). Returns are rare (0.3% to 0.5% of events) and spread
over six return codes.

## Planted stories

Times are minutes before the end of the backfill ("now" when setup ran). Each one opens one
incident at setup, so a fresh setup shows exactly four incidents.

| # | Story | Where | What the data does | Rule that catches it |
|---|---|---|---|---|
| 1 | Processor outage | Digital wallet, 45 to 25 min before now | About 38% of wallet authorizations decline, 85% of them with `P91` (processor unavailable); latency jumps to 1.8–4.4 s | Decline rate spike (≥ 15% in 5 min) |
| 2 | Small-ticket burst | Quillmarsh Digital (M017), card, 190 to 170 min before now | 900 extra authorizations of $0.50–$2.99 in 20 minutes, about a fifth declined | Small-ticket burst (≥ 60 under $5 in 10 min) |
| 3 | Settlement latency creep | Instant credit, all day | Settlement latency scales by `1 + 3.5u²` across the day (u from 0 to 1), from about 2.5 s to over 11 s average | Settlement latency (≥ 8 s average over 30 min) |
| 4 | Returns after a change | ACH, last 6 hours | `CHANGE_LOG` records "Payee account validation rule v2" 360 min before now; 210 extra `AC01` (incorrect account number) returns follow, mostly at rent, payroll, utilities, insurance, tuition and charity merchants | Return code spike (≥ 15 of one code per hour) |

A fifth incident appears when you stream with `--inject outage`: the generator makes the wallet
processor decline about 40% of authorizations, and the Alert opens a new incident within one
5-minute schedule (or right away with **Run alert now**). The bundled Sample data includes one,
captured from a live run that streamed for 15 minutes with the outage starting after 5.

## Sample bundle

`lib/mock/sample.json` is captured from a running Live app by `scripts/capture-sample.mjs`: the
monitor rows (24 hours of `RAIL_MINUTE`), pipeline metadata, every incident and its detail, an
Alert run and three Cortex Agent answers. The Iceberg storage bucket name is never captured.

# Real-Time Payments Lakehouse

Stream payment events into Snowflake in seconds, keep them in open Apache Iceberg tables other
engines can read, and monitor volumes, failures and unusual spikes live.

**[Guide](https://sfc-gh-ooral.github.io/sfguide-real-time-payments-lakehouse/)** ·
**[Try it in your browser](https://sfc-gh-ooral.github.io/sfguide-real-time-payments-lakehouse/try/)** (Sample mode, no account)

![Live monitor: events per second, approval and decline rates by rail, and 24-hour decline and settlement-latency charts](docs/images/monitor.jpg)

> Illustrative example on synthetic data. Not an official Snowflake product, not production
> software, and not payments, regulatory or compliance advice.

## What's inside

| Screen | What you do there | Snowflake capability |
|---|---|---|
| **Live monitor** | Watch events per second, approval, decline and failure rates and latency by rail; auto-refreshes every 15 s | Snowpipe Streaming into a Snowflake-managed Apache Iceberg table; Dynamic Tables (`RAIL_MINUTE`, `MERCHANT_MINUTE`) with a 1-minute target lag |
| **Pipeline** | See ingest freshness, channel offsets, Dynamic Table lag and refresh history, and the Iceberg table's catalog, storage and metadata version | `SHOW CHANNELS`, `SHOW ICEBERG TABLES`, `SYSTEM$GET_ICEBERG_TABLE_INFORMATION`, `INFORMATION_SCHEMA.DYNAMIC_TABLES` and `DYNAMIC_TABLE_REFRESH_HISTORY`, `ALERT_HISTORY` |
| **Incidents** | Review breaches with their window, peak against threshold, affected merchants and recent changes; **Run alert now** | Snowflake Alert (serverless) that calls a SQL procedure; `EXECUTE ALERT` |
| **Ask payments** | Ask "Which merchants had the most declines in the last hour?" | Cortex Agent with Cortex Analyst over the `PAYMENTS_SV` semantic view |

## Prerequisites

- **For Sample mode:** Node.js 20.19 or later. Nothing else.
- **For Live mode:**
  - A Snowflake account (tested in AWS US East 1) where you can use `ACCOUNTADMIN` once to run setup. The pack uses no Enterprise-only features (no masking, row access policies or long Time Travel), but it was not tested on Standard Edition.
  - Cortex Agents and Cortex Analyst available in your region (or cross-region inference enabled).
  - Python 3.12 or later for the event generator (tested with 3.15) and `pip install -r requirements.txt` (`snowpipe-streaming` 1.9.4).
  - Key-pair authentication for your user (Snowpipe Streaming requires it; the app uses the same key).
- Tested with Next.js 16.3, React 19.2 and `snowflake-sdk` 3.4 in December 2026.

## Quick start: Sample mode

```bash
git clone https://github.com/sfc-gh-ooral/sfguide-real-time-payments-lakehouse.git
cd sfguide-real-time-payments-lakehouse
npm ci
npm run dev
```

Open http://localhost:3000. With no Snowflake connection the app runs on the bundled capture
(`lib/mock/sample.json`) and replays the last 45 recorded minutes on the monitor. Agent answers and
the Alert run are labeled **Sample AI response** and **Sample run**.

## Live mode: deploy to your account

1. **Create the objects.** Open `sql/setup.sql` in a Snowsight worksheet and run it top to bottom as
   `ACCOUNTADMIN` (about 40 seconds). It backfills 24 hours of history with four planted stories,
   so the screens have data before you stream anything. It grants the new role to your user.
2. **Set up key-pair auth** for your user (steps in `.env.example`), then copy `.env.example` to
   `.env.local` and fill in `SNOWFLAKE_ACCOUNT`, `SNOWFLAKE_USERNAME` and `SNOWFLAKE_PRIVATE_KEY_PATH`.
3. **Start the app:** `npm run dev`. The header switch shows **Live**.
4. **Stream events** in a second terminal, with the same three variables exported:

   ```bash
   python -m venv .venv && . .venv/bin/activate && pip install -r requirements.txt
   python scripts/stream_events.py --seconds 900 --inject outage --inject-after 300
   ```

   This streams 3 events per second for 15 minutes and, after 5 minutes, makes the wallet processor
   decline about 40% of authorizations. Watch the wallet tile turn red on the monitor within about a
   minute, then press **Run alert now** on Incidents (or wait up to 5 minutes for the schedule).
5. **Clean up** when you're done: stop the generator and run `sql/cleanup.sql` as `ACCOUNTADMIN`.

To refresh the bundled sample from your own run: `node scripts/capture-sample.mjs http://localhost:3000`.
To rebuild the hosted example: `npm run build:example` (writes `docs/try/`).

## Objects created

All in database `RTP_LAKEHOUSE`, owned by role `RTP_LAKEHOUSE_ROLE`.

| Object | Name | Purpose |
|---|---|---|
| Role | `RTP_LAKEHOUSE_ROLE` | Least-privilege role: owns the database and warehouse; granted `EXECUTE ALERT`, `EXECUTE MANAGED ALERT` and `SNOWFLAKE.CORTEX_USER` |
| Warehouse | `RTP_LAKEHOUSE_WH` | XSMALL, auto-suspend 60 s; Dynamic Table refreshes, app queries, agent SQL |
| Iceberg table | `RAW.PAYMENT_EVENTS` | Snowflake-managed Apache Iceberg (v2), Snowflake storage (`EXTERNAL_VOLUME = 'SNOWFLAKE_MANAGED'`) |
| Pipe | `RAW.PAYMENT_EVENTS_PIPE` | Snowpipe Streaming (high-performance architecture) entry point with column mapping |
| Tables | `RAW.MERCHANTS`, `RAW.RAILS`, `RAW.ERROR_CODES`, `RAW.CHANGE_LOG`, `RAW.CONFIG` | Reference data and the setup clock |
| Dynamic Tables | `APP.RAIL_MINUTE`, `APP.MERCHANT_MINUTE`, `APP.RETURN_CODE_HOUR` | Incremental, 1-minute target lag |
| Views | `APP.CLOCK`, `APP.BREACH_WINDOWS`, `APP.BREACH_EPISODES`, `APP.EPISODE_MERCHANTS`, `APP.MERCHANT_ACTIVITY`, `APP.INCIDENTS_V` | Detectors and app reads |
| Tables | `APP.THRESHOLDS`, `APP.INCIDENTS` | Rule thresholds; incidents |
| Procedure | `APP.OPEN_INCIDENTS` | Opens or extends incidents from breach episodes |
| Alert | `APP.PAYMENT_BREACH_ALERT` | Serverless, every 5 minutes |
| Semantic view | `APP.PAYMENTS_SV` | Merchant activity for Cortex Analyst |
| Agent | `APP.PAYMENTS_AGENT` | Cortex Agent for the Ask screen |

## Expected cost and time

Measured on an XSMALL warehouse in December 2026 (your numbers will vary):

| Step | Time | Cost |
|---|---|---|
| `sql/setup.sql` | 33–48 s across five runs | well under 0.05 credits of warehouse time |
| Streaming at 3 events per second | as long as you run it | about **0.6–0.7 credits per hour**: the Dynamic Tables refresh every minute, so the warehouse stays awake while new rows arrive (0.69 credits in our ~1-hour session). Snowpipe Streaming adds a small per-GB ingest charge |
| Dynamic Tables with no new rows | n/a | close to zero: refreshes are skipped when the Iceberg table hasn't changed |
| Alert, every 5 minutes (serverless) | 10–12 s per manual run | 0.045 credits over our session |
| Cortex Agent question | 13–25 s | about 0.16 credits per question (0.48 for three, from `CORTEX_AGENT_USAGE_HISTORY`) |
| `sql/cleanup.sql` | a few seconds | none |

Stop the generator and run cleanup, or suspend the Alert, when you're done.

## Known limitations

- **Ingest latency is measured at read time.** In a pipe, time functions are evaluated when the
  pipe compiles, not per row, and Iceberg tables don't support row timestamps, so the app shows
  "newest streamed event N seconds ago" (now minus the producer's `EVENT_TS`), not per-row commit latency.
- **Backfilled history is inserted, not streamed.** Setup writes the 24-hour history with
  `INSERT` so the screens have data immediately; only events from `scripts/stream_events.py` go
  through Snowpipe Streaming. The `SOURCE` column tells them apart.
- **Detectors are fixed thresholds** in `APP.THRESHOLDS`, not learned baselines. The small-ticket
  rule counts per merchant, so very high streaming rates raise every merchant's count; the default
  generator rate matches the backfill.
- **Incidents aren't closed or assigned.** The app opens and extends them; triage workflow is out of scope.
- **Other engines.** The table is readable by Iceberg engines through Snowflake as the catalog, but
  this pack doesn't configure or test an external engine.
- **Interactive Tables and Openflow are not used.** The monitor reads Dynamic Tables on a standard
  warehouse, and ingestion uses the Snowpipe Streaming SDK directly.
- Sample mode replays the captured run; its times are from that run, not the present.

## Customize with Cortex Code

- "Point the stream at my Kafka topic and map my payment schema onto `RAW.PAYMENT_EVENTS`. Show me the pipe's column mapping before you change anything."
- "Set alert thresholds per rail in `APP.THRESHOLDS` from my last 30 days of `RAIL_MINUTE`, and explain the trade-off between missed breaches and noise."
- "Show which other engines can read `RAW.PAYMENT_EVENTS` through Snowflake's Iceberg catalog and write the connection steps for Spark, without changing any objects."

For the full walkthrough, see [BUILD-GUIDE.md](BUILD-GUIDE.md).

## How it works

- A Python producer streams events through `PAYMENT_EVENTS_PIPE` into a Snowflake-managed Iceberg table.
- Three Dynamic Tables roll events up per minute (and per hour for returns) with a 1-minute target lag.
- Views turn the rollups into breached windows and episodes; a serverless Alert opens incidents through `OPEN_INCIDENTS`.
- The app reads the Dynamic Tables and metadata; a Cortex Agent answers questions through the `PAYMENTS_SV` semantic view.
- Details, KPI formulas and the adaptation plan: [BUILD-GUIDE.md](BUILD-GUIDE.md). Data and stories: [data/README.md](data/README.md).

## License and disclaimer

Apache 2.0 (see [LICENSE](LICENSE)). This is an illustrative example provided as-is. It is not an
official Snowflake product and is not supported by Snowflake Support. All data is synthetic.

Owner: Oz Oral · Last reviewed: December 2026

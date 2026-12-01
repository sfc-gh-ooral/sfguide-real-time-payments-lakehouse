-- Real-Time Payments Lakehouse: setup
-- Run top to bottom in a Snowsight worksheet as ACCOUNTADMIN (about 2 minutes on an XSMALL warehouse).
-- Creates one database, one XSMALL warehouse and one least-privilege role. Synthetic data only.
--
-- What runs after setup, and what it costs:
--   * Three Dynamic Tables with TARGET_LAG = '1 minute'. A refresh only uses the warehouse when the
--     Iceberg table has new rows, so they cost almost nothing while nothing streams.
--   * One serverless Alert, checked every 5 minutes (a few cents a day). Suspend it with
--     ALTER ALERT RTP_LAKEHOUSE.APP.PAYMENT_BREACH_ALERT SUSPEND; or run sql/cleanup.sql.
--   * Cortex Agent questions bill per call (about 0.1 credits each on this data).

-- --------------------------------------------------------------------------
-- 1. Role, warehouse, database
-- --------------------------------------------------------------------------
USE ROLE ACCOUNTADMIN;

CREATE ROLE IF NOT EXISTS RTP_LAKEHOUSE_ROLE COMMENT = 'Real-Time Payments Lakehouse example';
SET MY_USER = CURRENT_USER();
GRANT ROLE RTP_LAKEHOUSE_ROLE TO USER IDENTIFIER($MY_USER);
GRANT ROLE RTP_LAKEHOUSE_ROLE TO ROLE SYSADMIN;

CREATE WAREHOUSE IF NOT EXISTS RTP_LAKEHOUSE_WH
  WAREHOUSE_SIZE = XSMALL AUTO_SUSPEND = 60 AUTO_RESUME = TRUE INITIALLY_SUSPENDED = TRUE
  COMMENT = 'Real-Time Payments Lakehouse example';
GRANT OWNERSHIP ON WAREHOUSE RTP_LAKEHOUSE_WH TO ROLE RTP_LAKEHOUSE_ROLE COPY CURRENT GRANTS;

CREATE DATABASE IF NOT EXISTS RTP_LAKEHOUSE COMMENT = 'Real-Time Payments Lakehouse example (synthetic data)';
GRANT OWNERSHIP ON DATABASE RTP_LAKEHOUSE TO ROLE RTP_LAKEHOUSE_ROLE COPY CURRENT GRANTS;

-- Alerts (serverless) and Cortex AI
GRANT EXECUTE ALERT ON ACCOUNT TO ROLE RTP_LAKEHOUSE_ROLE;
GRANT EXECUTE MANAGED ALERT ON ACCOUNT TO ROLE RTP_LAKEHOUSE_ROLE;
GRANT DATABASE ROLE SNOWFLAKE.CORTEX_USER TO ROLE RTP_LAKEHOUSE_ROLE;

USE ROLE RTP_LAKEHOUSE_ROLE;
USE WAREHOUSE RTP_LAKEHOUSE_WH;
USE DATABASE RTP_LAKEHOUSE;
CREATE SCHEMA IF NOT EXISTS RAW COMMENT = 'Streamed payment events (Iceberg) and reference tables';
CREATE SCHEMA IF NOT EXISTS APP COMMENT = 'Dynamic Tables, detectors, incidents, semantic view and agent';
USE SCHEMA RAW;

-- --------------------------------------------------------------------------
-- 2. Clock. "Now" for the backfill is the minute setup ran; the planted stories sit at fixed
--    offsets before it, so every run produces the same numbers (only the clock times differ).
-- --------------------------------------------------------------------------
CREATE OR REPLACE TABLE CONFIG AS
SELECT DATE_TRUNC('minute', SYSDATE()) AS ANCHOR_TS, 'UTC' AS TIMEZONE;

-- --------------------------------------------------------------------------
-- 3. Reference tables
-- --------------------------------------------------------------------------
CREATE OR REPLACE TABLE RAILS (RAIL STRING, RAIL_NAME STRING, DESCRIPTION STRING, SHARE FLOAT, POSITION INT) AS
SELECT * FROM VALUES
  ('CARD',    'Card',            'Card authorizations, clearing and settlement through the card processor', 0.45, 1),
  ('INSTANT', 'Instant credit',  'Real-time account-to-account credit transfers, settled in seconds',        0.20, 2),
  ('ACH',     'ACH batch',       'Batch bank transfers with next-day settlement and returns',                0.15, 3),
  ('WALLET',  'Digital wallet',  'Tokenized wallet payments routed through a wallet processor',             0.15, 4),
  ('WIRE',    'Wire',            'High-value wire transfers',                                               0.05, 5);

CREATE OR REPLACE TABLE ERROR_CODES (ERROR_CODE STRING, KIND STRING, DESCRIPTION STRING) AS
SELECT * FROM VALUES
  ('D05', 'DECLINE', 'Do not honor'),
  ('D51', 'DECLINE', 'Insufficient funds'),
  ('D54', 'DECLINE', 'Expired card or token'),
  ('D61', 'DECLINE', 'Exceeds amount limit'),
  ('P91', 'DECLINE', 'Processor unavailable'),
  ('T01', 'FAILURE', 'Timed out waiting for the processor'),
  ('AC01', 'RETURN', 'Incorrect account number'),
  ('AC04', 'RETURN', 'Closed account'),
  ('AM04', 'RETURN', 'Insufficient funds at debit'),
  ('AG01', 'RETURN', 'Transaction forbidden on this account'),
  ('MS03', 'RETURN', 'Reason not specified'),
  ('FF01', 'RETURN', 'Invalid file format');

-- 40 fictional merchants (coined names, not real firms)
CREATE OR REPLACE TABLE MERCHANTS (MERCHANT_ID STRING, MERCHANT_NAME STRING, CATEGORY STRING, CITY STRING) AS
SELECT * FROM VALUES
  ('M001','Brindlecove Outfitters','Apparel','Columbus'),      ('M002','Vantorel Market','Grocery','Denver'),
  ('M003','Hollowmere Pharmacy','Health','Raleigh'),          ('M004','Corvanta Fuel','Fuel','Tulsa'),
  ('M005','Pelluric Electronics','Electronics','San Jose'),   ('M006','Ashgrove Bistro','Restaurants','Portland'),
  ('M007','Thistledown Books','Books','Madison'),             ('M008','Marrowind Travel','Travel','Orlando'),
  ('M009','Quenbury Hardware','Home improvement','Boise'),    ('M010','Lindqvara Home','Home goods','Minneapolis'),
  ('M011','Oxbrel Utilities','Utilities','Phoenix'),          ('M012','Salvenne Insurance Billing','Insurance','Hartford'),
  ('M013','Draymoor Auto Parts','Automotive','Detroit'),      ('M014','Feldspire Fitness','Fitness','Austin'),
  ('M015','Wrenhallow Pets','Pets','Nashville'),              ('M016','Tamberlo Toys','Toys','Cleveland'),
  ('M017','Quillmarsh Digital','Digital goods','Seattle'),    ('M018','Gorsefield Grocers','Grocery','Omaha'),
  ('M019','Ombrevale Cinema','Entertainment','Atlanta'),      ('M020','Rusklin Rideshare','Transport','Chicago'),
  ('M021','Calderwyn Rent','Rent','Charlotte'),               ('M022','Mistrel Beauty','Beauty','Miami'),
  ('M023','Harrowgate Payroll','Payroll','Dallas'),           ('M024','Velloran Telecom','Telecom','Kansas City'),
  ('M025','Bracken Lane Cafe','Restaurants','Richmond'),      ('M026','Sorrelwick Florist','Gifts','Providence'),
  ('M027','Ivelmont Tuition','Education','Ann Arbor'),        ('M028','Kettering Vale Clinic','Health','Pittsburgh'),
  ('M029','Norvessa Streaming','Digital goods','Los Angeles'),('M030','Pinebrook Lumber','Home improvement','Spokane'),
  ('M031','Ardenfell Jewelers','Jewelry','Baltimore'),        ('M032','Cobblestow Bakery','Restaurants','Boston'),
  ('M033','Myrtlehaven Hotels','Travel','Savannah'),          ('M034','Glenvarra Sports','Sporting goods','Salt Lake City'),
  ('M035','Tessaline Fashion','Apparel','New York'),          ('M036','Burnhollow Garden','Home goods','Albany'),
  ('M037','Elmscar Freight','Logistics','Memphis'),           ('M038','Ravelin Games','Digital goods','San Diego'),
  ('M039','Westmarra Charity','Nonprofit','Milwaukee'),       ('M040','Fernlowe Furniture','Home goods','Louisville');

-- Changes deployed during the day (story 4 starts right after the payee check change)
CREATE OR REPLACE TABLE CHANGE_LOG AS
SELECT DATEADD(minute, -360, ANCHOR_TS) AS CHANGED_AT, 'ACH' AS RAIL,
       'Payee account validation rule v2 deployed to outbound ACH' AS CHANGE_NOTE FROM CONFIG
UNION ALL
SELECT DATEADD(minute, -900, ANCHOR_TS), 'CARD', 'Card processor certificate rotated (no customer impact expected)' FROM CONFIG;

-- --------------------------------------------------------------------------
-- 4. The lakehouse table: a Snowflake-managed Apache Iceberg table in Snowflake storage.
--    No external volume is needed; other engines read it through the Iceberg catalog.
-- --------------------------------------------------------------------------
CREATE OR REPLACE ICEBERG TABLE PAYMENT_EVENTS (
  EVENT_ID     STRING,
  EVENT_TS     TIMESTAMP_NTZ(6),
  EVENT_TYPE   STRING,          -- AUTHORIZATION, CLEARING, SETTLEMENT, RETURN
  RAIL         STRING,
  MERCHANT_ID  STRING,
  AMOUNT       NUMBER(12,2),
  CURRENCY     STRING,
  STATUS       STRING,          -- APPROVED, DECLINED, FAILED, CLEARED, SETTLED, RETURNED
  ERROR_CODE   STRING,
  LATENCY_MS   NUMBER(10,0),
  SOURCE       STRING           -- BACKFILL (setup) or STREAM (scripts/stream_events.py)
)
  CATALOG = 'SNOWFLAKE'
  EXTERNAL_VOLUME = 'SNOWFLAKE_MANAGED'
  COMMENT = 'Payment events: streamed with Snowpipe Streaming, stored as Apache Iceberg';

-- Snowpipe Streaming (high-performance architecture) writes through this pipe. Time functions in a
-- pipe are evaluated when the pipe compiles, not per row, and Iceberg tables don't support row
-- timestamps, so ingest freshness is measured at read time from EVENT_TS (stamped by the producer).
CREATE OR REPLACE PIPE PAYMENT_EVENTS_PIPE
  COMMENT = 'Snowpipe Streaming entry point for scripts/stream_events.py'
AS COPY INTO PAYMENT_EVENTS (EVENT_ID, EVENT_TS, EVENT_TYPE, RAIL, MERCHANT_ID, AMOUNT, CURRENCY, STATUS, ERROR_CODE, LATENCY_MS, SOURCE)
FROM (
  SELECT $1:event_id::STRING, $1:event_ts::TIMESTAMP_NTZ(6), $1:event_type::STRING, $1:rail::STRING,
         $1:merchant_id::STRING, $1:amount::NUMBER(12,2), $1:currency::STRING, $1:status::STRING,
         $1:error_code::STRING, $1:latency_ms::NUMBER(10,0), 'STREAM'
  FROM TABLE(DATA_SOURCE(TYPE => 'STREAMING'))
);

-- --------------------------------------------------------------------------
-- 5. Backfill: 24 hours of history (about 260,000 events) with four planted stories.
--    Deterministic: every random draw is a HASH of the row number, so re-runs give the same rows.
-- --------------------------------------------------------------------------
INSERT INTO PAYMENT_EVENTS
WITH base AS (
  SELECT ROW_NUMBER() OVER (ORDER BY SEQ8()) AS n FROM TABLE(GENERATOR(ROWCOUNT => 259200))
),
draws AS (
  SELECT n,
    (n - 0.5) / 259200 AS u,                                    -- position in the day, 0..1
    ABS(HASH(n, 'rail')) % 10000 / 10000 AS r_rail,
    ABS(HASH(n, 'type')) % 10000 / 10000 AS r_type,
    ABS(HASH(n, 'stat')) % 10000 / 10000 AS r_stat,
    ABS(HASH(n, 'code')) % 10000 / 10000 AS r_code,
    ABS(HASH(n, 'amt'))  % 10000 / 10000 AS r_amt,
    ABS(HASH(n, 'lat'))  % 10000 / 10000 AS r_lat,
    ABS(HASH(n, 'mer'))  % 40 + 1        AS m,
    ABS(HASH(n, 'jit'))  % 1000 / 1000   AS r_jit
  FROM base
),
shaped AS (
  SELECT d.*, c.ANCHOR_TS,
    -- mild daily rhythm: busier mid-day, quieter overnight
    DATEADD(millisecond, ((u - 0.06 * SIN(2 * PI() * u) / (2 * PI())) * 86400000 - 86400000 + r_jit * 300)::INT, c.ANCHOR_TS) AS ts,
    CASE WHEN r_rail < 0.45 THEN 'CARD' WHEN r_rail < 0.65 THEN 'INSTANT' WHEN r_rail < 0.80 THEN 'ACH'
         WHEN r_rail < 0.95 THEN 'WALLET' ELSE 'WIRE' END AS rail
  FROM draws d, CONFIG c
),
typed AS (
  SELECT s.*,
    DATEDIFF(second, ts, ANCHOR_TS) / 60 AS min_before,
    CASE rail
      WHEN 'CARD'    THEN CASE WHEN r_type < 0.72 THEN 'AUTHORIZATION' WHEN r_type < 0.87 THEN 'CLEARING' WHEN r_type < 0.997 THEN 'SETTLEMENT' ELSE 'RETURN' END
      WHEN 'WALLET'  THEN CASE WHEN r_type < 0.72 THEN 'AUTHORIZATION' WHEN r_type < 0.87 THEN 'CLEARING' WHEN r_type < 0.997 THEN 'SETTLEMENT' ELSE 'RETURN' END
      WHEN 'INSTANT' THEN CASE WHEN r_type < 0.52 THEN 'AUTHORIZATION' WHEN r_type < 0.995 THEN 'SETTLEMENT' ELSE 'RETURN' END
      WHEN 'ACH'     THEN CASE WHEN r_type < 0.45 THEN 'AUTHORIZATION' WHEN r_type < 0.995 THEN 'SETTLEMENT' ELSE 'RETURN' END
      ELSE                CASE WHEN r_type < 0.50 THEN 'AUTHORIZATION' ELSE 'SETTLEMENT' END
    END AS event_type
  FROM shaped s
),
flagged AS (
  SELECT t.*,
    -- Story 1: wallet processor outage, 45 to 25 minutes before now
    (rail = 'WALLET' AND event_type = 'AUTHORIZATION' AND min_before BETWEEN 25 AND 45) AS outage,
    -- Story 3: instant-credit settlement latency creeps up through the day
    1 + 3.5 * u * u AS creep
  FROM typed t
)
SELECT
  'EV' || LPAD(n, 7, '0') AS EVENT_ID,
  ts AS EVENT_TS,
  event_type AS EVENT_TYPE,
  rail AS RAIL,
  'M' || LPAD(m, 3, '0') AS MERCHANT_ID,
  ROUND(CASE rail WHEN 'WIRE' THEN 2500 + 47500 * POWER(r_amt, 2) WHEN 'ACH' THEN 20 + 1980 * POWER(r_amt, 3)
                  ELSE 1 + 499 * POWER(r_amt, 3) END, 2) AS AMOUNT,
  'USD' AS CURRENCY,
  CASE
    WHEN event_type = 'AUTHORIZATION' AND outage AND r_stat < 0.38 THEN 'DECLINED'
    WHEN event_type = 'AUTHORIZATION' AND r_stat < 0.035 THEN 'DECLINED'
    WHEN event_type = 'AUTHORIZATION' AND r_stat < 0.040 THEN 'FAILED'
    WHEN event_type = 'AUTHORIZATION' THEN 'APPROVED'
    WHEN event_type = 'CLEARING' THEN 'CLEARED'
    WHEN event_type = 'SETTLEMENT' THEN 'SETTLED'
    ELSE 'RETURNED'
  END AS STATUS,
  CASE
    WHEN event_type = 'AUTHORIZATION' AND outage AND r_stat < 0.38 THEN IFF(r_code < 0.85, 'P91', 'D05')
    WHEN event_type = 'AUTHORIZATION' AND r_stat < 0.035 THEN GET(ARRAY_CONSTRUCT('D05','D51','D54','D61'), FLOOR(r_code * 4)::INT)::STRING
    WHEN event_type = 'AUTHORIZATION' AND r_stat < 0.040 THEN 'T01'
    WHEN event_type = 'RETURN' THEN GET(ARRAY_CONSTRUCT('AC01','AC04','AM04','AG01','MS03','FF01'), FLOOR(r_code * 6)::INT)::STRING
  END AS ERROR_CODE,
  ROUND(CASE
    WHEN event_type = 'AUTHORIZATION' AND outage THEN 1800 + 2600 * r_lat
    WHEN event_type = 'AUTHORIZATION' THEN IFF(rail IN ('CARD','WALLET'), 140 + 380 * r_lat, 220 + 600 * r_lat)
    WHEN event_type = 'SETTLEMENT' AND rail = 'INSTANT' THEN (1500 + 2000 * r_lat) * creep
    WHEN event_type = 'SETTLEMENT' AND rail = 'WALLET' THEN 1800 + 2400 * r_lat
    WHEN event_type = 'SETTLEMENT' THEN 2500 + 4000 * r_lat
    ELSE 300 + 900 * r_lat
  END) AS LATENCY_MS,
  'BACKFILL' AS SOURCE
FROM flagged

UNION ALL
-- Story 2: Quillmarsh Digital (M017) gets a burst of 900 tiny card authorizations, 190 to 170 minutes
-- before now (a card-testing pattern: $0.50 to $2.99, about a fifth declined)
SELECT
  'EB' || LPAD(k, 7, '0'),
  DATEADD(millisecond, (-190 * 60000 + k * (1200000 / 900))::INT, c.ANCHOR_TS),
  'AUTHORIZATION', 'CARD', 'M017',
  ROUND(0.50 + 2.49 * (ABS(HASH(k, 'bamt')) % 1000 / 1000), 2), 'USD',
  IFF(ABS(HASH(k, 'bst')) % 100 < 20, 'DECLINED', 'APPROVED'),
  IFF(ABS(HASH(k, 'bst')) % 100 < 20, GET(ARRAY_CONSTRUCT('D05','D54','D51'), (ABS(HASH(k, 'bcd')) % 3)::INT)::STRING, NULL),
  ROUND(150 + 300 * (ABS(HASH(k, 'blat')) % 1000 / 1000)),
  'BACKFILL'
FROM (SELECT ROW_NUMBER() OVER (ORDER BY SEQ8()) AS k FROM TABLE(GENERATOR(ROWCOUNT => 900))), CONFIG c

UNION ALL
-- Story 4: after the payee validation change (6 hours before now), ACH returns with AC01
-- (incorrect account number) jump: 210 extra returns spread over the last 6 hours
SELECT
  'ER' || LPAD(k, 7, '0'),
  DATEADD(millisecond, (-358 * 60000 + k * (21300000 / 210))::INT, c.ANCHOR_TS),
  'RETURN', 'ACH', 'M' || LPAD(GET(ARRAY_CONSTRUCT(21, 23, 11, 12, 27, 21, 23, 39), (ABS(HASH(k, 'rm')) % 8)::INT)::INT, 3, '0'),
  ROUND(40 + 1900 * POWER(ABS(HASH(k, 'ramt')) % 1000 / 1000, 2), 2), 'USD', 'RETURNED', 'AC01',
  ROUND(400 + 800 * (ABS(HASH(k, 'rlat')) % 1000 / 1000)),
  'BACKFILL'
FROM (SELECT ROW_NUMBER() OVER (ORDER BY SEQ8()) AS k FROM TABLE(GENERATOR(ROWCOUNT => 210))), CONFIG c;

-- --------------------------------------------------------------------------
-- 6. Dynamic Tables (1-minute target lag, incremental) over the Iceberg table
-- --------------------------------------------------------------------------
USE SCHEMA APP;

CREATE OR REPLACE DYNAMIC TABLE RAIL_MINUTE
  TARGET_LAG = '1 minute' WAREHOUSE = RTP_LAKEHOUSE_WH REFRESH_MODE = INCREMENTAL
  COMMENT = 'Events, approvals, declines, failures, returns and latency per rail per minute'
AS SELECT
  DATE_TRUNC('minute', EVENT_TS) AS MINUTE_TS, RAIL,
  COUNT(*) AS EVENTS,
  COUNT_IF(EVENT_TYPE = 'AUTHORIZATION') AS AUTHS,
  COUNT_IF(STATUS = 'APPROVED') AS APPROVED,
  COUNT_IF(STATUS = 'DECLINED') AS DECLINED,
  COUNT_IF(STATUS = 'FAILED') AS FAILED,
  COUNT_IF(EVENT_TYPE = 'SETTLEMENT') AS SETTLEMENTS,
  COUNT_IF(EVENT_TYPE = 'RETURN') AS RETURNS,
  SUM(IFF(EVENT_TYPE = 'AUTHORIZATION', LATENCY_MS, 0)) AS AUTH_LATENCY_SUM,
  MAX(IFF(EVENT_TYPE = 'AUTHORIZATION', LATENCY_MS, NULL)) AS AUTH_LATENCY_MAX,
  SUM(IFF(EVENT_TYPE = 'SETTLEMENT', LATENCY_MS, 0)) AS SETTLE_LATENCY_SUM,
  SUM(AMOUNT) AS AMOUNT,
  COUNT_IF(SOURCE = 'STREAM') AS STREAMED
FROM RTP_LAKEHOUSE.RAW.PAYMENT_EVENTS
GROUP BY 1, 2;

CREATE OR REPLACE DYNAMIC TABLE MERCHANT_MINUTE
  TARGET_LAG = '1 minute' WAREHOUSE = RTP_LAKEHOUSE_WH REFRESH_MODE = INCREMENTAL
  COMMENT = 'Authorizations, declines and small-ticket authorizations per merchant per rail per minute'
AS SELECT
  DATE_TRUNC('minute', EVENT_TS) AS MINUTE_TS, MERCHANT_ID, RAIL,
  COUNT_IF(EVENT_TYPE = 'AUTHORIZATION') AS AUTHS,
  COUNT_IF(STATUS = 'DECLINED') AS DECLINED,
  COUNT_IF(STATUS = 'FAILED') AS FAILED,
  COUNT_IF(EVENT_TYPE = 'AUTHORIZATION' AND AMOUNT < 5) AS SMALL_AUTHS,
  COUNT_IF(EVENT_TYPE = 'RETURN') AS RETURNS,
  SUM(IFF(EVENT_TYPE = 'AUTHORIZATION', AMOUNT, 0)) AS AUTH_AMOUNT
FROM RTP_LAKEHOUSE.RAW.PAYMENT_EVENTS
GROUP BY 1, 2, 3;

CREATE OR REPLACE DYNAMIC TABLE RETURN_CODE_HOUR
  TARGET_LAG = '1 minute' WAREHOUSE = RTP_LAKEHOUSE_WH REFRESH_MODE = INCREMENTAL
  COMMENT = 'Returns per rail, error code and merchant per hour'
AS SELECT
  DATE_TRUNC('hour', EVENT_TS) AS HOUR_TS, RAIL, ERROR_CODE, MERCHANT_ID,
  COUNT(*) AS RETURNS, SUM(AMOUNT) AS AMOUNT
FROM RTP_LAKEHOUSE.RAW.PAYMENT_EVENTS
WHERE EVENT_TYPE = 'RETURN'
GROUP BY 1, 2, 3, 4;

-- "Now" for every screen: the later of the backfill anchor and the newest event
CREATE OR REPLACE VIEW CLOCK AS
SELECT GREATEST(c.ANCHOR_TS, COALESCE((SELECT MAX(MINUTE_TS) FROM RAIL_MINUTE), c.ANCHOR_TS)) AS NOW_TS, c.ANCHOR_TS
FROM RTP_LAKEHOUSE.RAW.CONFIG c;

-- --------------------------------------------------------------------------
-- 7. Detectors: one row per breached window. Thresholds live in one table so you can tune them.
-- --------------------------------------------------------------------------
CREATE OR REPLACE TABLE THRESHOLDS (RULE_ID STRING, RULE_NAME STRING, WINDOW_MIN INT, THRESHOLD FLOAT, MIN_VOLUME INT, UNIT STRING, DESCRIPTION STRING, POSITION INT) AS
SELECT * FROM VALUES
  ('DECLINE_SPIKE',  'Decline rate spike',      5,  0.15, 50, 'decline rate', 'Authorization decline rate on a rail in a 5-minute window, with at least 50 authorizations', 1),
  ('SMALL_AUTH_BURST','Small-ticket burst',    10,  60,    0, 'authorizations under $5', 'Authorizations under $5 at one merchant in a 10-minute window', 2),
  ('SETTLE_LATENCY', 'Settlement latency',     30,  8000, 50, 'ms average', 'Average settlement latency on a rail in a 30-minute window, with at least 50 settlements', 3),
  ('RETURN_SPIKE',   'Return code spike',      60,  15,    0, 'returns', 'Returns with one error code on a rail in an hour', 4);

CREATE OR REPLACE VIEW BREACH_WINDOWS AS
WITH t AS (SELECT * FROM THRESHOLDS)
SELECT 'DECLINE_SPIKE' AS RULE_ID, RAIL AS SUBJECT, w AS WINDOW_START, DATEADD(minute, 5, w) AS WINDOW_END,
       SUM(DECLINED) / NULLIF(SUM(AUTHS), 0) AS METRIC, SUM(AUTHS) AS VOLUME
FROM (SELECT TIME_SLICE(MINUTE_TS, 5, 'MINUTE') AS w, * FROM RAIL_MINUTE)
GROUP BY RAIL, w
HAVING SUM(AUTHS) >= (SELECT MIN_VOLUME FROM t WHERE RULE_ID = 'DECLINE_SPIKE')
   AND SUM(DECLINED) / NULLIF(SUM(AUTHS), 0) >= (SELECT THRESHOLD FROM t WHERE RULE_ID = 'DECLINE_SPIKE')
UNION ALL
SELECT 'SMALL_AUTH_BURST', MERCHANT_ID, w, DATEADD(minute, 10, w), SUM(SMALL_AUTHS), SUM(AUTHS)
FROM (SELECT TIME_SLICE(MINUTE_TS, 10, 'MINUTE') AS w, * FROM MERCHANT_MINUTE)
GROUP BY MERCHANT_ID, w
HAVING SUM(SMALL_AUTHS) >= (SELECT THRESHOLD FROM t WHERE RULE_ID = 'SMALL_AUTH_BURST')
UNION ALL
SELECT 'SETTLE_LATENCY', RAIL, w, DATEADD(minute, 30, w), SUM(SETTLE_LATENCY_SUM) / NULLIF(SUM(SETTLEMENTS), 0), SUM(SETTLEMENTS)
FROM (SELECT TIME_SLICE(MINUTE_TS, 30, 'MINUTE') AS w, * FROM RAIL_MINUTE)
GROUP BY RAIL, w
HAVING SUM(SETTLEMENTS) >= (SELECT MIN_VOLUME FROM t WHERE RULE_ID = 'SETTLE_LATENCY')
   AND SUM(SETTLE_LATENCY_SUM) / NULLIF(SUM(SETTLEMENTS), 0) >= (SELECT THRESHOLD FROM t WHERE RULE_ID = 'SETTLE_LATENCY')
UNION ALL
SELECT 'RETURN_SPIKE', RAIL || ':' || ERROR_CODE, HOUR_TS, DATEADD(hour, 1, HOUR_TS), SUM(RETURNS), SUM(RETURNS)
FROM RETURN_CODE_HOUR
GROUP BY RAIL, ERROR_CODE, HOUR_TS
HAVING SUM(RETURNS) >= (SELECT THRESHOLD FROM t WHERE RULE_ID = 'RETURN_SPIKE');

-- Back-to-back breached windows on the same subject form one episode (gaps and islands)
CREATE OR REPLACE VIEW BREACH_EPISODES AS
WITH b AS (
  SELECT *, IFF(LAG(WINDOW_END) OVER (PARTITION BY RULE_ID, SUBJECT ORDER BY WINDOW_START) = WINDOW_START, 0, 1) AS NEW_EP
  FROM BREACH_WINDOWS
), g AS (
  SELECT *, SUM(NEW_EP) OVER (PARTITION BY RULE_ID, SUBJECT ORDER BY WINDOW_START) AS EP FROM b
)
SELECT RULE_ID, SUBJECT, MIN(WINDOW_START) AS WINDOW_START, MAX(WINDOW_END) AS WINDOW_END,
       MAX(METRIC) AS PEAK_METRIC, SUM(VOLUME) AS VOLUME, COUNT(*) AS WINDOWS
FROM g GROUP BY RULE_ID, SUBJECT, EP;

-- The five merchants that contributed most to each episode
CREATE OR REPLACE VIEW EPISODE_MERCHANTS AS
WITH contrib AS (
  SELECT e.RULE_ID, e.SUBJECT, e.WINDOW_START, m.MERCHANT_ID, SUM(m.DECLINED) AS N
  FROM BREACH_EPISODES e JOIN MERCHANT_MINUTE m
    ON e.RULE_ID = 'DECLINE_SPIKE' AND m.RAIL = e.SUBJECT AND m.MINUTE_TS >= e.WINDOW_START AND m.MINUTE_TS < e.WINDOW_END
  GROUP BY 1, 2, 3, 4
  UNION ALL
  SELECT e.RULE_ID, e.SUBJECT, e.WINDOW_START, e.SUBJECT, 1 FROM BREACH_EPISODES e WHERE e.RULE_ID = 'SMALL_AUTH_BURST'
  UNION ALL
  SELECT e.RULE_ID, e.SUBJECT, e.WINDOW_START, r.MERCHANT_ID, SUM(r.RETURNS)
  FROM BREACH_EPISODES e JOIN RETURN_CODE_HOUR r
    ON e.RULE_ID = 'RETURN_SPIKE' AND r.RAIL || ':' || r.ERROR_CODE = e.SUBJECT AND r.HOUR_TS >= e.WINDOW_START AND r.HOUR_TS < e.WINDOW_END
  GROUP BY 1, 2, 3, 4
  UNION ALL
  SELECT e.RULE_ID, e.SUBJECT, e.WINDOW_START, p.MERCHANT_ID, COUNT(*)
  FROM BREACH_EPISODES e JOIN RTP_LAKEHOUSE.RAW.PAYMENT_EVENTS p
    ON e.RULE_ID = 'SETTLE_LATENCY' AND p.RAIL = e.SUBJECT AND p.EVENT_TYPE = 'SETTLEMENT' AND p.EVENT_TS >= e.WINDOW_START AND p.EVENT_TS < e.WINDOW_END
  GROUP BY 1, 2, 3, 4
)
SELECT RULE_ID, SUBJECT, WINDOW_START, ARRAY_AGG(MERCHANT_ID) WITHIN GROUP (ORDER BY N DESC, MERCHANT_ID) AS MERCHANTS
FROM (SELECT * FROM contrib QUALIFY ROW_NUMBER() OVER (PARTITION BY RULE_ID, SUBJECT, WINDOW_START ORDER BY N DESC, MERCHANT_ID) <= 5)
GROUP BY 1, 2, 3;

-- --------------------------------------------------------------------------
-- 8. Incidents, opened by the Alert through this procedure
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS INCIDENTS (
  INCIDENT_ID STRING, RULE_ID STRING, SUBJECT STRING, WINDOW_START TIMESTAMP_NTZ, WINDOW_END TIMESTAMP_NTZ,
  PEAK_METRIC FLOAT, VOLUME NUMBER, WINDOWS NUMBER, AFFECTED_MERCHANTS ARRAY,
  OPENED_AT TIMESTAMP_NTZ, OPENED_BY STRING, UPDATED_AT TIMESTAMP_NTZ
);
DELETE FROM INCIDENTS;

CREATE OR REPLACE PROCEDURE OPEN_INCIDENTS(OPENED_BY STRING)
RETURNS STRING
LANGUAGE SQL
EXECUTE AS OWNER
AS
$$
DECLARE
  before_n INT;
  after_n INT;
BEGIN
  SELECT COUNT(*) INTO :before_n FROM INCIDENTS;
  MERGE INTO INCIDENTS i
  USING (
    SELECT e.*, COALESCE(m.MERCHANTS, ARRAY_CONSTRUCT()) AS MERCHANTS
    FROM BREACH_EPISODES e
    LEFT JOIN EPISODE_MERCHANTS m ON m.RULE_ID = e.RULE_ID AND m.SUBJECT = e.SUBJECT AND m.WINDOW_START = e.WINDOW_START
  ) s
  ON i.RULE_ID = s.RULE_ID AND i.SUBJECT = s.SUBJECT AND i.WINDOW_START = s.WINDOW_START
  WHEN MATCHED AND (i.WINDOW_END <> s.WINDOW_END OR i.PEAK_METRIC <> s.PEAK_METRIC) THEN UPDATE SET
    WINDOW_END = s.WINDOW_END, PEAK_METRIC = s.PEAK_METRIC, VOLUME = s.VOLUME, WINDOWS = s.WINDOWS,
    AFFECTED_MERCHANTS = s.MERCHANTS, UPDATED_AT = SYSDATE()
  WHEN NOT MATCHED THEN INSERT (INCIDENT_ID, RULE_ID, SUBJECT, WINDOW_START, WINDOW_END, PEAK_METRIC, VOLUME, WINDOWS, AFFECTED_MERCHANTS, OPENED_AT, OPENED_BY, UPDATED_AT)
    VALUES ('INC-' || TO_VARCHAR(s.WINDOW_START, 'MMDD-HH24MI') || '-' || LEFT(s.RULE_ID, 3) || '-' || REPLACE(s.SUBJECT, ':', ''),
            s.RULE_ID, s.SUBJECT, s.WINDOW_START, s.WINDOW_END, s.PEAK_METRIC, s.VOLUME, s.WINDOWS, s.MERCHANTS, SYSDATE(), :OPENED_BY, SYSDATE());
  SELECT COUNT(*) INTO :after_n FROM INCIDENTS;
  RETURN (after_n - before_n) || ' new incident(s)';
END;
$$;

-- The Alert: every 5 minutes, open or extend incidents when any breach episode is new or has grown.
-- Serverless (no WAREHOUSE), so it bills only for the seconds it runs.
CREATE OR REPLACE ALERT PAYMENT_BREACH_ALERT
  SCHEDULE = '5 MINUTE'
  COMMENT = 'Opens incidents when a rail, merchant or return code breaches its threshold'
  IF (EXISTS (
    SELECT 1 FROM BREACH_EPISODES e
    LEFT JOIN INCIDENTS i ON i.RULE_ID = e.RULE_ID AND i.SUBJECT = e.SUBJECT AND i.WINDOW_START = e.WINDOW_START
    WHERE i.INCIDENT_ID IS NULL OR i.WINDOW_END <> e.WINDOW_END
  ))
  THEN CALL OPEN_INCIDENTS('ALERT');

-- --------------------------------------------------------------------------
-- 9. App views (read by the app and by the semantic view)
-- --------------------------------------------------------------------------
CREATE OR REPLACE VIEW MERCHANT_ACTIVITY AS
SELECT m.MINUTE_TS, m.MERCHANT_ID, r.MERCHANT_NAME, r.CATEGORY, m.RAIL, m.AUTHS, m.DECLINED, m.FAILED, m.SMALL_AUTHS,
       m.RETURNS, m.AUTH_AMOUNT,
       DATEDIFF(minute, m.MINUTE_TS, c.NOW_TS) AS MINUTES_AGO,
       IFF(DATEDIFF(minute, m.MINUTE_TS, c.NOW_TS) < 60, 'Yes', 'No') AS IN_LAST_HOUR
FROM MERCHANT_MINUTE m
JOIN RTP_LAKEHOUSE.RAW.MERCHANTS r ON r.MERCHANT_ID = m.MERCHANT_ID
CROSS JOIN CLOCK c;

CREATE OR REPLACE VIEW INCIDENTS_V AS
SELECT i.*, t.RULE_NAME, t.THRESHOLD, t.UNIT, t.DESCRIPTION AS RULE_DESCRIPTION,
       DATEDIFF(minute, i.WINDOW_START, i.WINDOW_END) AS DURATION_MIN
FROM INCIDENTS i JOIN THRESHOLDS t ON t.RULE_ID = i.RULE_ID;

-- --------------------------------------------------------------------------
-- 10. Semantic view and Cortex Agent for the Ask screen
-- --------------------------------------------------------------------------
CREATE OR REPLACE SEMANTIC VIEW PAYMENTS_SV
  TABLES (
    ACTIVITY AS RTP_LAKEHOUSE.APP.MERCHANT_ACTIVITY
      COMMENT = 'Authorizations, declines, failures and returns per merchant, rail and minute, from the streamed payment events'
  )
  DIMENSIONS (
    ACTIVITY.MERCHANT AS MERCHANT_NAME COMMENT = 'Merchant name (fictional)',
    ACTIVITY.MERCHANT_ID AS MERCHANT_ID COMMENT = 'Merchant identifier, M001 to M040',
    ACTIVITY.CATEGORY AS CATEGORY COMMENT = 'Merchant category, for example Digital goods or Grocery',
    ACTIVITY.RAIL AS RAIL COMMENT = 'Payment rail' SAMPLE_VALUES ('CARD', 'INSTANT', 'ACH', 'WALLET', 'WIRE'),
    ACTIVITY.MINUTE_TS AS MINUTE_TS COMMENT = 'Minute the events happened (UTC)',
    ACTIVITY.MINUTES_AGO AS MINUTES_AGO COMMENT = 'How many minutes before now the minute was; 0 is the current minute',
    ACTIVITY.IN_LAST_HOUR AS IN_LAST_HOUR COMMENT = 'Yes when the minute is within the last 60 minutes. Use this for "last hour" questions.' SAMPLE_VALUES ('Yes', 'No')
  )
  METRICS (
    ACTIVITY.AUTHORIZATIONS AS SUM(AUTHS) COMMENT = 'Number of authorization events',
    ACTIVITY.DECLINES AS SUM(DECLINED) COMMENT = 'Number of declined authorizations',
    ACTIVITY.FAILURES AS SUM(FAILED) COMMENT = 'Number of authorizations that failed (timeouts)',
    ACTIVITY.DECLINE_RATE AS SUM(DECLINED) / NULLIF(SUM(AUTHS), 0) COMMENT = 'Declines divided by authorizations',
    ACTIVITY.SMALL_AUTHORIZATIONS AS SUM(SMALL_AUTHS) COMMENT = 'Authorizations under $5 (a card-testing signal)',
    ACTIVITY.RETURNS AS SUM(RETURNS) COMMENT = 'Number of returned payments',
    ACTIVITY.AUTHORIZED_AMOUNT AS SUM(AUTH_AMOUNT) COMMENT = 'Total authorization amount in USD'
  )
  COMMENT = 'Synthetic real-time payment activity. "Last hour" means IN_LAST_HOUR = Yes.';

CREATE OR REPLACE AGENT PAYMENTS_AGENT
  COMMENT = 'Payments operations assistant over synthetic streamed payment events'
  FROM SPECIFICATION $$
  models:
    orchestration: auto
  orchestration:
    budget:
      seconds: 60
      tokens: 16000
  instructions:
    response: |
      You answer payments operations questions about merchants, rails, declines and returns.
      Always query the data before answering. Lead with the answer (names and numbers), then one or two
      sentences of context. For "last hour" filter on IN_LAST_HOUR = 'Yes'. The data is synthetic.
    orchestration: Use the Analyst tool for every data question.
    sample_questions:
      - question: Which merchants had the most declines in the last hour?
      - question: Which merchants had the most authorizations under $5 today?
  tools:
    - tool_spec:
        type: cortex_analyst_text_to_sql
        name: Analyst
        description: Per-minute payment activity by merchant and rail with declines, failures, returns and small-ticket authorizations
  tool_resources:
    Analyst:
      semantic_view: RTP_LAKEHOUSE.APP.PAYMENTS_SV
      execution_environment:
        type: warehouse
        warehouse: RTP_LAKEHOUSE_WH
  $$;

-- --------------------------------------------------------------------------
-- 11. First refresh, open the history's incidents, start the Alert
-- --------------------------------------------------------------------------
ALTER DYNAMIC TABLE RAIL_MINUTE REFRESH;
ALTER DYNAMIC TABLE MERCHANT_MINUTE REFRESH;
ALTER DYNAMIC TABLE RETURN_CODE_HOUR REFRESH;
CALL OPEN_INCIDENTS('SETUP');
ALTER ALERT PAYMENT_BREACH_ALERT RESUME;

SELECT RULE_ID, SUBJECT, WINDOW_START, WINDOW_END, ROUND(PEAK_METRIC, 3) AS PEAK, AFFECTED_MERCHANTS
FROM INCIDENTS ORDER BY WINDOW_START;

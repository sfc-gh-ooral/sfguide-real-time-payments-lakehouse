"""Streams synthetic payment events into RTP_LAKEHOUSE.RAW.PAYMENT_EVENTS (an Apache Iceberg table)
with Snowpipe Streaming (high-performance architecture), through PAYMENT_EVENTS_PIPE.

Usage:
  python scripts/stream_events.py --seconds 600
  python scripts/stream_events.py --seconds 900 --inject outage --inject-after 300   # wallet outage after 5 min

The default rate (3 events per second) matches the 24-hour history that setup backfills, so the
thresholds behave the same on streamed and backfilled minutes. Higher rates work but raise the
per-merchant counts the small-ticket rule looks at.

Needs SNOWFLAKE_ACCOUNT, SNOWFLAKE_USERNAME and SNOWFLAKE_PRIVATE_KEY_PATH (the same values as
.env.local). The key never leaves this machine; the SDK profile file is written to a temp folder
and deleted on exit. Seeded, so the same arguments produce the same event mix.
"""
import argparse, json, os, random, sys, tempfile, time
from datetime import datetime, timezone

from snowflake.ingest.streaming import StreamingIngestClient

RAILS = [("CARD", .45), ("INSTANT", .20), ("ACH", .15), ("WALLET", .15), ("WIRE", .05)]
DECLINES = ["D05", "D51", "D54", "D61"]
RETURNS = ["AC01", "AC04", "AM04", "AG01", "MS03", "FF01"]


def event(rng: random.Random, n: int, inject: str | None) -> dict:
    rail = rng.choices([r for r, _ in RAILS], [w for _, w in RAILS])[0]
    x = rng.random()
    etype = ("AUTHORIZATION" if x < .7 else "SETTLEMENT" if x < .995 else "RETURN") if rail != "WIRE" else \
            ("AUTHORIZATION" if x < .5 else "SETTLEMENT")
    amount = round(2500 + 47500 * rng.random() ** 2 if rail == "WIRE" else 20 + 1980 * rng.random() ** 3 if rail == "ACH"
                   else 1 + 499 * rng.random() ** 3, 2)
    status, code, latency = {"SETTLEMENT": "SETTLED", "RETURN": "RETURNED"}.get(etype, "APPROVED"), None, 0
    if etype == "AUTHORIZATION":
        outage = inject == "outage" and rail == "WALLET"
        r = rng.random()
        if outage and r < .4:
            status, code = "DECLINED", "P91"
        elif r < .035:
            status, code = "DECLINED", rng.choice(DECLINES)
        elif r < .04:
            status, code = "FAILED", "T01"
        latency = 1800 + 2600 * rng.random() if outage else 140 + 380 * rng.random()
    elif etype == "SETTLEMENT":
        latency = 1800 + 2400 * rng.random()
    else:
        code, latency = rng.choice(RETURNS), 300 + 900 * rng.random()
    return {
        "event_id": f"ES{int(time.time() * 1000)}{n:07d}",
        "event_ts": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S.%f"),
        "event_type": etype, "rail": rail, "merchant_id": f"M{rng.randint(1, 40):03d}",
        "amount": amount, "currency": "USD", "status": status, "error_code": code, "latency_ms": round(latency),
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--rate", type=float, default=3, help="events per second")
    ap.add_argument("--seconds", type=int, default=300)
    ap.add_argument("--inject", choices=["outage"], default=None, help="outage: wallet processor declines about 40%% of authorizations")
    ap.add_argument("--inject-after", type=int, default=0, help="seconds of normal traffic before the injected outage starts")
    ap.add_argument("--seed", type=int, default=24)
    ap.add_argument("--channel", default="generator_1", help="channel name; use a different one per concurrent producer")
    a = ap.parse_args()
    for v in ("SNOWFLAKE_ACCOUNT", "SNOWFLAKE_USERNAME", "SNOWFLAKE_PRIVATE_KEY_PATH"):
        if not os.environ.get(v):
            print(f"Set {v} first (see .env.example).", file=sys.stderr)
            return 2
    account = os.environ["SNOWFLAKE_ACCOUNT"]
    tmp = tempfile.mkdtemp()
    profile = os.path.join(tmp, "profile.json")
    with open(profile, "w") as f:
        json.dump({"account": account, "user": os.environ["SNOWFLAKE_USERNAME"],
                   "url": f"https://{account}.snowflakecomputing.com:443",
                   "private_key": open(os.environ["SNOWFLAKE_PRIVATE_KEY_PATH"]).read()}, f)
    os.chmod(profile, 0o600)
    rng = random.Random(a.seed)
    client = StreamingIngestClient(client_name=f"rtp_{a.channel}", db_name="RTP_LAKEHOUSE", schema_name="RAW",
                                   pipe_name="PAYMENT_EVENTS_PIPE", profile_json=profile)
    try:
        channel, _ = client.open_channel(a.channel)
        n, t0 = 0, time.time()
        while time.time() - t0 < a.seconds:
            target = int((time.time() - t0) * a.rate)
            while n < target:
                n += 1
                inject = a.inject if time.time() - t0 >= a.inject_after else None
                channel.append_row(event(rng, n, inject), offset_token=str(n))
            if n and n % max(1, int(a.rate * 30)) == 0:
                print(f"{n} events sent in {time.time() - t0:.0f} s", flush=True)
            time.sleep(0.05)
        channel.wait_for_flush(timeout_seconds=60)
        print(f"Done: {n} events in {time.time() - t0:.0f} s")
    finally:
        client.close()
        os.remove(profile)
        os.rmdir(tmp)
    return 0


if __name__ == "__main__":
    sys.exit(main())

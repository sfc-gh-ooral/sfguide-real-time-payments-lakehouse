"""Runs a SQL file non-interactively with a named connection from ~/.snowflake/connections.toml.
Usage: python scripts/run_sql.py sql/setup.sql [connection_name]"""
import sys, time
import snowflake.connector

path = sys.argv[1]
conn = snowflake.connector.connect(connection_name=sys.argv[2] if len(sys.argv) > 2 else "default")
t0 = time.time()
last = None
for cur in conn.execute_string(open(path).read()):
    last = cur
if last is not None and last.description:
    cols = [d[0] for d in last.description]
    for row in last.fetchall():
        print(dict(zip(cols, row)))
print(f"{path} finished in {time.time() - t0:.0f} s")

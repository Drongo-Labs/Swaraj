#!/bin/sh
# All-in-one entrypoint: starts an embedded Postgres (unless DATABASE_URL is
# provided externally), then runs the API, which applies migrations.
set -e

PGDATA="${PGDATA:-/var/lib/postgresql/data}"
PGUSER="${POSTGRES_USER:-swaraj}"
PGDB="${POSTGRES_DB:-swaraj}"

if [ -z "$DATABASE_URL" ]; then
  echo "[entrypoint] starting embedded postgres (data: $PGDATA)"
  if [ ! -s "$PGDATA/PG_VERSION" ]; then
    mkdir -p "$PGDATA"
    chown -R postgres:postgres "$PGDATA" 2>/dev/null || true
    su postgres -c "/usr/lib/postgresql/15/bin/initdb -D '$PGDATA' -U '$PGUSER' --auth=trust" >/dev/null
  fi
  su postgres -c "/usr/lib/postgresql/15/bin/pg_ctl -D '$PGDATA' -o '-k /tmp -p 5432' -l /tmp/postgres.log -w start" >/dev/null
  trap 'su postgres -c "/usr/lib/postgresql/15/bin/pg_ctl -D '$PGDATA' -m fast stop" >/dev/null 2>&1 || true' EXIT INT TERM

  /usr/lib/postgresql/15/bin/createdb -h 127.0.0.1 -p 5432 -U "$PGUSER" "$PGDB" 2>/dev/null || true
  export DATABASE_URL="postgresql://${PGUSER}@127.0.0.1:5432/${PGDB}"
  echo "[entrypoint] embedded postgres ready at $DATABASE_URL"
else
  echo "[entrypoint] using external DATABASE_URL"
fi

exec node dist/main.js

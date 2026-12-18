#!/usr/bin/env bash
# Applies all migrations to fresh databases and runs the RLS check and every SQL test file,
# each test in its own database. Requires psql and a reachable PostgreSQL server.
# Usage: DATABASE_URL=postgres://user:pass@host:5432/postgres scripts/test-db.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BASE_URL="${DATABASE_URL:-postgres://postgres:postgres@localhost:5432/postgres}"
PREFIX="lp_test_$$_"

# fresh_db runs in a subshell, so clean up by name prefix rather than by a list.
cleanup() {
  local db
  for db in $(psql "$BASE_URL" -Atc "select datname from pg_database where datname like '${PREFIX}%'"); do
    psql "$BASE_URL" -q -c "drop database if exists $db with (force)" >/dev/null
  done
  return 0
}
trap cleanup EXIT

# Creates a database with the auth stub and all migrations applied; prints its URL.
fresh_db() {
  local name="${PREFIX}$1"
  psql "$BASE_URL" -v ON_ERROR_STOP=1 -q -c "create database $name" >/dev/null
  local url="${BASE_URL%/*}/$name"
  psql "$url" -v ON_ERROR_STOP=1 -q -f "$ROOT/supabase/sql-tests/stub_auth.sql" >/dev/null
  for f in "$ROOT"/supabase/migrations/*.sql; do
    psql "$url" -v ON_ERROR_STOP=1 -q -f "$f" >/dev/null
  done
  echo "$url"
}

echo "Migrations: $(ls "$ROOT"/supabase/migrations/*.sql | xargs -n1 basename | tr '\n' ' ')"
url="$(fresh_db check)"
psql "$url" -v ON_ERROR_STOP=1 -q -f "$ROOT/supabase/sql-tests/check_rls.sql"

i=0
for t in "$ROOT"/supabase/sql-tests/*_test.sql; do
  i=$((i + 1))
  url="$(fresh_db "t$i")"
  psql "$url" -v ON_ERROR_STOP=1 -q -f "$t"
done

#!/usr/bin/env bash
# Applies every Supabase migration to a scratch Postgres database (with a small
# stand-in for Supabase's auth/storage schemas) and runs the security tests.
#
# Usage: PSQL_FLAGS="-h localhost -U postgres" tests/supabase/run.sh
set -euo pipefail
cd "$(dirname "$0")/../.."

DB=${TEST_DB:-mboa_supabase_test}
PSQL="psql ${PSQL_FLAGS:-} -X -q -v ON_ERROR_STOP=1"

$PSQL -d postgres -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB ENCODING 'UTF8' TEMPLATE template0" >/dev/null
$PSQL -d "$DB" -f tests/supabase/supabase_stub.sql >/dev/null

for f in supabase/migrations/*.sql; do
  $PSQL -d "$DB" -f "$f" >/dev/null
  # The new migrations must be safe to run twice, straight away: a deployment
  # cut half-way starts the same file again, never an older one over a newer one.
  case "$f" in */202612*|*/2027*) $PSQL -d "$DB" -f "$f" >/dev/null ;; esac
done
echo "migrations applied (and re-applied) cleanly"

$PSQL -d "$DB" -f tests/supabase/security_test.sql
$PSQL -d postgres -c "DROP DATABASE $DB" >/dev/null

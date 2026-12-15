#!/usr/bin/env bash
# Applies supabase/migrations to a throwaway database and runs supabase/tests against it.
#
# Needs psql and a Postgres 15 or newer that you can reach as a superuser. It never touches
# an existing database: it creates one with a random name and drops it at the end.
# NEVER point this at a real Supabase project.
#
# Connection comes from the usual variables: PGHOST, PGPORT, PGUSER, PGPASSWORD.
#   PGHOST=localhost PGUSER=postgres scripts/db-test.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ADMIN_DB="${PGDATABASE:-postgres}"
DB="matcher_test_$$_${RANDOM}"
export PGDATABASE="$ADMIN_DB"

run() { psql -X -q -v ON_ERROR_STOP=1 "$@"; }

cleanup() {
  status=$?
  PGOPTIONS="" psql -X -q -d "$ADMIN_DB" -c "drop database if exists \"$DB\" with (force)" >/dev/null 2>&1 || true
  exit $status
}
trap cleanup EXIT

apply_migrations() {
  # Applied as the non superuser owner role, the way Supabase applies them.
  for f in "$ROOT"/supabase/migrations/*.sql; do
    PGOPTIONS="-c role=postgres -c client_min_messages=warning" run -d "$DB" -f "$f"
  done
}

run_tests() {
  for f in "$ROOT"/supabase/tests/[0-9]*.sql; do
    echo "# $(basename "$f")"
    run -d "$DB" -f "$f" 2>&1 | sed -n 's/^.*NOTICE:  \(ok - .*\)$/\1/p; /FAILED\|ERROR\|FATAL/p'
    test "${PIPESTATUS[0]}" -eq 0
  done
}

echo "# database $DB"
run -d "$ADMIN_DB" -f "$ROOT/supabase/tests/support/bootstrap_cluster.sql"
run -d "$ADMIN_DB" -c "create database \"$DB\" owner postgres"
run -d "$DB" -c "revoke all on schema public from public" -c "alter schema public owner to postgres"

apply_migrations
run -d "$DB" -f "$ROOT/supabase/tests/support/helpers.sql"
run_tests

echo "# rollback, then apply again"
run -d "$DB" -c "drop schema t cascade"
PGOPTIONS="-c role=postgres -c client_min_messages=warning" run -d "$DB" -v confirm_drop=health_store -f "$ROOT/supabase/rollback/health_store_down.sql"
left="$(run -d "$DB" -At -c "select count(*) from pg_namespace where nspname in ('ident','health','consent','audit','ops','api','jobs')")"
roles="$(run -d "$DB" -At -c "select count(*) from pg_roles where rolname like 'matcher\_%'")"
test "$left" = "0" && test "$roles" = "0" && echo "ok - rollback leaves no schema and no role behind"
apply_migrations
run -d "$DB" -f "$ROOT/supabase/tests/01_posture.sql" 2>&1 | sed -n 's/^.*NOTICE:  \(ok - .*\)$/\1/p; /FAILED\|ERROR\|FATAL/p'
test "${PIPESTATUS[0]}" -eq 0

echo "# all database tests passed"

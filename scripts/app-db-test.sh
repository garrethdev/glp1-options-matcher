#!/usr/bin/env bash
# Runs the app against a real Postgres: applies supabase/migrations to a throwaway database,
# lets the two app roles log in, then runs test/db/*.test.js through the HTTP API.
#
# Needs psql, node and a Postgres 15 or newer you can reach as a superuser, with password free
# (trust) access for local roles, the way the CI service container is set up. It creates a
# database with a random name and drops it at the end. NEVER point this at a real project.
#
#   PGHOST=localhost PGUSER=postgres npm run test:app-db
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ADMIN_DB="${PGDATABASE:-postgres}"
HOST="${PGHOST:-localhost}"
PORT="${PGPORT:-5432}"
ADMIN_USER="${PGUSER:-postgres}"
DB="matcher_app_test_$$_${RANDOM}"
export PGDATABASE="$ADMIN_DB"

run() { psql -X -q -v ON_ERROR_STOP=1 "$@"; }

cleanup() {
  status=$?
  PGOPTIONS="" psql -X -q -d "$ADMIN_DB" -c "drop database if exists \"$DB\" with (force)" >/dev/null 2>&1 || true
  PGOPTIONS="" psql -X -q -d "$ADMIN_DB" -c "alter role matcher_api nologin" -c "alter role matcher_jobs nologin" >/dev/null 2>&1 || true
  exit $status
}
trap cleanup EXIT

echo "# database $DB"
run -d "$ADMIN_DB" -f "$ROOT/supabase/tests/support/bootstrap_cluster.sql"
run -d "$ADMIN_DB" -c "create database \"$DB\" owner postgres"
run -d "$DB" -c "revoke all on schema public from public" -c "alter schema public owner to postgres"
for f in "$ROOT"/supabase/migrations/*.sql; do
  PGOPTIONS="-c role=postgres -c client_min_messages=warning" run -d "$DB" -f "$f"
done

# Test only: the two app roles may log in (no password, trust access), and one made up
# policy version per kind stands in for the reviewed texts.
run -d "$DB" -c "alter role matcher_api login" -c "alter role matcher_jobs login" \
  -c "insert into consent.policy_versions (kind, version, text_sha256) select k, 'test-v1', sha256(convert_to(k, 'UTF8')) from unnest(array['collect_health','share_health','reminder_email','marketing_email']) as k"

export TEST_DATABASE_URL="postgres://matcher_api@${HOST}:${PORT}/${DB}"
export TEST_JOBS_DATABASE_URL="postgres://matcher_jobs@${HOST}:${PORT}/${DB}"
export TEST_ADMIN_DATABASE_URL="postgres://${ADMIN_USER}${PGPASSWORD:+:$PGPASSWORD}@${HOST}:${PORT}/${DB}"
cd "$ROOT"
node --test test/db/*.test.js
echo "# all app database tests passed"

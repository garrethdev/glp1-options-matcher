#!/usr/bin/env bash
# Runs the built container the way a host would and checks that it serves.
#   scripts/image-smoke.sh <image>
# Needs docker and curl. Used by CI after "docker build".
set -euo pipefail

IMAGE="${1:?usage: image-smoke.sh <image>}"
NAME="matcher-smoke-$$"
PORT_IN=10000          # hosts such as Render inject their own PORT
BASE="http://127.0.0.1:18080"

cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; }
trap cleanup EXIT

fail() { echo "FAILED: $*"; docker logs "$NAME" 2>&1 | tail -20 || true; exit 1; }

docker run -d --name "$NAME" -e PORT="$PORT_IN" -e TRUST_PROXY=true -p 18080:"$PORT_IN" "$IMAGE" >/dev/null

for i in $(seq 1 30); do
  if curl -fsS "$BASE/v1/health" >/dev/null 2>&1; then break; fi
  [ "$i" = 30 ] && fail "the service did not answer /v1/health within 30 seconds"
  sleep 1
done
echo "ok - the container starts and listens on the port the host gives it"

health="$(curl -fsS "$BASE/v1/health")"
echo "$health" | grep -q '"ok":true' || fail "health is not ok: $health"
echo "$health" | grep -q '"store":"postgres"' && fail "the store is on with no database configured"
echo "ok - health answers, with the health data store off by default"

match="$(curl -fsS -X POST "$BASE/v1/match" -H 'content-type: application/json' \
  -d '{"state":"AZ","payer":"medicare","goal":"weight","date":"2026-12-12"}')"
echo "$match" | grep -q '"recommendation"' || fail "no recommendation in: ${match:0:200}"
echo "ok - a match request returns a recommendation"

code="$(curl -s -o /dev/null -w '%{http_code}' "$BASE/")"
[ "$code" = 200 ] || fail "the web page answered $code"
echo "ok - the built web page is served"

code="$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/v1/session")"
[ "$code" = 501 ] || fail "POST /v1/session answered $code without a database, expected 501"
echo "ok - stored data routes say not configured without a database"

[ "$(docker exec "$NAME" id -u)" != 0 ] || fail "the app runs as root"
docker exec "$NAME" sh -c 'test -w "$DATA_DIR"' || fail "the data folder is not writable by the app user"
echo "ok - the app runs as a non root user that can write its data folder"

start="$(date +%s)"
docker stop -t 15 "$NAME" >/dev/null
took=$(( $(date +%s) - start ))
status="$(docker inspect -f '{{.State.ExitCode}}' "$NAME")"
[ "$took" -lt 12 ] || fail "the service took ${took}s to stop, so it ignored the stop signal"
[ "$status" = 0 ] || fail "the service exited with $status on a stop signal"
echo "ok - a stop signal shuts it down cleanly"
docker rm -f "$NAME" >/dev/null

# With a database URL and no keys the service must refuse to start.
if out="$(docker run --rm -e DATABASE_URL=postgres://matcher_api:x@127.0.0.1:5432/postgres "$IMAGE" 2>&1)"; then
  fail "the service started with a database and no encryption key"
fi
echo "$out" | grep -qi 'HEALTH_DATA_KEY' || fail "the refusal does not name the missing key: ${out:0:200}"
echo "ok - with a database and no keys it refuses to start"

echo "# image smoke test passed"

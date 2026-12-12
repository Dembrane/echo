#!/usr/bin/env bash
# The support round-trip end to end (dembrane/frontend/e2e/support-roundtrip.spec.ts) against a
# whole stack this script brings up and tears down: a throwaway database, the bun API, and the
# built dashboard served by the web server, which forwards /api so sign-in cookies stay
# first-party. 22-e2e-support in .github/workflows/platform.yml runs exactly this.
#
# Locally, from the repository root, with the dev Postgres on :5433 and the user's own stack
# holding :8080 and :5173:
#
#   E2E_DB_ADMIN_URL=postgres://echo:echo@localhost:5433/postgres \
#   E2E_API_PORT=8180 E2E_WEB_PORT=5273 .github/scripts/e2e-support.sh
#
# Everything it starts is stopped and the database dropped on the way out, failure included.
# Logs land in $E2E_LOG_DIR (default: a temporary directory) and are printed when a step fails.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
platform=$root/dembrane/platform
frontend=$root/dembrane/frontend

: "${E2E_DB_ADMIN_URL:=postgres://echo:echo@localhost:5432/postgres}"
: "${E2E_DB_NAME:=echo_e2e_support}"
: "${E2E_API_PORT:=8080}"
: "${E2E_WEB_PORT:=5173}"
: "${E2E_LOG_DIR:=$(mktemp -d)}"
# Generate fresh credentials for this database and keep them out of the build.
: "${E2E_SUPPORT_CUSTOMER_EMAIL:=e2e-customer@example.test}"
: "${E2E_SUPPORT_CUSTOMER_PASSWORD:=$(openssl rand -hex 24)}"
: "${E2E_SUPPORT_STAFF_EMAIL:=e2e-staff@example.test}"
: "${E2E_SUPPORT_STAFF_PASSWORD:=$(openssl rand -hex 24)}"
export E2E_DB_ADMIN_URL E2E_DB_NAME
export_support_logins() {
  export E2E_SUPPORT_CUSTOMER_EMAIL E2E_SUPPORT_CUSTOMER_PASSWORD
  export E2E_SUPPORT_STAFF_EMAIL E2E_SUPPORT_STAFF_PASSWORD
}

db_url=${E2E_DB_ADMIN_URL%/*}/$E2E_DB_NAME
web_url=http://localhost:$E2E_WEB_PORT
api_url=http://localhost:$E2E_API_PORT
mkdir -p "$E2E_LOG_DIR"

api_pid=
web_pid=
build_pid=
cleanup() {
  local code=$?
  [ -n "$build_pid" ] && kill "$build_pid" 2>/dev/null || true
  [ -n "$api_pid" ] && kill "$api_pid" 2>/dev/null || true
  [ -n "$web_pid" ] && kill "$web_pid" 2>/dev/null || true
  wait "$build_pid" "$api_pid" "$web_pid" 2>/dev/null || true
  (cd "$platform" && bun apps/migrate/src/e2e-support-seed.ts down) || true
  if [ "$code" -ne 0 ]; then
    for log in "$E2E_LOG_DIR"/*.log; do
      [ -e "$log" ] || continue
      echo "::group::$(basename "$log")"
      tail -n 200 "$log"
      echo "::endgroup::"
    done
  fi
  return $code
}
trap cleanup EXIT

# Waits for a URL to answer, and fails naming the log when the process never came up.
wait_for() {
  local url=$1 name=$2 tries=${3:-120}
  for _ in $(seq 1 "$tries"); do
    curl -sf -o /dev/null "$url" && return 0
    sleep 1
  done
  echo "::error::$name did not answer $url"
  return 1
}

# Build the dashboard in parallel with DB seeding and API startup: vite build needs neither.
# A built bundle, not the dev server: the first page of a cold dev server compiles for as long
# as the test is allowed to run.
if [ "${E2E_SKIP_BUILD:-}" != "1" ]; then
  echo "--- build the dashboard (background)"
  (cd "$frontend" && pnpm exec vite build) >"$E2E_LOG_DIR/build.log" 2>&1 &
  build_pid=$!
fi

echo "--- database $E2E_DB_NAME"
(cd "$platform" && export_support_logins && bun apps/migrate/src/e2e-support-seed.ts up)

# The API, on the throwaway database. Mail stays in memory and files on disk: no outside
# service is reachable from here, and the round trip needs none.
echo "--- api on :$E2E_API_PORT"
(
  cd "$platform"
  APP_ENV=test \
  PORT=$E2E_API_PORT \
  API_PUBLIC_URL=$api_url \
  DASHBOARD_URL=$web_url \
  PORTAL_URL=$web_url \
  DATABASE_URL=$db_url \
  AUTH_SECRET=$(openssl rand -hex 32) \
  INVITE_HASH_SECRET=$(openssl rand -hex 32) \
  FILES_LOCAL_ROOT=$E2E_LOG_DIR/files \
  AUDIO_LOCAL_ROOT=$E2E_LOG_DIR/audio \
  exec bun apps/api/src/main.ts
) >"$E2E_LOG_DIR/api.log" 2>&1 &
api_pid=$!
wait_for "$api_url/health" api

if [ -n "$build_pid" ]; then
  echo "--- wait for dashboard build"
  wait "$build_pid"
  build_pid=
fi

echo "--- dashboard on :$E2E_WEB_PORT"
(
  cd "$platform"
  APP_ENV=test \
  PORT=$E2E_WEB_PORT \
  API_PUBLIC_URL=$api_url \
  DASHBOARD_URL=$web_url \
  PORTAL_URL=$web_url \
  WEB_ROLE=dashboard \
  WEB_API_ORIGIN=$api_url \
  WEB_ANALYTICS=false \
  WEB_DIST_DIR=$frontend/dist \
  exec bun apps/web/src/main.ts
) >"$E2E_LOG_DIR/web.log" 2>&1 &
web_pid=$!
wait_for "$web_url/login" dashboard 60

echo "--- support round trip"
cd "$frontend"
export_support_logins
E2E_SUPPORT_ENROL_STAFF=1 E2E_BASE_URL=$web_url \
  pnpm exec playwright test -c e2e/playwright.config.ts e2e/support-roundtrip.spec.ts "$@"

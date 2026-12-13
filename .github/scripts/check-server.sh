#!/usr/bin/env bash
# Static checks for dembrane/platform (shared between 10-check-server-static in
# .github/workflows/platform.yml and .github/scripts/ci-local.sh).
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)
platform="$root/dembrane/platform"
frontend="$root/dembrane/frontend"

echo "--- server: lint and format"
(cd "$platform" && bun x biome ci .)

echo "--- server: input safety"
(
  cd "$platform"
  node --test ../../.github/scripts/check-input-safety.test.mjs
  node ../../.github/scripts/check-input-safety.mjs server
)

echo "--- server: type check"
(cd "$platform" && bun run typecheck)

echo "--- server: config check"
(cd "$platform" && bun run config check)

echo "--- server: package layers"
(cd "$platform" && bun run packages check)

echo "--- server: drizzle schema matches migrations"
drizzle_out=$(cd "$platform/packages/db" && bun x drizzle-kit generate < /dev/null 2>&1) || {
  printf '%s\n' "$drizzle_out" >&2
  exit 1
}
printf '%s\n' "$drizzle_out"
grep -q "No schema changes" <<<"$drizzle_out"

if [ "${SKIP_CONTRACT_SYNC:-0}" != "1" ]; then
  echo "--- shared: frontend API types in sync"
  (
    cd "$frontend"
    node scripts/sync-accounts-contract.mjs --check
    node scripts/sync-error-codes.mjs --check
  )
fi

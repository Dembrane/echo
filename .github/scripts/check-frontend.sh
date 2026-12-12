#!/usr/bin/env bash
# Static checks for dembrane/frontend (shared between 20-check-frontend in
# .github/workflows/platform.yml and .github/scripts/ci-local.sh).
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)
frontend="$root/dembrane/frontend"

echo "--- frontend: path case"
(cd "$frontend" && node scripts/check-path-case.mjs)

echo "--- frontend: lint"
(cd "$frontend" && pnpm lint)

echo "--- frontend: input safety"
(
  cd "$frontend"
  node --test ../../.github/scripts/check-input-safety.test.mjs
  node ../../.github/scripts/check-input-safety.mjs frontend
)

echo "--- frontend: type check"
(cd "$frontend" && pnpm exec tsc)

echo "--- frontend: translations"
(
  cd "$frontend"
  pnpm messages:extract
  pnpm messages:compile
  node scripts/check-translations.mjs --strict
)

if [ "${SKIP_CONTRACT_SYNC:-0}" != "1" ]; then
  echo "--- shared: frontend API types in sync"
  (
    cd "$frontend"
    node scripts/sync-accounts-contract.mjs --check
    node scripts/sync-error-codes.mjs --check
  )
fi

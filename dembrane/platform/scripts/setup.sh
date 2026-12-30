#!/usr/bin/env bash
# One command from clone to running: Postgres up, dependencies installed, schema migrated, defaults seeded.
set -euo pipefail
cd "$(dirname "$0")/.."
fresh=; [ -f .env.local ] || fresh=1
[ -f .env.local ] || { cp .env.example .env.local; echo "AUTH_SECRET=$(head -c 32 /dev/urandom | base64)" >> .env.local; echo "INVITE_HASH_SECRET=$(head -c 32 /dev/urandom | base64)" >> .env.local; }
if [ -n "$fresh" ]; then
  # Developers can pick another AI in .env.local; see README.md.
  if bun local-ai/machine.ts; then echo "LOCAL_AI=local" >> .env.local
  else echo "This computer cannot run the AI models. Set LOCAL_AI=scaleway or google in .env.local."; fi
fi
bun install
docker compose up -d --wait db
set -a; . ./.env.local; set +a
MIGRATION_DATABASE_URL="$DATABASE_URL" bun packages/db/src/migrate.ts
bun packages/verify/src/seed-cli.ts
echo "ready: bun run start (everything), or bun run dev (API only)"

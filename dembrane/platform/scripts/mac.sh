#!/bin/bash
# Installs what dembrane needs on a Mac with an Apple chip, then starts it. Safe to run again.
set -euo pipefail
cd "$(dirname "$0")/.."
fail() { echo; echo "$1"; exit 1; }

[ "$(uname -s)" = Darwin ] || fail "This script is for Macs. Elsewhere, use: bun run setup"
[ "$(sysctl -n hw.optional.arm64 2>/dev/null || true)" = 1 ] ||
  fail "This Mac has an Intel chip and cannot run the models. Use staging."
[ "$(sw_vers -productVersion | cut -d. -f1)" -ge 15 ] ||
  fail "This Mac needs macOS 15 or newer. Update it in System Settings, then run this again."

export PATH="$HOME/.bun/bin:/opt/homebrew/bin:$PATH"
command -v brew >/dev/null ||
  fail "Install Homebrew first: copy the line from https://brew.sh into this window. Then run this again."

for formula in whisper.cpp ffmpeg node@24 pnpm@10; do
  brew list --formula "$formula" >/dev/null 2>&1 || brew install "$formula"
done
export PATH="/opt/homebrew/opt/node@24/bin:/opt/homebrew/opt/pnpm@10/bin:$PATH"
command -v docker >/dev/null || [ -d /Applications/Docker.app ] || brew install --cask docker-desktop
export PATH="$PATH:/Applications/Docker.app/Contents/Resources/bin"
[ "$(bun --version 2>/dev/null || true)" = "$(cat .bun-version)" ] ||
  curl -fsSL https://bun.sh/install | bash -s "bun-v$(cat .bun-version)"

if ! docker info >/dev/null 2>&1; then
  echo "Opening Docker. Accept its questions the first time."
  open -a Docker
  for _ in $(seq 150); do docker info >/dev/null 2>&1 && break; sleep 2; done
  docker info >/dev/null 2>&1 || fail "Docker did not start. Open Docker Desktop, then run this again."
fi

bun local-ai/machine.ts || fail "The models cannot run on this Mac; the line above says why."

first=; [ -f .env.local ] || first=1
[ -z "$first" ] || bun run setup
bun run start
if [ -n "$first" ]; then
  echo; echo "Testing the AI. This can take a few minutes; you can already use dembrane."
  # Without the longest prompt, which a slower Mac may not finish in time.
  bun run ai:check --skip-limits ||
    fail "dembrane runs, but part of the AI does not work on this Mac. Send the lines above to a developer."
fi

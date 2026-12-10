#!/usr/bin/env bash
# Build the dembrane documentation site with folder2website.
#
#   ./docs/build.sh            # build to docs/_site
#   ./docs/build.sh --serve    # live preview on http://localhost:4321
#   ./docs/build.sh --review --check
#   ./docs/build.sh --check --lint-config /path/to/private-lint.json
#
# NOTE: Currently points at the local integration branch of folder2website
# (`feat/review-redirects-lint-nav`). Once that branch is pushed, pin a commit of
# `github:spashii/folder2website#<sha>` here and in `.github/workflows/docs.yml`.
#
# Convention: page.md is the default locale (en-UK); page.nl-NL.md is a translation twin.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
BUILDER="${FOLDER2WEBSITE_BIN:-/home/sam2k/folder2website/index.ts}"

bun "$BUILDER" "$HERE" --out "$HERE/_site" "$@"

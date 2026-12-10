#!/usr/bin/env bash
# Build the dembrane documentation site with folder2website.
#
#   ./docs/build.sh            # build to docs/_site
#   ./docs/build.sh --serve    # live preview on http://localhost:4321
#   ./docs/build.sh --review --check
#   ./docs/build.sh --check --lint-config /path/to/private-lint.json
#
# Pinned to the same folder2website commit as .github/workflows/docs.yml; bump both together.
# FOLDER2WEBSITE_BIN runs a local checkout instead (path to its index.ts), for builder work.
#
# Convention: page.md is the default locale (en-UK); page.nl-NL.md is a translation twin.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
BUILDER="github:spashii/folder2website#88bc2d98080639d5b571a0f3a5123b13c421f7f3"

if [ -n "${FOLDER2WEBSITE_BIN:-}" ]; then
  bun "$FOLDER2WEBSITE_BIN" "$HERE" --out "$HERE/_site" "$@"
else
  bunx "$BUILDER" "$HERE" --out "$HERE/_site" "$@"
fi

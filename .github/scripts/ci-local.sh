#!/usr/bin/env bash
# Local CI-parity runner for .github/workflows/platform.yml (10-check-server,
# 20-check-frontend, 21-test-frontend).
#
# Usage:
#   .github/scripts/ci-local.sh [MODE] [SCOPE]
#
# Modes (pick at most one; default: --full):
#   --fast             Static checks only (no test suites; ~15-20s)
#   --changed [base]   Static checks + tests for changed packages/files only
#                      (default base: origin/main, fallback: main)
#   --full             Full CI parity: static checks + full test suites (default)
#
# Scopes (combinable; default: auto-detect with --changed, otherwise --all):
#   --server           Check dembrane/platform (matches 10-check-server)
#   --frontend         Check dembrane/frontend (matches 20-check-frontend + 21-test-frontend)
#   --all              Check both server and frontend
#
# Options:
#   -h, --help         Show this help message
set -euo pipefail

usage() {
  sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'
}

# --- Parse arguments ----------------------------------------------------------
mode=""
changed_base=""
run_server=false
run_frontend=false
scope_explicit=false

while [ $# -gt 0 ]; do
  case "$1" in
    --fast)
      [ -z "$mode" ] || { echo "error: choose only one mode (--fast, --changed, --full)" >&2; exit 2; }
      mode="fast"
      shift
      ;;
    --full)
      [ -z "$mode" ] || { echo "error: choose only one mode (--fast, --changed, --full)" >&2; exit 2; }
      mode="full"
      shift
      ;;
    --changed)
      [ -z "$mode" ] || { echo "error: choose only one mode (--fast, --changed, --full)" >&2; exit 2; }
      mode="changed"
      shift
      if [ $# -gt 0 ] && [[ "$1" != -* ]]; then
        changed_base="$1"
        shift
      fi
      ;;
    --server)
      run_server=true
      scope_explicit=true
      shift
      ;;
    --frontend)
      run_frontend=true
      scope_explicit=true
      shift
      ;;
    --all)
      run_server=true
      run_frontend=true
      scope_explicit=true
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "error: unknown argument: $1" >&2
      echo "Run '$0 --help' for usage." >&2
      exit 2
      ;;
  esac
done

: "${mode:=full}"
if [ "$scope_explicit" = false ] && [ "$mode" != "changed" ]; then
  run_server=true
  run_frontend=true
fi

# --- Resolve repo paths -------------------------------------------------------
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
platform="$root/dembrane/platform"
frontend="$root/dembrane/frontend"
git_dir=$(git -C "$root" rev-parse --git-dir)
[[ "$git_dir" = /* ]] || git_dir="$root/$git_dir"

# --- Worktree hygiene & locking -----------------------------------------------
check_git_state() {
  local op=""
  if [ -d "$git_dir/rebase-merge" ] || [ -d "$git_dir/rebase-apply" ]; then
    op="rebase"
  elif [ -f "$git_dir/MERGE_HEAD" ]; then
    op="merge"
  elif [ -f "$git_dir/CHERRY_PICK_HEAD" ]; then
    op="cherry-pick"
  elif [ -f "$git_dir/BISECT_LOG" ]; then
    op="bisect"
  fi
  if [ -n "$op" ]; then
    echo "error: a git $op is in progress in this worktree ($root)." >&2
    echo "Finish or abort the $op before running checks." >&2
    exit 1
  fi
}

check_git_state

start_head=$(git -C "$root" rev-parse HEAD)
lock_file="$git_dir/ci-local.lock"
lock_acquired=false

acquire_lock() {
  if command -v flock >/dev/null 2>&1; then
    exec 9>"$lock_file"
    if ! flock -n 9; then
      local holder
      holder=$(cat "$lock_file" 2>/dev/null || echo "unknown")
      echo "error: another ci-local.sh run is already active in this worktree ($holder)." >&2
      echo "Do not run concurrent checks or rebase/checkout while checks are running." >&2
      exit 1
    fi
    printf 'pid=%s mode=%s started=%s\n' "$$" "$mode" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >&9
    lock_acquired=true
  else
    # Portable fallback using atomic mkdir when flock is unavailable (e.g. macOS).
    local lock_dir="${lock_file}.d"
    if ! mkdir "$lock_dir" 2>/dev/null; then
      local holder
      holder=$(cat "$lock_dir/info" 2>/dev/null || echo "unknown")
      echo "error: another ci-local.sh run is already active in this worktree ($holder)." >&2
      echo "If no check is running, remove $lock_dir and retry." >&2
      exit 1
    fi
    printf 'pid=%s mode=%s started=%s\n' "$$" "$mode" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >"$lock_dir/info"
    lock_acquired=true
  fi
}

verify_head_unchanged() {
  check_git_state
  local current_head
  current_head=$(git -C "$root" rev-parse HEAD)
  if [ "$current_head" != "$start_head" ]; then
    echo "error: worktree HEAD changed during checks ($start_head -> $current_head)." >&2
    echo "Never rebase, checkout, or reset a worktree while tests or checks are running." >&2
    exit 1
  fi
}

# --- Timing & reporting -------------------------------------------------------
now_ms() {
  local ns
  ns=$(date +%s%N 2>/dev/null || true)
  if [[ "$ns" =~ ^[0-9]{13,}$ ]]; then
    echo $(( ${ns%??????} ))
  else
    echo $(( $(date +%s) * 1000 ))
  fi
}

fmt_ms() {
  local ms=$1
  if [ "$ms" -lt 60000 ]; then
    printf '%d.%02ds' $(( ms / 1000 )) $(( (ms % 1000) / 10 ))
  else
    local secs=$(( ms / 1000 ))
    printf '%dm %02d.%ds' $(( secs / 60 )) $(( secs % 60 )) $(( (ms % 1000) / 100 ))
  fi
}

step_names=()
step_statuses=()
step_durations=()
run_start_ms=$(now_ms)
overall_status=0

print_summary() {
  local total_ms=$(( $(now_ms) - run_start_ms ))
  [ "${#step_names[@]}" -gt 0 ] || return 0
  printf '\n=== ci-local summary (%s) ===\n' "$mode"
  printf '%-36s %-8s %10s\n' "STEP" "STATUS" "DURATION"
  printf '%-36s %-8s %10s\n' "------------------------------------" "--------" "----------"
  local i
  for (( i = 0; i < ${#step_names[@]}; i++ )); do
    printf '%-36s %-8s %10s\n' "${step_names[$i]}" "${step_statuses[$i]}" "$(fmt_ms "${step_durations[$i]}")"
  done
  printf '%-36s %-8s %10s\n' "------------------------------------" "--------" "----------"
  local label="PASS"
  [ "$overall_status" -eq 0 ] || label="FAIL"
  printf '%-36s %-8s %10s\n' "TOTAL" "$label" "$(fmt_ms "$total_ms")"
}

cleanup() {
  local rc=$?
  [ "$rc" -eq 0 ] || overall_status=$rc
  print_summary
  if [ "$lock_acquired" = true ]; then
    if command -v flock >/dev/null 2>&1; then
      exec 9>&- 2>/dev/null || true
      rm -f "$lock_file"
    else
      rm -rf "${lock_file}.d"
    fi
  fi
}
trap cleanup EXIT

acquire_lock

run_step() {
  local name=$1
  shift
  verify_head_unchanged
  printf '\n--> %s\n' "$name"
  local t0 t1 rc
  t0=$(now_ms)
  if "$@"; then
    rc=0
  else
    rc=$?
  fi
  t1=$(now_ms)
  step_names+=("$name")
  step_durations+=("$(( t1 - t0 ))")
  if [ "$rc" -eq 0 ]; then
    step_statuses+=("PASS")
    verify_head_unchanged
  else
    step_statuses+=("FAIL")
    overall_status=$rc
    return "$rc"
  fi
}

skip_step() {
  local name=$1
  local reason=$2
  printf '\n--> %s (skipped: %s)\n' "$name" "$reason"
  step_names+=("$name")
  step_statuses+=("SKIP")
  step_durations+=(0)
}

# --- Changed-file detection (for --changed) -----------------------------------
changed_files=""
merge_base=""

resolve_changed_files() {
  local base="$changed_base"
  if [ -z "$base" ]; then
    if git -C "$root" rev-parse --verify --quiet origin/main >/dev/null; then
      base="origin/main"
    elif git -C "$root" rev-parse --verify --quiet main >/dev/null; then
      base="main"
    else
      echo "error: could not find origin/main or main; pass an explicit base: --changed <ref>" >&2
      exit 1
    fi
  fi
  merge_base=$(git -C "$root" merge-base "$base" HEAD) || {
    echo "error: failed to compute merge-base between '$base' and HEAD" >&2
    exit 1
  }
  changed_files=$(
    {
      git -C "$root" diff --name-only "$merge_base"
      git -C "$root" ls-files --others --exclude-standard
    } | sort -u
  )
  printf 'Changed-mode base: %s (merge-base %s)\n' "$base" "${merge_base:0:7}"

  if [ "$scope_explicit" = false ]; then
    if grep -qE '^\.github/(workflows/platform\.yml$|scripts/)' <<<"$changed_files"; then
      run_server=true
      run_frontend=true
    else
      grep -qE '^dembrane/(platform|infra)/' <<<"$changed_files" && run_server=true
      grep -q '^dembrane/frontend/' <<<"$changed_files" && run_frontend=true
    fi
  fi
}

if [ "$mode" = "changed" ]; then
  resolve_changed_files
  if [ "$run_server" = false ] && [ "$run_frontend" = false ]; then
    echo "No server or frontend files changed relative to ${merge_base:0:7}; nothing to check."
    exit 0
  fi
fi

# --- Pre-flight checks --------------------------------------------------------
require_server_deps() {
  if [ ! -d "$platform/node_modules" ]; then
    echo "error: dembrane/platform/node_modules is missing." >&2
    echo "Run: (cd dembrane/platform && bun install --frozen-lockfile)" >&2
    exit 1
  fi
}

require_frontend_deps() {
  if [ ! -d "$frontend/node_modules" ]; then
    echo "error: dembrane/frontend/node_modules is missing." >&2
    echo "Run: (cd dembrane/frontend && pnpm install --frozen-lockfile)" >&2
    exit 1
  fi
}

require_test_db_url() {
  if [ -z "${TEST_DATABASE_ADMIN_URL:-}" ]; then
    cat >&2 <<'EOF'
error: TEST_DATABASE_ADMIN_URL is not set.
Refusing to run server tests because database integration tests would silently skip.

Set TEST_DATABASE_ADMIN_URL to a Postgres 16 (with pgvector) superuser URL, for example:
  # Docker Compose Postgres (started via `cd dembrane/platform && bun run setup`):
  export TEST_DATABASE_ADMIN_URL=postgres://echo:echo@localhost:5433/postgres

  # Native local Postgres on default port 5432:
  export TEST_DATABASE_ADMIN_URL=postgres://echo:echo@localhost:5432/postgres

To run static checks without a database, use --fast instead:
  .github/scripts/ci-local.sh --fast --server
EOF
    exit 1
  fi
}

# Compute server test targets for --changed before starting so we can fail fast on missing DB URL.
server_test_mode="none"   # none | full | dirs
server_test_dirs=()

plan_server_tests() {
  if [ "$mode" = "fast" ]; then
    server_test_mode="none"
    return 0
  fi
  if [ "$mode" = "full" ]; then
    server_test_mode="full"
    return 0
  fi

  # --changed mode: if shared platform config/lockfile or workflow changed, run full suite.
  if grep -qE '^(\.github/(workflows/platform\.yml$|scripts/)|dembrane/platform/[^/]+$)' <<<"$changed_files"; then
    server_test_mode="full"
    return 0
  fi

  local dir
  while IFS= read -r dir; do
    [ -n "$dir" ] || continue
    if [ -d "$platform/$dir" ] && find "$platform/$dir" -type f \( -name '*.test.ts' -o -name '*.test.tsx' -o -name '*.spec.ts' \) -print -quit | grep -q .; then
      server_test_dirs+=("$dir")
    fi
  done < <(
    grep -oE '^dembrane/platform/(packages|apps)/[^/]+' <<<"$changed_files" \
      | sed 's|^dembrane/platform/||' \
      | sort -u || true
  )

  if [ "${#server_test_dirs[@]}" -gt 0 ]; then
    server_test_mode="dirs"
  else
    server_test_mode="none"
  fi
}

if [ "$run_server" = true ]; then
  require_server_deps
  plan_server_tests
  if [ "$server_test_mode" != "none" ]; then
    require_test_db_url
  fi
fi

if [ "$run_frontend" = true ]; then
  require_frontend_deps
fi

# --- Step implementations -----------------------------------------------------
check_drizzle_schema() {
  local out
  if ! out=$(cd "$platform/packages/db" && bun x drizzle-kit generate < /dev/null 2>&1); then
    printf '%s\n' "$out" >&2
    return 1
  fi
  printf '%s\n' "$out"
  grep -q "No schema changes" <<<"$out"
}

check_contract_sync() {
  (
    cd "$frontend"
    node scripts/sync-accounts-contract.mjs --check
    node scripts/sync-error-codes.mjs --check
  )
}

check_frontend_translations() {
  (
    cd "$frontend"
    pnpm messages:extract
    pnpm messages:compile
    node scripts/check-translations.mjs --strict
  )
}

run_frontend_changed_tests() {
  if grep -qE '^(\.github/(workflows/platform\.yml$|scripts/)|dembrane/frontend/(package\.json|pnpm-lock\.yaml|vite\.config\.ts|tsconfig.*\.json)$)' <<<"$changed_files"; then
    (cd "$frontend" && pnpm exec vitest run)
    return $?
  fi
  local fe_files=()
  local f
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    [ -f "$frontend/$f" ] && fe_files+=("$f")
  done < <(
    grep -E '^dembrane/frontend/src/' <<<"$changed_files" \
      | sed 's|^dembrane/frontend/||' \
      | sort -u || true
  )
  if [ "${#fe_files[@]}" -eq 0 ]; then
    echo "No changed frontend source files under dembrane/frontend/src/."
    return 0
  fi
  (cd "$frontend" && pnpm exec vitest related --run --passWithNoTests "${fe_files[@]}")
}

# --- Execute checks -----------------------------------------------------------
contract_sync_done=false

if [ "$run_server" = true ]; then
  run_step "server: biome ci"        bash -c 'cd "$1" && bun x biome ci .' _ "$platform"
  run_step "server: typecheck"       bash -c 'cd "$1" && bun run typecheck' _ "$platform"
  run_step "server: config check"    bash -c 'cd "$1" && bun run config check' _ "$platform"
  run_step "server: packages check"  bash -c 'cd "$1" && bun run packages check' _ "$platform"
  run_step "server: drizzle schema"  check_drizzle_schema
  run_step "shared: contract sync"   check_contract_sync
  contract_sync_done=true

  case "$server_test_mode" in
    full)
      run_step "server: bun test --parallel" bash -c 'cd "$1" && bun test --parallel' _ "$platform"
      ;;
    dirs)
      run_step "server: changed tests (${#server_test_dirs[@]} pkg)" \
        bash -c 'cd "$1" && shift && bun test --parallel "$@"' _ "$platform" "${server_test_dirs[@]}"
      ;;
    none)
      if [ "$mode" = "changed" ]; then
        skip_step "server: changed tests" "no changed packages with test files"
      fi
      ;;
  esac
fi

if [ "$run_frontend" = true ]; then
  run_step "frontend: path case"     bash -c 'cd "$1" && node scripts/check-path-case.mjs' _ "$frontend"
  run_step "frontend: lint"          bash -c 'cd "$1" && pnpm lint' _ "$frontend"
  run_step "frontend: typecheck"     bash -c 'cd "$1" && pnpm exec tsc' _ "$frontend"
  run_step "frontend: translations"  check_frontend_translations
  if [ "$contract_sync_done" = false ]; then
    run_step "shared: contract sync" check_contract_sync
  fi

  case "$mode" in
    full)
      run_step "frontend: vitest run" bash -c 'cd "$1" && pnpm exec vitest run' _ "$frontend"
      ;;
    changed)
      run_step "frontend: changed tests" run_frontend_changed_tests
      ;;
    fast)
      ;;
  esac
fi

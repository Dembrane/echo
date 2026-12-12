#!/usr/bin/env bash
# The message .github/workflows/platform.yml leaves in Slack when a run fails before a deploy
# job could say so itself; runnable by hand with gh signed in.
#
#   ci-notify.sh failure                          what stopped this run, to #alerts-ci
#
# DRY_RUN=1 prints instead of posting; TEST=1 marks a Slack message as a test.
set -euo pipefail

REPO=${GITHUB_REPOSITORY:-Dembrane/echo}
SERVER=${GITHUB_SERVER_URL:-https://github.com}
RUN_URL=${GITHUB_RUN_ID:+$SERVER/$REPO/actions/runs/$GITHUB_RUN_ID}
ALERTS_CHANNEL=${ALERTS_CHANNEL:-C0C4HBZNSNT} # #alerts-ci
LIB=$(dirname "${BASH_SOURCE[0]}")
# shellcheck source=.github/scripts/slack.sh
. "$LIB/slack.sh"

message() { jq -c -L "$LIB" "include \"slack\"; $1" "${@:2}"; }

# This run's failed jobs and the step each failed at. NEEDS (the workflow's toJSON(needs)) is
# the fallback when the jobs API cannot be read.
failed_jobs() {
  local needs=${NEEDS:-'{}'} jobs
  if [ -n "${GITHUB_RUN_ID:-}" ] && jobs=$(gh api "repos/$REPO/actions/runs/$GITHUB_RUN_ID/attempts/${GITHUB_RUN_ATTEMPT:-1}/jobs?per_page=100" \
    --jq '[.jobs[] | select(.conclusion == "failure")
      | {name, step: ([.steps[]? | select(.conclusion == "failure") | .name][0] // "")}]' 2>/dev/null); then echo "$jobs"
  else jq -c '[to_entries[] | select(.value.result == "failure") | {name: .key, step: ""}]' <<<"$needs"; fi
}

# Says which environment was not updated and what stopped it, with the run's link, when the
# job that deploys it never got to say so itself. DEPLOY_ENV (staging or prod) names the
# environment; without it the run only checked.
failure() {
  local env=${DEPLOY_ENV:-} head so="" jobs
  jobs=$(failed_jobs)
  case "$env" in
    staging) head="Staging environment not updated" so=", so staging was not updated" ;;
    prod) head="Production environment not updated" so=", so production was not updated" ;;
    *) head="Checks failed on ${GITHUB_REF_NAME:-?}" ;;
  esac
  slack_send "$ALERTS_CHANNEL" "$(message 'stopped($head; ($jobs | reasons) + $so + "."; $run; 1)' \
    --arg head "$head" --arg so "$so" --argjson jobs "$jobs" --arg run "$RUN_URL" <<<'[]')"
  [ -n "$slack_ts" ]
}

case "${1:-}" in
  failure) failure ;;
  *) sed -n '2,7p' "$0"; exit 2 ;;
esac

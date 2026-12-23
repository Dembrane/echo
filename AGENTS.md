# Engineering & Agent Workflow

Permanent workflow rules for human and AI contributors working in `Dembrane/echo`.
For architecture and local setup see [README.md](README.md) and [dembrane/platform/README.md](dembrane/platform/README.md).
For brand and operational runbooks see [skills/](skills/).

## Local CI Parity

Use `.github/scripts/ci-local.sh` as the single entry point for local verification. It runs the same shared static-check scripts as `.github/workflows/platform.yml` (`.github/scripts/check-server.sh`, `.github/scripts/check-frontend.sh`, plus `dembrane/platform/scripts/affected-packages.ts` in `--changed` mode), prints per-step timings, refuses to run server tests without `TEST_DATABASE_ADMIN_URL`, and locks the worktree against concurrent runs or mid-run git mutations.

```sh
# Fast static checks only (~8s warm, ~25s cold; no database required)
.github/scripts/ci-local.sh --fast --server
.github/scripts/ci-local.sh --fast --frontend
.github/scripts/ci-local.sh --fast --all

# Static checks + tests for changed packages/files only (default base: origin/main)
export TEST_DATABASE_ADMIN_URL=postgres://echo:echo@localhost:5433/postgres
.github/scripts/ci-local.sh --changed
.github/scripts/ci-local.sh --changed origin/main --server

# Full CI parity for the side(s) you changed
.github/scripts/ci-local.sh --full --server
.github/scripts/ci-local.sh --full --frontend
.github/scripts/ci-local.sh --full --all

# Targeted single-package test during tight iteration
cd dembrane/platform && bun test packages/<name>
cd dembrane/frontend && pnpm exec vitest run src/path/to/file.test.ts
```

> **Database URL:** Server integration tests read `TEST_DATABASE_ADMIN_URL` and silently skip when it is unset. `ci-local.sh` fails fast if it is missing whenever server tests are scheduled. Use port `5433` for Docker Compose Postgres (`bun run setup`) or `5432` for native local Postgres.

## Check Tiering

Match verification depth to the stage of work instead of running the full suite after every edit or rebase:

| Stage | What to run | Why |
| --- | --- | --- |
| **During iteration** | Targeted package test + `.github/scripts/ci-local.sh --fast --server` (or `--frontend`) | ~8–25s feedback loop; catches lint, types, config, layer rules, schema drift, and contract sync immediately. |
| **Before opening or updating a PR** | `.github/scripts/ci-local.sh --full --server` (and/or `--frontend` if `dembrane/frontend/` changed) | Full local parity with CI before requesting review or consuming CI minutes. |
| **After a clean rebase onto `main`** (no conflicts, no overlapping package changes) | `.github/scripts/ci-local.sh --changed` | Verifies all static checks plus affected packages without repeating a ~10-minute full local test run; CI and the merge queue run the full suite. |
| **After a rebase with conflicts or shared-core/schema changes** | `.github/scripts/ci-local.sh --full --server` (or `--all`) | Conflict resolution or changes in `packages/db`, `packages/core`, `packages/http`, or root config can affect downstream packages. |

## Worktree Hygiene

- **One worktree per branch/task.** Keep concurrent tasks in separate `git worktree` directories so builds, caches, and test runs never collide.
- **Never mutate a busy worktree.** Never run `git rebase`, `git checkout`, `git reset`, `git stash`, or `git pull` inside a worktree while tests, typechecks, or builds are running in it. Concurrent mutations corrupt in-flight test runs and produce false failures.
- `ci-local.sh` enforces this by refusing to start during an active rebase/merge/cherry-pick/bisect, holding a per-worktree lock (`.git/ci-local.lock`), and aborting if `HEAD` changes mid-run.

## Landing Stacked PRs Cleanly

- **Base each PR cleanly.** Keep PRs focused and independently reviewable; when stacking PRs, set each child PR's base branch to its parent until the parent merges, then retarget to `main`.
- **Avoid rapid-fire pushes.** `platform.yml` uses `cancel-in-progress: true` on pull requests. Batch small follow-up fixes locally, verify with `--fast` or `--changed`, and push once rather than cancelling in-flight CI runs repeatedly.
- **Let CI / Merge Queue do the final full-suite gate.** Avoid serial "merge PR 1 -> rebase PR 2 -> run full 10-minute local suite -> push -> wait for CI -> repeat" loops. After a clean rebase onto `main`, run `.github/scripts/ci-local.sh --changed`, push once, and let CI and the merge queue batch-validate against `main`.

## Code & Commit Conventions

- **Commits:** Use lowercase [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `perf:`, `chore:`, `docs:`, `refactor:`, `test:`).
- **Platform layers:** Respect the package dependency layers (`apps` -> `namespaces` -> `capabilities`) enforced by `bun run packages check`.
- **Frontend/backend contracts:** When changing accounts contracts or error codes in `dembrane/platform`, regenerate the frontend copies (`cd dembrane/frontend && pnpm errors:sync` / `node scripts/sync-accounts-contract.mjs`) and commit them together.
- **Portal state:** Read [STATE_MACHINES.md](dembrane/frontend/src/portal/STATE_MACHINES.md) before changing a portal screen, and update it in the same commit. `WEB_PORTAL_NEXT` switches the whole portal to `src/portal/next`, so a file with a namesake there needs the change in both.
- **Schema changes:** Never edit Drizzle schema files without generating and committing the corresponding migration (`bun run db:generate`).

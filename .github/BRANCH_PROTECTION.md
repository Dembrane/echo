# Branch Protection, Merge Queue, and Release Flow

Repository settings for `main` and release branches that pair with `.github/workflows/platform.yml` and `.github/workflows/check-cla.yml`.

## `main` Branch Ruleset (or Branch Protection)

- **Require a pull request before merging**: enabled
  - Required approvals: 1 (or team policy)
  - Dismiss stale pull request approvals when new commits are pushed: optional once Merge Queue is enabled (the queue re-verifies the merged result against `main`)
  - Require approval of the most recent reviewable push: keep enabled if desired for direct review hygiene
- **Require status checks to pass**: enabled
  - Required checks:
    - `99-ci-gate` (from `platform.yml`)
    - `check-cla` (from `check-cla.yml`)
  - **Require branches to be up to date before merging (`strict`)**: **disabled** once Merge Queue is enabled (Merge Queue replaces manual per-PR rebases by testing speculative merge groups against the tip of `main`)
- **Require linear history**: enabled
- **Require merge queue**: enabled
  - **Merge method**: Squash and merge (keeps linear history on `main`)
  - **Build concurrency**: 3-5 (GitHub creates one speculative `merge_group` CI run per queued PR in parallel, up to this limit)
  - **Merge limits**:
    - Minimum pull requests to merge: 1
    - Maximum pull requests to merge: 5-10 (merges up to this many passing queued PRs together once their speculative `merge_group` runs pass)
    - Wait time for minimum PRs: 1 minute (or 0 for low-traffic windows)
  - **Only merge non-failing pull requests**: enabled (ejects only the failing PR and re-tests the remaining batch)
  - **Status check timeout**: 30 minutes
- **Allow auto-merge**: enabled (repository General settings) so approved PRs enter the merge queue automatically

## Stacked PRs

1. Open PR 1 against `main`, PR 2 against PR 1's branch, PR 3 against PR 2's branch, etc.
2. `00-plan` detects `base_ref != main` and diffs the stack against `origin/main`, so server/frontend checks are never skipped on stacked PRs.
3. Once approved, queue PR 1 (or retarget and queue the stack in order). GitHub Merge Queue creates one speculative `merge_group` CI run per queued PR (running up to `Build concurrency` in parallel) and merges the passing PRs onto `main` in order without manual per-PR rebases.

## Releases and Hotfixes (`release/vX.Y`)

- **Regular releases**: tag `vX.Y.Z` on `main` (or trigger `platform.yml` via `workflow_dispatch` with `target: prod` and `tag: vX.Y.Z`).
- **Hotfixes**: branch `release/vX.Y` from the live `vX.Y.0` tag, open a PR targeting `release/vX.Y`, merge it, tag `vX.Y.(Z+1)` on `release/vX.Y`, and deploy via `platform.yml` (`00-plan` accepts tags reachable from `main` or `release/vX.Y`). Cherry-pick the fix back to `main` via a normal PR.

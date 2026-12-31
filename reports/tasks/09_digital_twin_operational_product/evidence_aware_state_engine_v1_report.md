# Evidence-aware state v1 review log

PR #15 targets integration-product at 32c78cdfc66a236cf2d0d4d8377935d7ea9ea9d3. The isolated feature worktree excludes the dirty owner checkout, legacy integration branch and unmerged PRs #8, #12 and #13.

## Baseline audit · 2026-12-31

At de41cb4 the historical 13 focused checks did not exercise mixed scopes, losing holds between batches, stale-only work, rollback tampering or identical simulated values. All five counterexamples reproduced. Stale disagreements also disappeared. The earlier manifest included two unused paths and omitted frontend/start.mjs. Its EXACT claim and the historical receipt are superseded. Original files are preserved in Git history.

[Run 52936401997](https://github.com/nhat965/DALN_Sun/actions/runs/52936401997) passed baseline CI on merge ref d10f757ddbd74d288c0581bfef45769f9ddde987. The new engine and HTTP route were not tested remotely. The older vertical slice script and route were absent. The PR is back in draft for correction.

## Scope and limits

The manifest lists planned paths. Stage results and Git blob hashes will be reconciled against the actual diff before review. Governance documents missing from the product revision were read at the pinned historical integration revision. No import of those files or of PR #8 is needed.

SIMULATION_ONLY. Real replay stays NOT_RUN, ground truth stays BLOCKED and business impact stays CANDIDATE_OR_BLOCKED. The engine can advise review of a modeled shelf risk. It cannot order goods, assign a person or declare a sale.

## Rollback

Close the unmerged feature or revert the complete reviewed feature through a revert PR. Preserve existing branches and evidence. The change requires no migration.

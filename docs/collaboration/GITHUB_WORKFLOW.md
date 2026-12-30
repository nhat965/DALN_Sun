# SmartStore GitHub Collaboration Workflow

This workflow keeps two maintainers on one architecture, one contract set and one integration path.

## Branches

- `master` is the stable branch.
- `integration` is the shared integration branch.
- Feature branches are short-lived and start from `integration`.
- No direct pushes to `master` or `integration`.
- Every change enters through a pull request.

Recommended branch names:

```text
feat/runtime-<issue>
feat/evidence-<issue>
fix/storage-<issue>
fix/contract-<issue>
evidence/<store>-<session>
docs/<topic>
```

## Ownership

| Area | Primary owner | Required reviewer |
|---|---|---|
| `packages/spatial_foundation/` | runtime maintainer | evidence maintainer |
| `packages/retail_digital_twin/` | runtime maintainer | evidence maintainer |
| `packages/artifact_store/` | runtime maintainer | evidence maintainer |
| `frontend/` | runtime maintainer | evidence maintainer |
| `scripts/` and `configs/runtime/` | runtime maintainer | evidence maintainer |
| `research_library/` | evidence maintainer | runtime maintainer |
| `datasets/manifests/` | evidence maintainer | runtime maintainer |
| `configs/sources/` and `configs/research/` | evidence maintainer | runtime maintainer |
| `reports/tasks/*/real_data/` | evidence maintainer | runtime maintainer |
| `schemas/` | shared | both maintainers |
| `tests/contracts/` and `tests/integration/` | shared | both maintainers |
| `docs/ARCHITECTURE_LOCK.md` | shared | both maintainers |

The repository owner is currently `@nhat965`. Add the second maintainer to `.github/CODEOWNERS` after their GitHub username is confirmed.

## Issue lifecycle

```text
Backlog -> Ready -> In Progress -> Blocked -> Review -> CI -> Integrated -> Done
```

Every issue must define an owner, reviewer, scope, acceptance criteria, test command, receipt and rollback.

## Pull request gates

Every pull request must state:

- issue and objective
- files and contracts changed
- runtime path impact
- data and privacy impact
- targeted tests
- evidence or checksum receipt
- rollback procedure
- remaining blockers

Required checks are contract validation, relevant targeted tests, syntax, frontend build when applicable and External Staging for runtime changes.

## Contract-first sequence

When work crosses a boundary, merge in this order:

1. contract or schema
2. adapter
3. state or decision integration
4. API and dashboard
5. evidence and release receipt

A source adapter must not bypass the intake and evidence gate. A frontend change must not reimplement business logic from raw files.

## Data policy

Raw datasets, POS rows, inventory rows, PII, weights, checkpoints, caches and large generated outputs stay outside Git. Git stores manifests, checksums, license records, configuration and restore instructions.

Synthetic fixtures are valid for contract and staging tests. They never become real-store ground truth.

## Release sequence

```text
PR -> CI -> integration branch -> External Staging -> release receipt -> Release Candidate -> master
```

Runtime or configuration changes require a new Release Candidate. Historical Release Candidates and sealed receipts are immutable.

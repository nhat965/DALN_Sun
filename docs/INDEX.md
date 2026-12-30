# SmartStore Repository Index

This is the canonical reading index for the SmartStore repository. It helps maintainers and AI agents distinguish current implementation, locked architecture, research history and local-only artifacts.

## Read in this order

1. [AGENTS.md](../AGENTS.md)
2. [Architecture Lock](ARCHITECTURE_LOCK.md)
3. [Architecture configuration](../configs/architecture/smartstore-digital-twin-1.0.0.json)
4. [System baseline](SMARTSTORE_SYSTEM_BASELINE.md)
5. [Repository structure](REPOSITORY_STRUCTURE.md)
6. [Progress](PROGRESS.md) and [Decision Log](DECISIONS.md)
7. [Current state audit](CURRENT_STATE_AUDIT.md)
8. [Research and open-source register](RESEARCH_AND_OPEN_SOURCE.md)
9. [Testing](TESTING.md) and [Environment setup](ENVIRONMENT_SETUP.md)
10. [Cleanup inventory](REPOSITORY_CLEANUP_INVENTORY.md)
11. [Project handoff report](collaboration/SMARTSTORE_PROJECT_HANDOFF.md)

The current state audit is historical. It must not override newer code, receipts or status documents.

## Current product areas

| Area | Canonical location | Status |
|---|---|---|
| Product entrypoint | npm run product:start | implemented |
| React frontend | frontend/ | implemented for current product modes |
| Simulation and operational facade | packages/retail_dashboard/ | simulation and pilot readiness |
| Spatial foundation | packages/spatial_foundation/, packages/spatial_localization/, packages/spatial_mapping/ | research and engineering foundation |
| Spatial analytics | packages/anonymous_spatial_analytics/ | contract and research scope |
| Replay | packages/replay2d/ | offline replay scope |
| Dataset and source validation | packages/dataset_manifest/, packages/dataset_validation/ | implemented with source-specific gates |
| Perception and tracking | packages/person_detection/, packages/local_tracking/, packages/multi_camera_association/ | research-only and gate-controlled |
| Fusion and evaluation | packages/global_trajectory_fusion/, packages/evaluation_harness/ | research-only and evidence-limited |
| Contracts | schemas/, packages/contracts/ | versioned |
| Source manifests | datasets/manifests/, research_library/ | metadata and provenance |
| Receipts and reports | reports/ | large generated output remains local and ignored |

## Document status vocabulary

Use these states in reports:

- IMPLEMENTED
- IMPLEMENTED_WITH_WARNINGS
- PARTIAL
- RESEARCH_ONLY
- SIMULATION_ONLY
- BLOCKED
- NOT_EVALUATED
- HISTORICAL
- NOT_APPLICABLE

Do not convert a historical, synthetic or diagnostic result into a real-store release claim.

## Conflict resolution

When documents appear to conflict:

1. follow AGENTS.md
2. follow docs/ARCHITECTURE_LOCK.md
3. use the current branch status file when present
4. use docs/PROGRESS.md and docs/DECISIONS.md
5. treat older audit and checkpoint documents as historical evidence
6. inspect code, manifests and receipts before claiming a result

## Data boundary

Git contains source code, contracts, manifests, configuration, tests, license records and documentation.

Git does not contain raw video, POS rows, inventory rows, PII, model weights, checkpoints, feature caches, large generated reports or local review journals.

Synthetic fixtures are valid for contract and staging tests. They are never independent ground truth.

## AI handoff rule

An AI joining the project must first report:

- current branch and commit
- files read
- architecture layer it will touch
- data it will read
- data it will not read
- targeted test command
- expected receipt
- rollback plan

The AI may then open one bounded issue and one short-lived branch.
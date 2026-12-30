# Operational Vertical Slice v1 hardening

## Status

The vertical slice was isolated into branch feature/operational-vertical-slice-v1-hardening from clean base commit 49b73c7eb9edbc2f922743d20e460c6b999570d9. No local or remote ref named integration exists. origin/master is an ancestor, but it does not contain the current product runtime, so the current HEAD was used as the reproducible base and recorded as such.

The branch contains only the vertical slice implementation, the existing synthetic scenario dependency, route wiring, dashboard projection, focused tests, manifest and receipts. Existing dirty-worktree changes were not copied.

## Architecture

simulation source → canonical state → decision → alert → work queue → deterministic replay → dashboard → evidence receipt

The implementation remains under packages/retail_dashboard. It uses the existing store fixture and inventory-policy-v1 scenario. Observed state is deeply frozen, simulation is a derived copy, and both states carry lineage, freshness, geometry and calibration metadata.

## Contract hardening

- Decision remains INVENTORY_RISK_CANDIDATE, CANDIDATE and CANDIDATE_OR_BLOCKED.
- Alert remains OPEN for the normal candidate path and becomes HOLD_FOR_REVIEW for conflicts.
- Work items remain OPEN, retain priority, owner group, SLA due time, evidence state and replay reference.
- Missing source is BLOCKED. Stale source is blocked evidence. Missing lineage or evidence is rejected by validation.
- A malformed state cannot be exposed by the vertical-slice validator.

## Legacy route decision

/research/shelf.json is not present in the clean product server route table or the current architecture documentation. The compatibility test therefore asserts 404 NOT_SUPPORTED. The earlier 503 expectation was stale and was not changed to make unrelated tests pass.

## Evidence

- Manifest: reports/tasks/09_digital_twin_operational_product/operational_vertical_slice_v1_hardening_manifest.json
- Manifest SHA-256: 02b691279300255a728440cbaf3ef6a4eb177fc2d44755cb22ce51b0fcbc2ea3
- Input checksum: 971c0a5e38cb31dbfddf557f1316b435fbb90bd5319acc2f2d89a5d94cfa37ec
- Observed checksum before/after: eba92cd46f0a6b6f8c6d4029caeeb149a0e96e86976c19dbc75a249ede706d6d / eba92cd46f0a6b6f8c6d4029caeeb149a0e96e86976c19dbc75a249ede706d6d
- Simulated checksum: d125fdd43c41355c88caf079279e47cd517f654bc4a62c1f65ed28f8dcb69598
- Replay checksum: 014254d1b2d1f4b8328d31fd16f1bee35a9d559c2a14323f61f2b2fa0ce35578
- Receipt: reports/tasks/09_digital_twin_operational_product/operational_vertical_slice_v1_hardening_receipt.json

## Tests

- npm run test:operational-vertical-slice: 7/7 PASS
- npm run validate:manifests: PASS with existing metadata/calibration warnings
- npm run test:contracts: 19/19 PASS
- npm run frontend:build: PASS
- Node syntax checks for changed JavaScript modules: PASS
- Route smoke: /retail/operational-vertical-slice.json returned HTTP 200
- Legacy route compatibility: /research/shelf.json returned deliberate HTTP 404
- git diff --check: run with existing CRLF warnings documented, no EOL normalization

## Excluded files

The manifest records excluded runtime rewrites, packages/retail_digital_twin, raw/generated data, models, checkpoints, and all unrelated or unclassified dirty-worktree files. No POS, inventory, transaction rows, PII or handoff root was read. No ground truth was created.

## Release and rollback

Release remains SIMULATION_ONLY. realDataReplay is NOT_RUN, groundTruthRelease is BLOCKED and businessImpactRelease is CANDIDATE_OR_BLOCKED. Rollback is one commit revert, which removes only the listed vertical-slice files and leaves datasets, sealed receipts and release gates unchanged.

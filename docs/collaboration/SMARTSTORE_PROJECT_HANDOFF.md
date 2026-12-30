# SmartStore Project Handoff Report

Status: TEAM_HANDOFF_BASELINE_UPDATED
Latest owner-provided verification: 2026-12-30
Architecture version: smartstore-digital-twin 1.0.0
Repository: nhat965/DALN_Sun
Review baseline: integration at 9db595ce6ba9d444875ddd778a231b8c4d4fcf34
Default branch: master
Shared integration branch: integration

## 1. Purpose of this document

This document is the onboarding contract for a second maintainer or another AI agent. It explains what SmartStore is, which architecture is locked, which code exists in this GitHub repository, which claims are historical or external, how work must be divided, and how a change must be delivered.

The project goal is an operational Digital Twin for a retail store. The system should represent store state, zones, shelves, product groups, equipment, alerts, work queues and evidence over time. It should support deterministic replay and isolated simulation. It must help store operators decide what needs attention and why.

The system must not identify people, create persistent personal identities, infer demographics, profile customers, or join behavior across visits. Human movement research remains anonymous, camera-local and explicitly gated.

## 2. Mandatory instructions for any AI joining the repository

Before changing anything, read these files in this order:

1. AGENTS.md
2. docs/INDEX.md
3. docs/ARCHITECTURE_LOCK.md
4. configs/architecture/smartstore-digital-twin-1.0.0.json
5. docs/SMARTSTORE_SYSTEM_BASELINE.md
6. docs/REPOSITORY_STRUCTURE.md
7. docs/PROGRESS.md
8. docs/DECISIONS.md
9. docs/CURRENT_STATE_AUDIT.md
10. docs/RESEARCH_AND_OPEN_SOURCE.md
11. docs/TESTING.md
12. docs/ENVIRONMENT_SETUP.md
13. docs/REPOSITORY_CLEANUP_INVENTORY.md

Then inspect the current branch, current commit, working-tree status and the exact package files relevant to the requested change.

Do not invent a package, endpoint, metric, dataset, ground-truth label or release result. A path in an older report is not evidence that the path exists in the current repository. In particular, this GitHub baseline currently uses packages/retail_dashboard/ as the operational facade. packages/retail_digital_twin/ is a planned destination only and does not currently exist here.

Do not treat synthetic fixtures as real-store evidence. Do not read POS rows, inventory rows, personal data, private store files or external handoff roots unless an approved handoff is explicitly provided and the preflight contract allows the read.

Do not add face recognition, persistent identity, customer profiling, demographic inference, cross-visit linking, or unapproved re-identification. Do not change a release gate to make a test pass. Do not change the disk budget without explicit owner authorization, a scoped policy update and a receipt. Do not edit evaluator ground truth, calibration, geometry, checkpoints or sealed receipts to hide a failure.

Do not modify master directly. Work from integration or a short-lived feature branch, open a pull request, run the required checks and describe the exact scope.

Do not start production detector or tracker integration, add heavyweight production AI dependencies, or create a new architectural stage before the Phase 0 gates in AGENTS.md are satisfied. Prefer a tested vertical slice over a broad unfinished subsystem.

Every work session must report:

- current branch and commit
- files read
- architecture layer being changed
- data that will be read
- data that will not be read
- targeted test commands
- expected receipt or report
- rollback plan

## 3. Product definition

SmartStore has three controlled operating modes.

| Mode | Purpose | Evidence status |
|---|---|---|
| SIMULATION | deterministic synthetic store state and scenarios | contract and product testing only |
| RESEARCH | dataset-specific spatial, perception and tracking experiments | research or diagnostic evidence |
| RETAIL_PILOT | readiness and handoff validation for an approved real store | blocked until all handoff gates pass |

The target product flow is:

sources and approved handoff -> intake and evidence gate -> canonical adapters -> spatial world model and ShopMap representation -> Digital Twin state engine -> operational decision layer -> replay or isolated simulation -> evidence API and append-only review journal -> dashboard and reports

This is a responsibility map. It does not require microservices. Keep boundaries explicit and versioned while allowing a coherent modular monolith where that is the current implementation.

## 4. Locked architectural responsibilities

### Source and handoff boundary

This boundary accepts only manifests, ownership approval, de-identification proof, checksums, mapping versions, physical clock information, zone authorization and independent evidence required by the intake contract. It fails closed when the handoff is absent or incomplete.

### Intake and evidence gate

The gate validates path ownership, manifest integrity, file scope, privacy state, freshness, clock quality, mapping coverage, zone authority and evidence binding. It must return a structured blocker instead of scanning arbitrary filesystem paths or silently using a fallback.

### Canonical adapters

Adapters normalize source observations into versioned contracts. Each observation must retain source lineage, source version, event time, ingest time, timezone, clock quality, geometry or calibration version, freshness, confidence, privacy class and evidence status where applicable.

### Spatial foundation and ShopMap

The current spatial foundation is split among:

- packages/spatial_foundation/
- packages/spatial_localization/
- packages/spatial_mapping/

The repository does not currently contain a dedicated ShopMap package. ShopMap behavior must remain a clearly named responsibility inside the spatial foundation until a concrete package boundary and ADR are approved.

### State engine

The state engine must produce immutable, deterministic snapshots. Observed state is never rewritten by simulation. Every state transition retains lineage and quality metadata. A future dedicated package named packages/retail_digital_twin/ may be introduced only with a concrete consumer, an ADR, tests, and a migration plan. Until then, packages/retail_dashboard/ is the current operational facade.

### Operational decision layer

The decision layer turns qualified state into alerts, work queues, SLA candidates, business-impact candidates and review entries. Conflicting sources use HOLD_FOR_REVIEW or an equivalent explicit state. A candidate must never be presented as a verified business result.

### Replay and simulation

Replay is deterministic. Simulation uses a copied or derived state and has separate receipts and checksums. Simulation must not mutate observed state, close real work automatically or invent revenue impact.

### Evidence and review

Evidence reports are sanitized. The review journal is append-only, protects against duplicate or out-of-order records and does not allow an unapproved source to become ground truth. Receipts must be reproducible and checksum-verifiable.

### Dashboard and API

The dashboard exposes the current mode, freshness, clock quality, zone authorization, evidence status, release state, alerts, work queue, replay and simulation. Redaction is enforced at the API boundary and in the frontend.

### Artifact and storage lifecycle

Large data, raw video, POS rows, inventory rows, checkpoints, model weights, caches and generated evidence belong outside Git. Git tracks code, schemas, configuration, manifests, tests and small documentation. Any future artifact store must have a concrete lifecycle contract, checksum, restore test and rollback procedure before it is adopted.

## 5. Current repository map

| Area | Current path | Current status |
|---|---|---|
| Product entrypoint | npm run product:start | implemented |
| Frontend | frontend/ | current product modes and console |
| Operational facade | packages/retail_dashboard/ | simulation and pilot readiness |
| Spatial foundation | packages/spatial_foundation/ | engineering foundation |
| Localization | packages/spatial_localization/ | research and gated diagnostics |
| Mapping | packages/spatial_mapping/ | spatial representation foundation |
| Spatial analytics | packages/anonymous_spatial_analytics/ | anonymous and evidence-limited |
| Replay | packages/replay2d/ | offline replay scope |
| Source validation | packages/dataset_manifest/, packages/dataset_validation/ | source-specific validation |
| Detection | packages/person_detection/ | research-only |
| Local tracking | packages/local_tracking/ | research-only |
| Association | packages/multi_camera_association/ | research-only and gate-controlled |
| Fusion | packages/global_trajectory_fusion/ | research-only and evidence-limited |
| Evaluation | packages/evaluation_harness/ | controlled evaluation |
| Contracts | schemas/, packages/contracts/ | versioned contracts |
| Source metadata | datasets/manifests/, research_library/ | provenance and licensing |
| Scripts | scripts/ | validation and test orchestration |
| Reports | reports/ | small tracked reports only. Large generated output is local and ignored |
| Architecture lock | docs/ARCHITECTURE_LOCK.md and configs/architecture/smartstore-digital-twin-1.0.0.json | authoritative |

Research packages are retained intentionally because they preserve provenance and reproducibility. They are not automatically production modules.

## 6. Current state of implementation

Implemented or available in this GitHub baseline:

- deterministic simulation and product facade
- versioned contracts and manifest validation
- spatial foundation modules
- dataset-specific research adapters and validation
- replay2d offline scope
- anonymous spatial analytics scope
- frontend operational console
- CI checks for manifests, unit tests, contracts, frontend build and diff hygiene
- repository index, architecture lock and collaboration workflow

Known limits:

- no approved real POS handoff
- no approved real inventory handoff
- no real-store replay
- no released ground truth for behavioral retail metrics
- no production business-impact claim
- physical clock synchronization is not established for an approved pilot
- zone authorization and independent evidence are not generally available
- perception, association and fusion results remain dataset-specific research or diagnostic evidence
- the current repository is an SS-01 baseline and does not automatically include later external checkpoint claims from another checkout
- the historical RA-06 result of 558/603 with 45 generated-directory permission failures is historical evidence only

When a report from another working copy claims a newer operational product, verify its branch, commit, paths and receipts before using it as current repository state.

## 7. Data and release boundaries

A real-store activation requires all of the following:

- owner-approved external handoff root
- store and session identity
- POS package and inventory package
- de-identification review and receipt
- checksum and manifest validation
- versioned business-ID mapping
- physical clock verification for each source
- geometry and calibration version
- authorized zone polygons and authority record
- independent evidence package
- deterministic replay receipt
- rollback and restore validation

If any gate is missing, preserve:

- realDataReplay = NOT_RUN
- groundTruthRelease = BLOCKED
- businessImpactRelease = CANDIDATE_OR_BLOCKED

The system must not scan a missing or relative root, read transaction rows, use synthetic data as real ground truth, or silently fall back from an unavailable external provider. A budget change is valid only when it is owner-authorized, scoped to the intended policy, recorded by receipt and covered by budget tests.

## 8. Work division for two maintainers

### Maintainer A: runtime and product path

Own these areas:

- packages/retail_dashboard/
- packages/spatial_foundation/
- packages/spatial_localization/
- packages/spatial_mapping/
- packages/anonymous_spatial_analytics/
- packages/replay2d/
- frontend/
- packages/contracts/
- schemas/ when the change is runtime-facing
- scripts, configs and CI related to runtime
- future state-engine and artifact-store work after an ADR

Primary responsibilities:

- preserve the locked state semantics
- implement deterministic replay and isolated simulation
- keep observed and simulated state separate
- maintain API contracts and dashboard behavior
- add focused vertical slices with tests
- maintain staging, restore and rollback behavior
- report performance, failure modes and receipts

### Maintainer B: evidence and research path

Own these areas:

- research_library/
- datasets/manifests/
- source and license records
- configs/sources/ and evaluation configuration
- reports/tasks/ and evidence reports
- handoff guides and readiness documents
- research-only perception, association and fusion experiments

Primary responsibilities:

- source discovery and license verification
- dataset manifest and provenance maintenance
- POS and inventory handoff preflight
- de-identification and mapping review
- physical clock and zone authorization review
- independent evidence reconciliation
- dataset-specific experiment design
- blocker reports that explain why a metric cannot be released

### Shared ownership

Both maintainers must review:

- schemas and provider interfaces
- state semantics and lineage fields
- release gates
- storage and artifact policies
- cross-layer API changes
- architecture lock changes
- any change that could change privacy or evidence status

If the teammate account is not known, CODEOWNERS stays limited to @nhat965. Add a teammate only after the exact GitHub username is supplied.

## 9. Git and GitHub workflow

Branches:

- master is the stable branch
- integration is the shared integration branch
- feature branches are short-lived and scoped

Required flow:

1. Update from integration.
2. Read the architecture and state documents.
3. Create one feature branch.
4. Make one bounded change.
5. Add or update focused tests and a receipt if behavior or evidence changes.
6. Run the targeted checks locally.
7. Open a pull request into integration.
8. Wait for CI and review.
9. Merge only after the scope and receipts are clear.
10. Keep the master pull request draft until the integration branch is reviewed.

Do not mix source code changes with unrelated generated output. Do not force-push over another maintainer's branch. Resolve conflicts by preserving the architecture lock and sealed receipts.

## 10. Required verification

Baseline commands:

    npm ci
    npm run validate:manifests
    npm run test:unit
    npm run test:contracts
    npm run frontend:build
    npm --prefix frontend ci
    npm --prefix frontend test

Use the smallest relevant set first, then the full set when the change is ready. CI currently repeats the architecture parse, manifest validation, unit tests, contract tests, frontend build, frontend tests and git diff check.

A successful synthetic or staging test proves contract behavior. It does not prove real-store validity.

## 11. Definition of done

A change is complete only when:

- the changed responsibility is inside the locked architecture
- source, data and evidence boundaries are explicit
- contracts and schemas are versioned when needed
- observed state is immutable
- simulation is isolated
- privacy and redaction are preserved
- tests cover the behavior and the failure path
- receipts include source lineage and checksums where relevant
- no unapproved data was read
- no historical receipt was overwritten
- rollback is documented
- targeted tests and required CI pass
- documentation and the index are updated
- the final report states what changed, what was not changed, what remains blocked and how to reproduce the result

## 12. First recommended assignment for the teammate

The teammate should begin with evidence discovery and research inventory, not with a new runtime architecture.

Deliver one bounded pull request that:

1. audits available public retail or multi-camera datasets against the required SmartStore contracts
2. records license, store identity, camera count, calibration, synchronization, metric scale, behavior labels and annotation quality
3. excludes sources that cannot support the intended metric
4. proposes at most one dataset for the next controlled experiment
5. does not copy large data into Git
6. adds manifests, provenance and a blocker report
7. runs manifest and contract checks
8. updates the relevant documentation without changing release gates

The teammate must not label a public research dataset as a real SmartStore store, must not create ground truth from publisher output without an approved evidence policy and must not alter the operational facade during this first assignment.

## 13. First recommended assignment for the primary maintainer

The primary maintainer should own one vertical runtime slice after the handoff report is accepted:

- choose one existing simulation scenario
- connect source contract -> state snapshot -> decision candidate -> replay -> dashboard
- preserve immutable observed state
- provide a deterministic receipt
- keep the result explicitly SIMULATION_ONLY
- avoid creating a parallel architecture or renaming current packages without an ADR

## 14. Reporting format

Every pull request and work session must include:

- objective
- files changed
- architecture layer
- data boundary
- tests run and exact result
- receipt paths and hashes
- known limitations
- rollback procedure
- follow-up work

The project is successful when the operational Digital Twin gives store staff trustworthy, explainable and reversible decisions. More tests alone do not satisfy that goal. Each new test must protect a contract, a release gate or a user-visible vertical slice.

## 15. Latest verification snapshot

The following status comes from the latest owner-provided Release Candidate verification. It describes the external staging and canonical workspace used by the operational checkpoint. It must be kept separate from the GitHub source baseline above until the corresponding source and receipt files are present in this repository.

| Check | Result |
|---|---|
| Official External Staging Active Core | 639/639 |
| Fixture smoke | 82/82 |
| Clone restore Active Core | 639/639 |
| Cleanup | PASS |
| Raw manifest mismatch | 0 |
| Deterministic replay | PASS |
| Canonical diagnostic | WITHIN_INITIAL_BUDGET |
| Canonical logical bytes | 37,211,035,804 |
| Canonical cap | 40,000,000,000 |
| Canonical over-cap | 0 |

The latest Release Candidate is:

- candidate ID smartstore-rc-20261230132845000
- external root D:\\SmartStore_Archive\\2026-12-29\\smartstore_artifact_store\\v1\\release-candidate\\smartstore-rc-20261230132845000
- release manifest SHA-256 11269311368cba5e75db92d5a794e83f4ceb15806e057a81bfd3626fe96c59c4
- release report SHA-256 9ada4b8b1eab33dc481a4eb0771f5da9fc12a84c0a3f9c5d7578da1662728a71
- integrity SHA-256 f51fde00dd379f420b1251bc6903069fb501b74b3061793e0f851ae69630a442
- closure receipt SHA-256 64b6a9496e97aa74ec92b758859a01a9aaef9dbb04eaff9552c88ab6424ab55e
- source overlay SHA-256 afa6f2399977262d8d0c170546cac69585e7a54644f86cb5fc0341b7b332ba8c

The latest regression receipt records lifecycle 20/20, security budget 28/28, operational 102/102, contracts 41/41, Artifact Store 4/4, ShopMap 10/10, Pilot 89/89, Evidence 24/24, Decision layer 26/26, activation 11/11, frontend 163 pass with 2 skips, production build PASS, Browser QA PASS and runner-owned Market QA PASS.

These results prove that External Staging is the official product verification path. The owner-authorized 40 GB product budget places the canonical workspace within the initial budget. This does not validate a real store or change the separate 30 GB assumptions retained by research-only policies.

Real-store release remains:

- BLOCKED_PREFLIGHT
- realDataReplay = NOT_RUN
- groundTruthRelease = BLOCKED
- businessImpactRelease = CANDIDATE_OR_BLOCKED

The eight handoff blockers remain active. No approved handoff root was supplied. No POS row, inventory row, transaction row, personal data or new ground truth was read.

Canonical archive, relocation, compression and deletion remain blocked by owner approval. The 40 GB cap change affects the product Active Core policy only. Research-only policies that still use a 30 GB assumption remain unchanged. Historical Batch 1 and earlier Release Candidates remain unchanged. The CRLF warnings from scripts/run_test_suites.mjs are line-ending warnings. They are not trailing whitespace. No broad EOL rewrite should be performed without a separate approval.

## 16. Immediate work plan after this verification

The team should now prioritize architecture use over another broad test expansion.

### Maintainer A

Deliver one user-visible simulation vertical slice from source contract to state snapshot, decision candidate, replay, dashboard and deterministic receipt. Use External Staging as the product verification path. Keep the result explicitly SIMULATION_ONLY and do not claim real-store validity.

### Maintainer B

Produce one bounded public-dataset audit. Compare candidate sources against calibration, synchronization, metric scale, zone labels, behavior labels, licensing and provenance. Select at most one source for the next controlled experiment. Keep raw data outside Git and write a blocker report for every rejected source.

### Shared gate

Do not merge a new architecture, provider interface or schema change without a short ADR, a focused test, a rollback note and review by both maintainers.

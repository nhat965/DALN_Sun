# SmartStore Project Handoff Report

Document status: TEAM_HANDOFF_BASELINE  
Architecture version: smartstore-digital-twin 1.0.0  
Repository: nhat965/DALN_Sun  
Purpose: give a second AI enough context to understand the project, preserve the architecture and execute the evidence track without creating a parallel design.

## Instruction for any AI receiving this document

You are contributing to one existing SmartStore repository. Do not invent a second architecture, rename the repository structure, or create empty packages to match a diagram.

Before changing anything:

1. Read AGENTS.md.
2. Read docs/ARCHITECTURE_LOCK.md.
3. Read docs/collaboration/GITHUB_WORKFLOW.md.
4. Read docs/PROGRESS.md, docs/DECISIONS.md and docs/CURRENT_STATE_AUDIT.md.
5. Read the relevant dataset manifest and license register.
6. Inspect the current branch and working tree before trusting a report.
7. Run the smallest relevant test before running a larger test.

Every result must distinguish implemented code, synthetic evidence, research-only evidence, real-store evidence, blocked evidence and unexecuted work.

Do not:

- claim a test was run when it was not run
- present prediction as ground truth
- mix data, calibration or annotations from different sites
- read POS, inventory, transaction rows or PII without an approved handoff
- add face recognition, persistent identity, customer profiling or cross-visit linking
- change the budget cap or disable a guard to make a test pass
- install production AI dependencies while the architecture gate is closed
- start detector or tracker integration before the current P0-09 gate is accepted
- bypass the intake and evidence gate
- change master directly
- modify a sealed receipt or historical Release Candidate

## Project identity

SmartStore is an interdisciplinary retail Digital Twin project.

The product goal is to combine authorized store sources and provide operational support for:

- store readiness
- zone and shelf state
- product-group availability
- equipment status
- operational incidents
- alert reasoning
- work queues and SLA
- deterministic replay
- isolated A/B simulation
- independent evidence review

The product does not identify people. Camera observations are anonymous and session-scoped. Research packages involving tracking or association remain diagnostic or research-only unless their evidence gates are explicitly cleared.

## Current GitHub baseline

The repository currently represents the SS-01 system baseline with a RetailAction research scope and a simulation-first product facade.

Current product modes documented by the repository are:

| Mode | Current role | Evidence status |
|---|---|---|
| SIMULATION | synthetic store, sales, inventory, forecast proxy and operational scenarios | implemented for simulation |
| RESEARCH | RetailAction review, saved prediction artifacts, human review and selected spatial history | research/demo scope |
| RETAIL_PILOT | readiness checklist and source readiness | no connected real store |

Important repository facts:

- raw videos, weights, checkpoints, caches, generated output and secrets are outside Git
- the current product facade is packages/retail_dashboard/
- the repository does not currently contain an approved POS handoff
- the repository does not currently contain an approved inventory handoff
- real-store replay and business-impact release are unavailable without a valid handoff
- physical synchronization and physical accuracy remain separate from metadata alignment
- the historical RA-06 full regression record is 558/603 with 45 generated-directory permission failures. This is historical evidence, not a fresh run and not an algorithm score
- the newest architecture setup is on integration and is proposed for review through the open architecture PR

The current GitHub repository is the source of truth for work performed on GitHub. If an external checkpoint or another checkout claims additional packages or results, verify its branch, commit, paths, manifests and receipts before merging anything.

## Locked architecture

The canonical flow is:

```text
sources and handoff
  -> intake and evidence gate
  -> canonical source adapters
  -> ShopMap and spatial World Model
  -> Digital Twin State Engine
  -> Operational Decision Layer
  -> replay and isolated simulation
  -> Evidence API and review journal
  -> sanitized dashboard and reports
```

The current repository implements parts of this flow through existing packages. The target architecture is a responsibility map. It does not require ten services or a microservice rewrite.

### Layer responsibilities

| Layer | Responsibility | Current repository evidence |
|---|---|---|
| Sources and handoff | camera, POS, inventory, catalog, promotion, equipment, maintenance and operations input | manifests, configs and pilot-readiness code |
| Intake and evidence gate | privacy, checksum, mapping, clock, zone and independent evidence gate | dataset validation, pilot readiness and research manifests |
| Canonical adapters | normalize source-specific records | dataset, source and RetailAction adapters |
| ShopMap and World Model | store geometry, zones, shelves, cameras and calibration | spatial_foundation, spatial_localization, spatial_mapping |
| Digital Twin State Engine | deterministic observed snapshots and replay | partly represented by current replay and dashboard runtime. A dedicated State Engine package requires a concrete contract and ADR |
| Operational Decision Layer | fusion, conflict, events, alerts, work queue and business impact candidate | current dashboard and simulation modules. Expand only through contracts |
| Replay and simulation | deterministic replay and isolated what-if branches | replay2d and retail_dashboard simulation |
| Evidence API and journal | read-only evidence, review records and release state | current review and research product paths |
| Dashboard | sanitized operational UI | frontend and retail_dashboard |
| Artifact Store | external artifacts, manifests, restore and rollback | planned until a concrete implementation is introduced |

External handoff is fail-closed. It never silently falls back to synthetic data.

## State and evidence semantics

The following distinctions are mandatory:

- observed state versus derived state
- source record versus normalized record
- prediction versus ground truth
- synthetic versus real versus reconstructed
- metadata alignment versus physical synchronization
- computational localization versus physical accuracy
- diagnostic versus release evidence
- simulation state versus observed state

Every boundary record should preserve:

- storeId
- sessionId
- sourceId
- sourceVersion
- eventTime
- ingestTime
- timezone
- clockQuality
- geometryVersion
- calibrationVersion
- lineage
- freshness
- evidenceStatus
- confidence
- privacyClass

Observed state is immutable. The review journal is append-only. Simulation never mutates observed state. Business impact stays CANDIDATE or BLOCKED until independent evidence supports promotion.

## Repository structure

The current canonical structure is:

```text
SmartStore/
├── AGENTS.md
├── README.md
├── package.json
├── pyproject.toml
├── frontend/
├── packages/
│   ├── spatial_foundation/
│   ├── calibration/
│   ├── spatial_localization/
│   ├── spatial_mapping/
│   ├── multi_camera_iterator/
│   ├── person_detection/
│   ├── local_tracking/
│   ├── perception_geometry/
│   ├── multi_camera_association/
│   ├── global_trajectory_fusion/
│   ├── anonymous_spatial_analytics/
│   ├── replay2d/
│   ├── retail_dashboard/
│   ├── contracts/
│   ├── dataset_manifest/
│   ├── dataset_validation/
│   ├── evaluation_harness/
│   ├── ground_truth/
│   └── research-only packages
├── schemas/
├── configs/
│   ├── analytics/
│   ├── association/
│   ├── detection/
│   ├── evaluation/
│   ├── fusion/
│   ├── models/
│   ├── sources/
│   ├── spatial/
│   └── runtime/
├── datasets/
│   ├── examples/
│   ├── manifests/
│   ├── catalogs/
│   ├── raw/             ignored
│   └── processed/       ignored
├── research_library/
├── scripts/
├── tests/
├── docs/
└── reports/             generated output is generally ignored
```

The package names in the tree above are the current evidence-backed implementation. Do not replace them with a new directory layout without an ADR.

## Source of truth files

| File | Meaning |
|---|---|
| AGENTS.md | repository instructions and safety gates |
| docs/ARCHITECTURE_LOCK.md | normative architecture |
| configs/architecture/smartstore-digital-twin-1.0.0.json | machine-readable architecture lock |
| docs/MASTER_PLAN.md when present | north-star roadmap |
| docs/SYSTEM_ARCHITECTURE.md when present | architecture detail |
| docs/PROJECT_STATUS.md when present | current status |
| docs/PROGRESS.md | chronological implementation evidence |
| docs/DECISIONS.md | decisions and preserved limits |
| research_library/DATASET_INVENTORY.csv | dataset inventory |
| research_library/LICENSE_REGISTER.csv | license and rights register |
| datasets/manifests/ | source and asset binding |
| reports/ | receipts and reports |

If a file listed as optional is absent on the branch, report that absence rather than creating a duplicate source-of-truth document.

## Work division for two maintainers

### Maintainer A owns architecture and runtime

Primary paths:

```text
packages/spatial_foundation/
packages/spatial_localization/
packages/spatial_mapping/
packages/retail_dashboard/
packages/replay2d/
packages/contracts/
frontend/
scripts/
configs/runtime/
configs/storage/
```

Responsibilities:

- State and replay boundaries
- operational product runtime
- dashboard and API behavior
- external staging lifecycle
- artifact and restore strategy
- contract implementation
- CI and release receipts
- storage budget lifecycle

Acceptance:

- targeted contract tests pass
- external staging works
- deterministic replay remains stable
- frontend build and product checks pass
- no protected data or historical receipt changes
- runtime changes have rollback evidence

### Maintainer B owns data and evidence

Primary paths:

```text
research_library/
datasets/manifests/
datasets/catalogs/
configs/sources/
configs/research/
configs/evaluation/
reports/tasks/
docs/runbooks/
```

Responsibilities:

- source discovery and license review
- target store or public surrogate selection
- POS and inventory handoff
- de-identification receipt
- business-ID mapping
- physical clock verification
- zone authorization
- independent evidence
- readiness matrix
- evidence reconciliation
- real-data preflight

Acceptance:

- every source has provenance and rights status
- source/site/session boundaries are explicit
- no unrelated camera and POS sources are joined
- handoff package is complete before replay
- missing evidence stays blocked
- all claims have a receipt or are marked unverified

### Shared review

Both maintainers review:

- schemas
- provider interfaces
- State Engine semantics
- evidence gates
- storage policy
- release decision
- docs/ARCHITECTURE_LOCK.md
- configs/architecture/
- tests/contracts/
- tests/integration/

## GitHub workflow

Branches:

- master is stable
- integration is the shared integration branch
- feature branches start from integration
- no direct pushes to master or integration

Branch names:

```text
feat/runtime-<issue>
feat/evidence-<issue>
fix/storage-<issue>
fix/contract-<issue>
evidence/<store>-<session>
docs/<topic>
```

Pull Request must include:

- issue and objective
- changed paths
- contract or schema impact
- runtime path impact
- privacy and data impact
- targeted tests
- receipt and checksum
- rollback procedure
- remaining blockers

Merge order for boundary work:

```text
contract or schema
  -> adapter
  -> State Engine or decision integration
  -> API and dashboard
  -> evidence receipt
  -> release candidate
```

## Immediate work for the evidence maintainer AI

The evidence maintainer AI should start with the following sequence.

### Step 1

Inspect the current branch and confirm the actual paths.

Run:

```powershell
git status --short
git branch --show-current
git log -1 --oneline
node --version
npm --version
```

### Step 2

Read:

```text
AGENTS.md
docs/ARCHITECTURE_LOCK.md
docs/collaboration/GITHUB_WORKFLOW.md
docs/PROGRESS.md
docs/DECISIONS.md
docs/CURRENT_STATE_AUDIT.md
research_library/DATASET_INVENTORY.csv
research_library/LICENSE_REGISTER.csv
```

### Step 3

Build a source readiness matrix

For each candidate source, record:

- source name and revision
- site and session
- class real, reconstructed or synthetic
- license and usage scope
- local path or external handoff path
- checksum status
- store and product mapping
- timezone and physical clock status
- zone geometry and authority
- independent evidence
- intended test scope
- prohibited claims

### Step 4

Select one bounded evidence target

Select one store/session or one public surrogate that can be legally and technically verified. Do not combine datasets to manufacture a target-store package.

If no approved POS and inventory package exists, prepare the handoff request and adapter contract. Do not read transaction rows and do not create ground truth.

### Step 5

Prepare a handoff package design

The package must eventually contain:

```text
manifest.json
proofs/
  owner-approval
  de-identification
  mapping
  clock
  zone-authorization
  independent-evidence
checksums/
restore/
README.md
```

The package remains blocked until all required proofs are present.

### Step 6

Open a focused Pull Request

The PR should change only the evidence scope, manifest, handoff guide or adapter contract required for the selected source. It must not redesign the runtime architecture.

## Real-data activation gate

A real replay is allowed only when all of these are true:

- POS handoff exists
- inventory handoff exists
- owner approval exists
- de-identification review passes
- mapping is complete
- physical clock is verified
- zone authorization is present
- independent evidence is bound

When any item is missing:

- keep realDataReplay as NOT_RUN
- keep groundTruthRelease as BLOCKED
- keep businessImpactRelease as CANDIDATE_OR_BLOCKED
- do not scan the filesystem for guessed paths
- do not read rows
- do not fall back to synthetic data
- record the exact blocker

## Recommended baseline commands

Commands that do not require raw data:

```powershell
npm ci
npm --prefix frontend ci
npm run validate:manifests
npm run test:unit
npm run test:contracts
npm --prefix frontend test
npm run frontend:build
```

The test runner classifies unit, synthetic, security and real-dataset suites separately. A real-dataset suite must not be reported as executed when the raw assets are absent.

## Definition of done

A task is complete when:

1. the implementation remains inside the locked architecture
2. the correct contract and schema are used
3. the smallest relevant test passes
4. integration tests pass when a boundary is affected
5. evidence or receipt is recorded
6. privacy and provenance are explicit
7. rollback is documented
8. documentation is updated
9. no unapproved data was read or added
10. the result is reported with limitations

## Required final report from any AI

Every AI working in this repository must finish with:

```text
Objective
Files changed
Architecture layer
Contract or schema
Commands executed
Results
Receipt and checksum
Data read
Data not read
Blockers
Runtime path impact
Rollback procedure
Next bounded task
```

## Current priority

The next useful work is evidence readiness for one bounded store or legally approved surrogate, while Maintainer A keeps the runtime and staging path stable.

Do not expand the algorithm surface until the evidence path can prove that the operational Digital Twin consumes authorized, mapped, time-aligned and independently reviewed inputs.

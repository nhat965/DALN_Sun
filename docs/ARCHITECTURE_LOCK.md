# SmartStore Digital Twin Architecture Lock

Status: LOCKED_BASELINE  
Architecture ID: `smartstore-digital-twin`  
Architecture version: `1.0.0`  
Repository: `nhat965/DALN_Sun`  
Effective branch: `master` after integration of this setup

This document is normative. New work must extend this architecture through the existing contracts and module boundaries. A different architecture requires an Architecture Decision Record approved by both maintainers.

## Product objective

SmartStore is an operational Digital Twin for retail stores. It combines authorized camera, POS, inventory, catalog, promotion, equipment, maintenance and operations sources to support decisions about:

- store readiness
- zones and shelves
- product groups
- equipment
- operational incidents
- alerts
- work queues
- replay
- isolated A/B simulation
- independent evidence review

The product path does not identify people, create persistent customer identity, profile customers, link visits, or infer purchases for an individual.

## Canonical data flow

```text
Sources and handoff
  -> intake and evidence gate
  -> canonical source adapters
  -> ShopMap and spatial World Model
  -> Digital Twin State Engine
  -> Operational Decision Layer
  -> replay and isolated simulation
  -> Evidence API and review journal
  -> sanitized dashboard and reports
```

Artifact Store, manifests, checksums and rollback protect every boundary.

## Logical layers

### Sources and handoff

Supported source families are camera, POS, inventory, catalog, promotion, equipment, maintenance, operations and manual review.

External handoff is fail-closed. It never falls back to synthetic data. A source must have an owner-approved root, privacy decision, checksum, mapping, clock status, zone authorization and evidence status before real replay is allowed.

### Intake and evidence gate

The intake boundary validates:

- source identity and version
- store and session
- de-identification status
- checksums and sizes
- row or observation counts
- time range and timezone
- business-ID mapping
- physical clock status
- geometry and calibration version
- zone authorization
- independent evidence binding

Rejected input remains rejected in the receipt. The system does not silently coerce missing evidence into a passing state.

### Canonical source adapters

Adapters normalize source-specific data into versioned contracts. Each adapter exposes validation, normalization, provenance, freshness and evidence status. Source-specific fields stay behind the adapter boundary.

### ShopMap and spatial World Model

This layer owns store, zone, shelf, camera, equipment, geometry, calibration and spatial lineage. It may expose camera-local occupancy, density or path diagnostics. Physical behavioral metrics stay blocked until physical clock, authorized zones and independent evidence are available.

### Digital Twin State Engine

The State Engine is the single deterministic projection of observed state. It produces immutable snapshots and replay receipts. It does not mutate observations in place and it does not consume simulation output as observed state.

### Operational Decision Layer

This layer owns:

- source fusion
- conflict resolution
- operational events
- alert reasoning
- work queue
- SLA
- review journal
- business-impact candidates

Conflicting sources produce `HOLD_FOR_REVIEW`. Business impact remains `CANDIDATE` or `BLOCKED` until independent evidence permits a stronger state.

### Replay and simulation

Replay is deterministic and records source lineage, configuration and checksums. Simulation runs in an isolated branch of state. Simulation never changes observed state, closes real work automatically or invents revenue.

### Evidence API and dashboard

The API is the read boundary for state, evidence, freshness, alert, work queue, replay and release status. The frontend renders API responses and does not recreate business logic from raw files.

### Artifact Store

The Artifact Store owns externalized large artifacts, manifests, SHA-256 verification, restore and rollback. Raw datasets, PII, checkpoints and large generated outputs stay outside Git.

## State semantics

The following distinctions are mandatory:

- observed state versus derived state
- prediction versus ground truth
- synthetic versus real versus reconstructed
- metadata alignment versus physical synchronization
- computational localization versus physical accuracy
- diagnostic versus release evidence
- simulation state versus observed state

Every record that crosses a boundary must preserve source lineage, time quality, geometry or calibration version, freshness, evidence status and privacy class.

## Identity and privacy boundary

Camera tracks are anonymous and session-scoped. Cross-camera association, re-identification, customer or staff classification and unique visitor metrics remain diagnostic or blocked unless a separate approved evidence decision changes that status.

No face recognition, demographic inference, persistent identity or cross-visit linking may enter the product path.

## Canonical repository mapping

Existing paths remain canonical to preserve historical receipts and release artifacts.

| Responsibility | Current repository path | Target path when a concrete consumer exists |
|---|---|---|
| Spatial foundation and World Model | `packages/spatial_foundation/`, `packages/spatial_localization/`, `packages/spatial_mapping/` | Keep the existing boundaries |
| ShopMap | No dedicated `packages/shopmap/` package is present in this GitHub baseline | Add only with a contract and consumer |
| Operational product and pilot facade | `packages/retail_dashboard/` | `packages/retail_digital_twin/` may be introduced only through an ADR |
| Replay and research viewer | `packages/replay2d/` | Keep separate from observed state |
| Spatial analytics | `packages/anonymous_spatial_analytics/` | Extend through versioned contracts |
| Artifact Store | No dedicated package is present in this GitHub baseline | Add only when external artifact lifecycle is implemented |
| QA lifecycle | `scripts/run_test_suites.mjs`, `tests/` | Keep the existing test runner until a replacement is proven |
| Frontend | `frontend/` | Keep the existing entrypoint |
| Contracts | `schemas/`, `packages/contracts/` | One versioned contract registry |
| Runtime and source configuration | `configs/` | Keep existing paths |
| Entrypoints | `scripts/`, `frontend/start.mjs` | Keep existing entrypoints |
| Research and license registry | `research_library/` | Keep outside product runtime |
| Dataset manifests | `datasets/manifests/` | Keep raw and processed data outside Git |
| Documentation | `docs/` | This lock is normative |
| Receipts and reports | `reports/` | Keep large generated output ignored |

The current GitHub baseline is SS-01 and uses `packages/retail_dashboard/` for the product facade. The target operational Digital Twin layers are an architectural direction, not evidence that a `packages/retail_digital_twin/` package already exists. Do not create empty packages or perform a broad move solely to match the target tree.

## Contract rules

- Additive contract changes may use the current major version only when existing consumers remain valid.
- Breaking changes require a new schema version and compatibility tests.
- Every adapter must have contract tests and a deterministic fixture.
- Every release-affecting change must produce a receipt.
- The frontend must consume public API contracts rather than internal package files.
- No module may bypass the intake and evidence gate for external data.
- No module may write large runtime artifacts directly into Git-tracked source paths.

## Runtime and storage rules

- Persistent canonical data is measured under the configured budget policy.
- External staging is used for ephemeral Active Core fixture output.
- Staging output must have a run manifest and cleanup receipt.
- Budget guards must remain enabled.
- Cap, evaluator, ground truth, calibration, geometry and protected research artifacts cannot be changed to make a test pass.
- Archive, relocation, compression or deletion requires explicit owner approval, an independent backup manifest, checksum verification and a tested rollback.

## Release gates

A change is complete only after the applicable sequence passes:

```text
contract validation
  -> targeted tests
  -> integration tests
  -> External Staging
  -> evidence and checksum receipt
  -> restore or rollback verification
  -> Release Candidate
  -> status documentation
```

Real-store release additionally requires an approved handoff, de-identification, mapping, physical clock, zone authorization and independent evidence.

## Architecture change process

A proposal that changes layer ownership, state semantics, provider modes, public contracts, privacy scope, storage policy or release gates must:

1. open an issue
2. add an ADR under `docs/decisions/`
3. describe alternatives and migration
4. add or update contract and integration tests
5. receive review from both maintainers
6. update this lock and `configs/architecture/smartstore-digital-twin-1.0.0.json`

Historical research documents remain historical evidence. They do not silently override this lock.

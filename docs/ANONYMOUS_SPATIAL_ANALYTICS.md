# P2-04 Anonymous Spatial Analytics and Feature Extraction

Status: implementation `PASS_WITH_WARNINGS`; synthetic analytical correctness `PASS`; real path/temporal and per-camera observation occupancy `EVALUATED`; real zone/dwell/transition analytics `UNAVAILABLE_NO_AUTHORIZED_ZONE_GEOMETRY`; scientific accuracy `NOT_EVALUATED`.

## Scope and authority

P2-04 is an offline saved-artifact consumer of the corrected P2-03 Prediction Record/Artifact Manifest 1.1.0 bundle. Association remains the sole identity-link authority and fusion remains the sole position/trajectory producer. Analytics neither associates tracks, creates identities, modifies positions nor reruns inference. Global IDs remain anonymous, run/session scoped identifiers and are not unique-person claims.

The implementation is split between pure deterministic feature functions in `packages/anonymous_spatial_analytics/core.mjs`, secure artifact orchestration in `packages/anonymous_spatial_analytics/index.mjs`, versioned schemas in `schemas/`, and the `extract:analytics` CLI. No new runtime dependency is introduced.

```mermaid
flowchart LR
    A[P2-03 corrected bundle\n11 verified entries] --> B[Prediction Record 1.1.0\nfused positions + trajectories]
    B --> C[P2-04 validation and accounting]
    C --> D[Path + temporal features]
    C --> E[Per-camera occupancy observations]
    C --> F{Authorized same-site zone config?}
    F -- no --> G[Empty zone/dwell/transition artifacts\nUNAVAILABLE with exact reason]
    F -- yes --> H[Membership + dwell + transitions]
    D --> I[19-entry immutable bundle]
    E --> I
    G --> I
    H --> I
```

## Contracts and provenance

Analytics Record 1.0.0 is a strict Draft 2020-12 schema for `PATH_FEATURE`, `TEMPORAL_FEATURE`, `OCCUPANCY_OBSERVATION`, `ZONE_MEMBERSHIP`, `DWELL_INTERVAL` and `TRANSITION_EVENT`. Analytics Artifact Manifest 1.0.0 binds one record type, data mode, dataset scope, schema/version, availability, SHA-256, byte size, record count, ordering and `NEW_RUN_REQUIRED_NO_SILENT_OVERWRITE`. Zone Config 1.0.0 requires an explicit data mode, dataset/site/scene/session scope, coordinate frame/unit, geometry provenance, boundary/overlap policies and simple finite non-degenerate polygons.

Unknown versions and analytics manifest/record mismatches fail closed. Prediction Record 1.0.0 stays byte-identical and Prediction Record 1.1.0 semantics are unchanged. Every output carries dataset scope, analytics run, producer/config provenance and source trajectory references. The real run accepts only a `REAL` zone configuration within `configs/analytics`; synthetic geometry is test-only and cannot enter real outputs.

## Timeline, units and path definitions

The real evidence carries presentation timestamps with rational timebase `1/15360 second`. For timestamp ticks `t` and timebase numerator/denominator `n/d`, time in seconds is `t*n/d`. Frame indices are never converted directly to seconds and equal frame indices across cameras do not imply physical simultaneity.

For consecutive valid positions `p_i` in one Global ID, continuity segment, observed span, coordinate frame and timeline:

- observed path length is `sum ||p_i - p_(i-1)||` metres;
- observed duration is `sum (time_i - time_(i-1))` seconds for positive compatible intervals;
- net displacement is `||p_last - p_first||` metres;
- mean observed movement speed is path length divided by observed duration, otherwise explicitly unavailable for a zero denominator;
- observation coverage is valid positions divided by source observations in the represented span.

Missing observations split observed spans; continuity/session/identity/frame/timeline boundaries are never bridged. Non-monotonic timestamps and invalid timebases are rejected. Duplicate timestamps create an explicit zero-duration interval and contribute no duration or speed denominator. A singleton produces zero path/duration/displacement and unavailable mean speed. The last observation is never extrapolated. Values describe observed evidence, not a complete physical path or presence duration. Original positions are the default; smoothed positions require the explicit `SMOOTHED_DERIVED` mode and are never mixed with originals.

```mermaid
flowchart TD
    T[Trajectory point] --> V{Valid position and timestamp?}
    V -- no --> M[Mark missing; close observed span]
    V -- yes --> K{Same ID/session/segment/frame/timeline?}
    K -- no --> N[Start isolated span]
    K -- yes --> P[Add metre displacement and rational-time interval]
    P --> R[Path + temporal record]
    T --> O[Group camera + sensor + timeline + timestamp]
    O --> C[Count valid, active, missing, terminated and anonymous-ID observations]
```

## Occupancy semantics

Occupancy is an observation count at one camera, sensor, timeline and timestamp. It separately records valid positions, active track observations, missing-position evidence, terminated lifecycle observations and anonymous Global-ID observations. Missing evidence is not physical absence, terminated points are not valid positions, and the same anonymous ID is not asserted to be one independently verified physical person.

Unique-person occupancy is `UNAVAILABLE_NO_INDEPENDENT_IDENTITY_EVIDENCE`. Cross-camera simultaneous occupancy is `UNAVAILABLE_PHYSICAL_SYNCHRONIZATION_UNVERIFIED`. P2-04 does not sum unsynchronized cameras into a global simultaneous occupancy value.

## Zone membership, dwell and transitions

Polygons must be finite, simple, non-degenerate and scope/frame/unit compatible. Boundary membership is configurable as `INCLUDE` or `EXCLUDE`; overlapping zones use explicit `MULTI_MEMBERSHIP`. Malformed/self-intersecting geometry fails before publication. Uncertainty remains `UNKNOWN`; a point estimate can therefore be labeled `KNOWN_POINT_ESTIMATE_UNCERTAINTY_UNKNOWN` rather than acquiring fabricated confidence.

```mermaid
stateDiagram-v2
    [*] --> KnownOut: valid point outside all zones
    [*] --> KnownIn: valid point in one or more zones
    KnownOut --> KnownIn: observed entry interval
    KnownIn --> KnownOut: observed exit interval
    KnownIn --> KnownIn: same membership accumulates dwell
    KnownIn --> Changed: observed membership changes
    KnownIn --> Missing: missing/unknown evidence
    Missing --> KnownIn: new uncoupled observed interval
    KnownIn --> Terminated: lifecycle termination; no inferred exit
```

Dwell is attributed only when both endpoints of a positive compatible observed interval have the same zone membership. Missing/unknown intervals break dwell and are never bridged. Start/end visits are marked left/right censored. Crossing time is interval-censored between observations; no exact boundary interpolation or before/after extrapolation is performed.

Transitions distinguish `ENTRY`, `EXIT` and `OBSERVED_ZONE_CHANGE`, retain both bracketing timestamps/source references and suppress duplicate events. Missing/unknown evidence, continuity boundaries and termination do not imply a transition or physical exit.

The current Site03 evidence has no authorized same-site zone geometry because P2-02 remains blocked. Consequently the real zone-membership, dwell and transition JSONL artifacts contain zero records only as a representation of unavailability; their manifests and availability report state `UNAVAILABLE_NO_AUTHORIZED_ZONE_GEOMETRY`. This is not a measured zero.

## Synthetic analytical evidence

Twenty-nine deterministic `SYNTHETIC` tests cover the 28 required fixture groups: known straight/multi-segment paths, singleton and zero denominator, missing/continuity/frame/timeline/session boundaries, rational time, duplicate/non-monotonic timestamps, per-camera occupancy and lifecycle semantics, ambiguity preservation, valid/boundary/invalid/overlapping polygons, known and censored dwell, entry/exit/change and interrupted transitions, duplicate suppression, unknown uncertainty, original/smoothed provenance and deterministic replay. Analytical expected values are asserted. These tests establish implementation correctness, not Site03 scientific accuracy.

## Real operational result

Both pre-commit runs consumed `reports/generated/global-trajectory-fusion/p2-03-contract-postcommit-6ce5db9/`, verified its 11/11 entries and preserved upstream semantic SHA-256 `e70ad156c594a032bfc027c2fa10a8d8ca1a69f6ad8c770fbbe6cfa7079e13da` and bundle SHA-256 `f39c71d9a1fc4bcdf812abad0b333f3c1ce3210cd7919f53687762350f04d5f5`.

| Accounting/result | Actual |
|---|---:|
| Input fused positions | 189: 188 valid, 1 invalid |
| Input trajectory points | 197: 188 valid-position, 9 missing |
| Terminated lifecycle points | 3, included in the 9 missing |
| Global IDs / continuity segments | 7 singleton IDs / 10 segments |
| Input numeric uncertainty | 0 available; 189 fused and 188 valid-position states unknown |
| Path / temporal features | 7 / 7 |
| Represented path source observations | 194: 188 valid, 6 missing; 3 missing-only segments emit no path feature |
| Observed intervals | 181 |
| Sum of observed path lengths | 13.79873916151217 metres |
| Sum of observed interval durations | 12.066666666666665 seconds |
| Occupancy observations | 179 camera/timestamp groups |
| C0001055_v4 occupancy groups | 85; 83 valid/active, 2 missing, 1 terminated |
| C0001056_v2 occupancy groups | 94; 105 valid/active, 7 missing, 2 terminated |
| Real zone membership / dwell / transition records | unavailable; 0-record artifacts with explicit reason |

The seven path records have observed lengths `[0, 2.5154012620985866, 0.3982106328135186, 4.945512999611129, 3.839377510083188, 0.04009165657722659, 2.060145100328521]` metres and durations `[0, 4.533333333333333, 0.7999999999999998, 3.6666666666666665, 2.333333333333333, 0.1999999999999993, 0.5333333333333332]` seconds. These are operational features over saved predictions, not verified physical truth.

## Reproducibility and artifacts

Configuration `anonymous-spatial-analytics-1.0.0` has SHA-256 `2bafb0e5ef3b38067a10510fa6773620b67caf576d8a2252283da67f8a59473d`. Independent runs `p2-04-final-a-20261203` and `p2-04-final-b-20261203` reproduced normalized semantic SHA-256 `06f0f79d07ab63da81d2071e831cf692e2fbf74daba83d2f27608011a170a177` under `p2-04-semantic-1.0.0`. Their outer bundle hashes differ, as expected, because run identity/timestamps are preserved; their 19 entries are individually size/hash verified.

Each run publishes six JSONL artifacts and manifests, resolved configuration, availability/readiness, input/output accounting, operational evaluation, Experiment Contract, reproducibility record, run report and outer bundle manifest. Publication uses a temporary child directory and atomic rename. Existing output names fail closed.

```powershell
$env:SMARTSTORE_USE_PROJECT_TOOLS='1'
npm run test:analytics -- --json
npm run extract:analytics -- --evidence-run reports/generated/global-trajectory-fusion/p2-03-contract-postcommit-6ce5db9 --run-name <fresh-run-name> --json
```

## Security, privacy and downstream boundary

Authorization rejects unsafe run names, traversal, unauthorized roots, canonical symlink escape, oversized/malformed JSONL, non-finite values, invalid timestamps/geometry, unknown versions, manifest/record mismatch, hash/count/size mismatch, cross-session data and existing outputs. Failed execution does not publish a complete bundle. The repository does not add face recognition, demographic inference, persistent identity, cross-visit linking or customer identity claims.

```mermaid
flowchart LR
    A[P2-04 versioned anonymous features] --> B[P2-05 2D replay\nplanned]
    A --> C[P2-06 behavior baselines\nblocked on P2-01 compatible labels]
    B -. must preserve mode/timeline limits .-> D[Future offline consumers]
    C -. no intent profiling .-> D
```

P2-05 may consume the versioned path/temporal/occupancy artifacts and must preserve predicted/synthetic/ground-truth separation, unverified physical synchronization and the absence of CAD/zone claims. P2-06 also depends on P2-01 and remains planned. Scientific accuracy stays `NOT_EVALUATED` until independent compatible evidence exists.

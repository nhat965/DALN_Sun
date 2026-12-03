# P2-03 Global Observation and Trajectory Fusion

Status: implementation `PASS`; synthetic correctness `PASS`; real-data operational evaluation `EVALUATED`; real-data multi-camera fusion `NOT_EVALUATED_ZERO_DENOMINATOR`; scientific accuracy `NOT_EVALUATED`.

## Architecture and authority

P2-03 is an offline saved-artifact stage. Association remains the sole identity-link authority; fusion does not score candidates, tune P1-08 or create identity links. Node authorizes paths, verifies the complete 86-entry P1-10 input bundle, validates contracts and hashes, and publishes a new immutable output directory atomically. No Python worker or new dependency is required by this deterministic numerical baseline.

```mermaid
flowchart LR
    P110[P1-10 verified bundle] --> S[Spatial observations]
    P110 --> M[Local-to-global mapping]
    P110 --> A[Association decisions/accounting]
    S --> F[P2-03 geometric fusion]
    M --> F
    A --> F
    F --> FP[FUSED_POSITION]
    F --> TP[GLOBAL_TRAJECTORY_POINT]
    FP --> E[Operational evaluation + replay hash]
    TP --> E
```

`MATCHED/MERGED` is required before multiple local tracks may share a fusion group. `AMBIGUOUS` and `UNMATCHED` mappings remain singleton. Candidate scores never authorize merging. Dataset session, Global ID, frame, coordinate frame and unit compatibility fail closed.

## Contract evolution

Prediction Record 1.0.0 is immutable and remains byte-identical to the Phase 1 parent. The post-P2-03 review reproduced that the original strict validator rejects the new fields because payloads use `additionalProperties: false`; consequently the first P2-03 run's unchanged 1.0.0 identifier was not a compatible wire contract. Prediction Record and Artifact Manifest 1.1.0 now carry P2-03 method/config provenance, computational timeline and synchronization state, duplicate accounting, observed/derived state, reliability, uncertainty, spatial-consistency, smoothing provenance, lifecycle, missing reason, gap and continuity segment. Validation dispatches by declared version and fails closed for unknown or manifest/record-mismatched versions.

Missing trajectory points never contain a fused-position reference. Unknown uncertainty contains no covariance or numeric value. `HEURISTIC_RELIABILITY_NOT_CALIBRATED_PROBABILITY` is not an accuracy probability.

## Fusion algorithm

```mermaid
flowchart TD
    I[Authorized observations for one Global ID/frame] --> D[Sort by source record ID]
    D --> X[Suppress exact repeated source IDs]
    X --> C{Compatible session/frame/frame/unit?}
    C -- no --> R[Reject]
    C -- yes --> V{Valid positions}
    V -- one --> P[SINGLE_SOURCE_PASSTHROUGH]
    V -- multiple accepted merged --> W{All reliability weights available?}
    W -- no --> E[Equal-weight arithmetic mean]
    W -- yes --> Q[Explicit reliability-weighted mean]
    V -- zero --> N[INVALID without position]
    P --> S[Centered moving average, window 3]
    E --> S
    Q --> S
```

For positions `x_i`, equal-weight fusion is `x = sum(x_i)/n`. If every source supplies a positive explicitly defined reliability `w_i`, `x = sum(w_i*x_i)/sum(w_i)`; otherwise all weights fall back to one. Current real inputs expose no defensible measurement reliability, so every valid real position is a single-source pass-through.

Known independent isotropic standard deviations propagate as `sqrt(sum((a_i*sigma_i)^2))`, where `a_i=w_i/sum(w)`. Current real source measurement uncertainty is unavailable, so all 189 uncertainty states are `UNKNOWN`; no covariance is invented.

Exact duplicate source IDs with identical content are counted once. Conflicting duplicate content is rejected. Distinct camera observations are not duplicates.

Different-camera spatial disagreement has no calibrated acceptance threshold. For a multi-source group, 1.1.0 reports the maximum pairwise distance and marks consistency `UNASSESSED_NO_CALIBRATED_THRESHOLD`; it neither invents a threshold nor claims the arithmetic mean is spatially verified. Current real evidence has no multi-source group, so this limitation does not alter its numerical positions.

## Smoothing, missing state and continuity

The original position is preserved. A separate `smoothed_position` is a centered moving average over at most three available points inside the same Global ID and continuity segment. At a boundary it uses only points present within that segment. This is explicitly offline: a centered window may use the next observation. It carries `accuracy_effect: NOT_EVALUATED`; smoothing does not imply improved measurement accuracy. There is no Ground Truth tuning.

```mermaid
stateDiagram-v2
    [*] --> ACTIVE: valid observed/fused position
    ACTIVE --> ACTIVE: consecutive valid point
    ACTIVE --> MISSING: predicted track or invalid spatial evidence
    MISSING --> ACTIVE: new continuity segment
    ACTIVE --> TERMINATED: tracker termination
    MISSING --> TERMINATED: termination without position
    TERMINATED --> [*]
```

Interpolation is disabled. A missing point records duration in frames and either `MOTION_PREDICTED_WITHOUT_SPATIAL_EVIDENCE` or `INVALID_SPATIAL_OBSERVATION`. Missing observations break continuity. A frame gap greater than one also starts a new segment. Physical synchronization remains `UNVERIFIED`; source-frame equality is only computational alignment.

`observation_state` answers whether position evidence exists; `lifecycle_state` independently records active/missing/terminated tracker lifecycle. A missing point never references a fused position. It means absence of position evidence, not evidence that a person is physically absent.

## Synthetic correctness

Deterministic `SYNTHETIC` fixtures cover singleton and accepted merged groups, analytical equal/weighted means, duplicates/conflicts, overlapping cameras, ambiguous/rejected links, coordinate/unit incompatibility, invalid/missing/predicted observations, short/long gaps, termination, smoothing boundaries, unknown/known uncertainty, deterministic ordering/replay, conflicting ownership and cross-session isolation. These fixtures prove implementation behavior, not Site03 scientific accuracy.

## Real-data result

The historical runs `p2-03-final-a-20261203`, `p2-03-final-b-20261203` and `p2-03-postcommit-39d0be9` remain preserved with semantic SHA-256 `49e11f5b06f5d07e0f07eb3feeb734512ffe594063efe567a659ad07d79f39bb` under `p2-03-semantic-1.0.0`. Their numerical evidence remains valid, but their P2-03 wire fields used an incompatible unchanged 1.0.0 identifier and they are not the downstream contract reference.

Corrected runs `p2-03-contract-review-a-20261203` and `p2-03-contract-review-b-20261203` independently consumed `reports/generated/vertical-slice/p1-10-postcommit-fe56124/`. Both produced semantic SHA-256 `e70ad156c594a032bfc027c2fa10a8d8ca1a69f6ad8c770fbbe6cfa7079e13da` under `p2-03-semantic-1.1.0`, using configuration SHA-256 `d93cea70d507dc67d33fa5af97dcacac2efadc9f5fa88b7064a8dfb4a741af02`. All fused and smoothed numerical positions match the historical run.

| Accounting | Actual |
|---|---:|
| Verified P1-10 evidence entries | 86/86 |
| Spatial inputs | 189: 188 valid, 1 invalid |
| Motion-predicted track records without spatial evidence | 8 |
| Global IDs | 7, all singleton |
| Accepted links / ambiguous candidates | 0 / 2 |
| Fused-position records | 189: 188 valid pass-through, 1 invalid |
| Multi-source fused positions | 0 |
| Global trajectory points | 197 |
| Active / missing observation points | 188 / 9 |
| Terminated lifecycle points | 3 (all overlap the 9 missing observations) |
| Continuity segments | 10 |
| Smoothed positions | 188 |
| Interpolated positions | 0 |
| Numeric uncertainty available / unknown | 0 / 189 |

The multi-camera denominator is zero, so no multi-camera success percentage exists. Ground Truth is not an input. Scientific accuracy remains `NOT_EVALUATED`.

Post-review verification passed fusion 34/34, association 29/29, evaluation 18/18, contracts 18/18, security 72/72, full regression 402/402 and `phase0:verify` 402/402 with zero failure, skip or blocked check. The existing 21 dataset warnings remain explicit and non-blocking.

## Artifacts and security

Each fresh run contains bounded `fused-positions.jsonl`, `global-trajectory-points.jsonl`, their manifests, fusion and missing/continuity accounting, resolved configuration, Experiment Contract, operational evaluation, reproducibility record, run report and an 11-entry outer bundle manifest. Primary artifacts include SHA-256, byte size and record count. Publication uses a temporary directory followed by atomic rename and rejects an existing run name.

Authorization rejects traversal, canonical symlink escape, outside roots and oversized inputs. Malformed/partial JSONL, non-finite values, excessive records, hash/count mismatch, incomplete P1-10 evidence, missing inputs, conflicting mappings and already-existing outputs fail closed. The design reduces path abuse but does not claim race-free TOCTOU protection.

## Reproduction

```powershell
npm run test:fusion
npm run fuse:trajectories -- --evidence-run reports/generated/vertical-slice/p1-10-postcommit-fe56124 --run-name <new-run-name> --json
```

```mermaid
flowchart LR
    TP[Versioned anonymous trajectories] --> P204[P2-04 analytics-ready features]
    TP --> P205[P2-05 synchronized 2D replay]
    TP -. no backend contract yet .-> Future[Future offline consumers]
```

P2-04 and P2-05 must consume versioned artifacts rather than internal fusion objects. P2-04 now implements its separate anonymous analytics stage; no analytics or visualization is implemented inside P2-03.

P2-04 consumes valid `dataset_world` metre positions and presentation timestamps with rational `1/15360 second` timebase. It uses timestamp/timebase evidence within continuity segments, never bare frame indices or unverified cross-camera simultaneity. No zone geometry is present, so its real zone/dwell/transition groups remain explicitly unavailable and require a separately authorized, site-bound versioned input; synthetic zone fixtures do not authorize real zones.

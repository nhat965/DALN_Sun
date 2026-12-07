# Hybrid Multi-camera Association Baseline

Status: P1-08 implementation `PASS`; actual cross-camera matching `NO_ACCEPTED_MATCHES_AMBIGUITY_RETAINED`.

## Scope and safety boundary

P1-08 consumes only the accepted P1-05 local tracks, P1-06 spatial observations and P1-07 appearance records/embeddings for Perceive Site03 scenario 007. It never joins another site or dataset. All input records are `real` publisher assets or predictions derived from them; generated reports and visualizations are derived evidence, not new Ground Truth.

The output `global_track_id` is a random anonymous technical identifier scoped to one dataset session and processing run. It is not a customer identity, is not stable across runs or visits, and must not be used for face recognition, demographics, persistent profiles or cross-visit linking. Publisher Ground Truth does not enter association inference.

P1-08 associates tracklets only. Spatial duplicate fusion, smoothing and global trajectory generation remain P2-03 and are explicitly reported as `NOT_APPLICABLE_P2_03`.

## Baseline design

The deterministic offline baseline performs these steps:

1. validate complete upstream artifact manifests, hashes, counts, dataset scope, calibration/constraint signatures, appearance model/preprocessing signatures and observation references;
2. group canonical local-track records into camera-scoped tracklets and join spatial/appearance evidence by exact observation reference;
3. enumerate cross-camera candidates and require exact publisher source-frame-index overlap for this experiment;
4. apply temporal, geometry and motion gates before computing any soft cost;
5. aggregate each tracklet's appearance embeddings by arithmetic mean then L2 normalization;
6. compute `0.65 × normalized mean world distance + 0.35 × normalized cosine distance` when appearance is present;
7. run deterministic Hungarian one-to-one assignment with private unmatched columns; and
8. retain competing eligible assignments within the `0.05` cost margin as `AMBIGUOUS` rather than forcing a merge.

The source-frame convention is only `PUBLISHER_SOURCE_FRAME_INDEX_COMPUTATIONAL_ALIGNMENT`. Physical synchronization remains `UNVERIFIED`. The weights, 2 m geometry gate, 3 m/s motion gate and 0.65 maximum cost are `PROVISIONAL_UNCALIBRATED`; they were not tuned against publisher Ground Truth.

## Reproduce

Prerequisites are the accepted ignored artifacts for P1-05, P1-06 and P1-07 plus the project environment described in `ENVIRONMENT_SETUP.md`.

```powershell
$env:SMARTSTORE_PYTHON = '.\.venv\Scripts\python.exe'
$env:SMARTSTORE_USE_PROJECT_TOOLS = '1'
$env:PYTHONUTF8 = '1'
npm run associate:multicamera -- --run-name p1-08-baseline-accepted --json
npm run test:association
```

The command refuses missing, partial, mixed-scope, hash-mismatched, non-finite, signature-incompatible or over-limit evidence. It writes ignored artifacts below `reports/generated/multi-camera-association/<run-name>/`.

## Executed Site03 result

The accepted run consumed 197 local-track records and formed seven local tracklets. It joined 189 observed records, found one invalid spatial observation, retained 189 appearance-supported observations and generated ten cross-camera candidate pairs.

Candidate accounting was complete: four failed temporal overlap, two failed the geometry gate, two had insufficient aligned observations, and two were eligible. The eligible pairs had total provisional costs `0.415959` and `0.442223`; their difference is below the `0.05` ambiguity margin. Both therefore remained ambiguous. No cross-camera link was accepted, no conflict occurred, and the seven input tracklets produced seven anonymous singleton Global IDs. This negative result is retained rather than converting similarity into identity.

Implementation acceptance is separate from scientific accuracy. Scenario 007 has no compatible predicted-local-track-to-global-identity labels, so Global-ID accuracy, IDF1, HOTA, precision/recall and threshold quality are `NOT_EVALUATED`.

## Artifacts and interpretation

- `association-decisions.jsonl`: one canonical association decision per local tracklet;
- `candidate-accounting.jsonl`: every generated pair with gates, evidence, cost and decision;
- `local-to-global-mapping.jsonl`: explicit local-to-run-scoped anonymous mapping;
- `tracklets.jsonl`: bounded tracklet summaries and evidence coverage;
- `complete-accounting.json`: reconciliation counts;
- `prediction-artifact-manifest.json`, `experiment-contract.json`, `run-report.json`: provenance, integrity, environment, timing and limitations;
- `visualizations/candidate-evidence-matrix.png`: cost/gate outcome matrix, not an identity-probability plot; and
- `visualizations/world-space-association.png`: observed world points only, with no smoothing, interpolation, surveyed floor or fused trajectory claim.

The accepted output hashes are recorded in `run-report.json`. The association core took `0.171029 s`, the complete command took `1.421197 s`, and Python `tracemalloc` peaked at `9,801,720` bytes on the recorded AMD Ryzen 5 6600H CPU host. These are single-run implementation measurements, not real-time or production claims.

Acceptance verification passed association 29/29, security 64/64, full regression 335/335 and independent `phase0:verify` 335/335 with zero failure, skip or blocked check. Ruff, environment doctor, manifest validation, `pip check` and high-severity npm audit also passed; the audit reported zero vulnerabilities. Dataset validation retained the existing 21 legacy warnings.

## Limitations and next milestone

- physical camera synchronization is unverified;
- geometry uses the provisional publisher localization plane rather than an independently surveyed floor;
- weights and thresholds are not calibrated or optimized;
- one spatial observation is invalid and two tracklets have limited evidence;
- no compatible association accuracy Ground Truth exists; and
- P2-03 fusion/global trajectories are not implemented.

P1-09 subsequently supplied the reproducible compatibility/operational evaluation harness while preserving this negative association result. P1-10 is next and must orchestrate the accepted stages without changing these thresholds or identity semantics.

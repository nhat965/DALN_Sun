# Post-P1-09 Architecture Audit and Stabilization

Status date: 2026-12-02. Status: `CLOSED` after explicit semantic baseline 1.0.1 re-acceptance. Scope: architecture audit and minimal stabilization only. P1-10 and P2-03 are not implemented here.

## 1. Result and evidence boundary

The audited current system is an offline, artifact-first Node.js orchestration layer with narrow Python CV/numerical workers. Phase 0 and P1-01 through P1-09 are implemented. Scientific accuracy, physical camera synchronization, global spatial fusion, analytics and application runtime remain unavailable or planned.

The audit reconstructed behavior from tracked source, configuration, contracts, tests and ignored accepted artifacts. Documentation is supporting evidence, not the source of runtime truth. `IMPLEMENTED_AND_VERIFIED` below means executable code plus focused/current evidence; it does not imply scientific validation.

## 2. System context

```mermaid
flowchart LR
  Publisher[Perceive Site03 publisher assets\nreal, privacy processed] --> Repo[SmartStore offline repository]
  Repo --> Evidence[Ignored versioned prediction and evaluation artifacts]
  Evidence --> Reviewer[Researcher / independent reviewer]
  Repo --> Tools[Local Git, Node, CPython, FFmpeg, OpenCV]
  GT[Publisher floor-track GT\nevaluation only] --> Eval[Compatibility and operational evaluation]
  Evidence --> Eval
  Eval --> Reviewer
  Future[P1-10 orchestration\nPLANNED] -. must preserve contracts .-> Repo
  Fusion[P2-03 global spatial fusion\nPLANNED] -. not present .-> Evidence
```

## 3. Verified component architecture

| Component | Actual implementation and entry point | Inputs -> outputs | State and limitation |
|---|---|---|---|
| Manifest and physical validation | `packages/dataset_manifest`, `packages/dataset_validation`; `scripts/validate_manifest_schema.mjs`, `scripts/validate_dataset.mjs` | legacy/tracked manifest + authorized raw root -> semantic/physical readiness | IMPLEMENTED_WITH_LIMITATIONS: 21 retained legacy warnings |
| Video inspection/decoding | `packages/video_inspection`, `packages/video_decoding`; `scripts/inspect_mp4.mjs`, `scripts/decode_videos.mjs` | MP4 + stream contract -> packet/frame evidence and RGB stereo regions | IMPLEMENTED_AND_VERIFIED; physical sync remains unverified |
| Multi-camera iterator | `packages/multi_camera_iterator`; `scripts/iterate_multicamera.mjs` | decoding contract + bounded selection -> deterministic camera/sensor frame groups | IMPLEMENTED_AND_VERIFIED |
| Calibration/localization | `packages/calibration`, `packages/spatial_localization`, `packages/perception_geometry`; `scripts/verify_calibration.mjs`, `scripts/verify_spatial_localization.mjs`, `scripts/map_perception_geometry.mjs` | encoded bbox bottom center + source calibration/plane -> status-bearing world observation | IMPLEMENTED_WITH_LIMITATIONS: proxy contact point and no physical residual |
| Contracts | `packages/contracts`; JSON Schemas under `schemas/` | records/manifests/experiments/evaluations -> structural and semantic validation | IMPLEMENTED_AND_VERIFIED |
| Detection | `packages/person_detection`; `scripts/detect_persons.mjs` | decoded RGB sensor frames + approved YOLOX ONNX -> canonical detections | IMPLEMENTED_WITH_LIMITATIONS: no compatible bbox GT |
| Local tracking | `packages/local_tracking`; `scripts/track_persons.mjs` | saved detections -> camera/sensor/run-scoped ByteTrack observations | IMPLEMENTED_WITH_LIMITATIONS: no local identity accuracy GT |
| Appearance | `packages/appearance_reid`; `scripts/extract_appearance.mjs` | observed tracks + original detection crops + OSNet ONNX -> 512-D L2 embeddings and references | IMPLEMENTED_WITH_LIMITATIONS: descriptive evidence, no identity decision |
| Hybrid association | `packages/multi_camera_association`; `scripts/associate_multicamera.mjs` | tracks + spatial + appearance -> tracklets, candidate accounting, decisions and anonymous mapping | IMPLEMENTED_WITH_LIMITATIONS: provisional gates and zero accepted real links |
| Evaluation | `packages/evaluation_harness`; `scripts/evaluate_baseline.mjs` | frozen accepted artifacts + normalized publisher GT -> readiness, operational metrics, Evaluation Results and baseline evidence | IMPLEMENTED_WITH_LIMITATIONS: 0 eligible scientific metrics |
| Global spatial fusion | Prediction contract extension only | no runtime input/output | PLANNED (P2-03) |
| P1-10 vertical-slice command | roadmap only | no command exists | PLANNED |
| Analytics/application/digital twin | design documents and separate Site08 STL audit only | no Site03 application runtime | PARTIALLY_IMPLEMENTED or PLANNED by layer |

```mermaid
flowchart TB
  subgraph Node[Node.js authority and orchestration]
    Manifest[manifest + authorized-root validation]
    Contracts[Prediction / Artifact / Experiment / Evaluation contracts]
    DetectorN[person_detection orchestrator]
    TrackerN[local_tracking orchestrator]
    GeometryN[perception_geometry orchestrator]
    AppearanceN[appearance_reid orchestrator]
    AssociationN[multi_camera_association orchestrator]
    EvaluationN[evaluation_harness]
  end
  subgraph Python[Narrow Python workers]
    Decode[video decode + iterator]
    DetectorP[YOLOX OpenCV DNN]
    TrackerP[ByteTrack NumPy]
    GeometryP[polynomial ray + plane intersection]
    AppearanceP[OSNet OpenCV DNN]
    AssociationP[tracklet gates + Hungarian assignment]
  end
  Manifest --> Decode
  Contracts --> DetectorN --> DetectorP
  DetectorP --> TrackerN --> TrackerP
  TrackerP --> GeometryN --> GeometryP
  TrackerP --> AppearanceN --> AppearanceP
  GeometryP --> AssociationN
  AppearanceP --> AssociationN --> AssociationP
  AssociationP --> EvaluationN
  Contracts --> EvaluationN
```

Node authorizes roots, validates manifests/contracts and publishes artifacts. Python receives JSON requests through bounded child processes and performs decoding/numerical/model work. There is no database, service bus or network inference dependency.

## 4. End-to-end artifact lineage

```mermaid
flowchart LR
  MP4[2 cameras x 100 sensor0 frames] --> Det[360 detection records]
  Det --> Track[197 local-track records]
  Track -->|189 OBSERVED| Spatial[189 spatial records\n188 valid + 1 invalid]
  Track -->|189 OBSERVED| App[189 appearance records\n189 embeddings]
  Track -->|8 motion predicted retained only in tracking| Accounting[explicit ineligible accounting]
  Track --> Tracklets[7 camera-scoped tracklets\n2 left x 5 right]
  Spatial --> Tracklets
  App --> Tracklets
  Tracklets --> Candidates[10 cross-camera candidates]
  Candidates --> Decisions[7 tracklet decisions]
  Decisions --> Mapping[7 anonymous singleton mappings]
  Mapping --> Eval[8 operational diagnostics]
  GT[910 publisher floor points\n200 in frame intersection] --> Eval
  Eval --> Ready[24 scientific readiness records\n17 incompatible + 7 insufficient]
```

Count differences are contract-valid filtering, not dropped data:

- 200 requested camera/sensor frames were processed; detection emits one record per detected object, hence 360 records.
- ByteTrack emits 197 track observations: 189 detection-supported `OBSERVED` and eight `MOTION_PREDICTED` records.
- Geometry and appearance accept only observed records. Geometry preserves one invalid calibrated-domain outcome; appearance produces 189 embeddings independently of spatial validity.
- Seven unique scoped local-track identities form seven tracklets. Camera `C0001055_v4` contributes two and `C0001056_v2` contributes five, giving the complete Cartesian 2 x 5 = 10 candidate set.
- One association decision and one local/global mapping are emitted per tracklet, so both contain seven records.

Camera, sensor, dataset/session, source frame index, rational timestamp provenance, coordinate frame/unit, local tracker run and artifact revision remain explicit across boundaries. Source-frame equality is computational alignment only.

## 5. Hybrid association decision flow

```mermaid
flowchart TD
  Pair[Cross-camera tracklet pair] --> Overlap{Source-frame overlap?}
  Overlap -- no --> TemporalReject[UNMATCHED: temporal rejection]
  Overlap -- yes --> Enough{Minimum aligned observations?}
  Enough -- no --> Insufficient[UNMATCHED: insufficient evidence]
  Enough -- yes --> Geometry{Mean distance <= 2 m?}
  Geometry -- no --> GeometryReject[UNMATCHED: geometry rejection]
  Geometry -- yes --> Motion{Motion evidence valid and <= 3 m/s?}
  Motion -- no --> MotionReject[UNMATCHED / insufficient]
  Motion -- yes --> Cost[0.65 geometry + 0.35 appearance\nor geometry-only when appearance missing]
  Cost --> Max{Cost <= 0.65?}
  Max -- no --> CostReject[UNMATCHED]
  Max -- yes --> Hungarian[Deterministic one-to-one assignment]
  Hungarian --> Conflict{Competing eligible edge shares source or target\nand cost delta <= 0.05?}
  Conflict -- yes --> Ambiguous[AMBIGUOUS; no merge]
  Conflict -- no --> Matched[MATCHED]
```

The real eligible edges cost `0.4159590167` and `0.4422233547`. They share the same source tracklet (`C0001055_v4/sensor0/.../2`), so they are actual assignment competitors; their delta `0.0262643380` is within the frozen `0.05` margin. The algorithm therefore correctly marks both candidates and all three involved tracklets ambiguous. Seven singleton run-scoped Global IDs are retained. No threshold was changed.

The association module imports the tracker's private `_linear_assignment` helper. This is a concrete internal coupling but not a current correctness defect; extraction or promotion should happen only with an API-level regression test, not as speculative refactoring in this pass.

## 6. Evaluation and Ground Truth isolation

```mermaid
flowchart TB
  Config[Frozen evaluation config\naccepted SHA-256 anchors] --> Verify[Canonical containment + report/manifest/artifact integrity]
  Pred[Accepted P1-04..P1-08 artifacts] --> Verify
  GTraw[Publisher GT under authorized root] --> Normalize[Deterministic P1-02 normalization]
  Normalize --> Compat[Temporal/spatial/identity/annotation compatibility audit]
  Verify --> Compat
  Compat --> Operational[8 numerator/denominator operational diagnostics]
  Compat --> Registry[24 scientific readiness records]
  Registry --> Results[0 evaluated; no value or unit]
  Operational --> Canonical[Semantic canonicalization 1.0.1]
  Results --> Canonical
  Canonical --> Compare[Two-replay hash + accepted baseline comparison]
  Compare --> Atomic[Temporary directory then atomic rename]
  GTraw -. forbidden from inference/tuning .-> Pred
```

Ground Truth is loaded only inside `evaluation_harness`; P1-08 experiment inputs contain no GT. The publisher labels contain floor-plane points and anonymous publisher tracks, not per-camera boxes or local/predicted-global correspondence. Nearest-neighbor pseudo-labeling is forbidden. Operational coverage is never converted into scientific accuracy.

## 7. Findings and stabilization

| ID | Severity | Evidence and actual behavior | Correction / disposition | Blocks P1-10? |
|---|---|---|---|---|
| POST-ARCH-001 | HIGH | `normalizedEvaluation` included the current repository revision. At committed P1-09 HEAD, `npm run test:evaluation` failed 14/15: current `3d1451...` versus accepted `d61f68...`, although artifacts and metric semantics were unchanged. | Semantic protocol 1.0.1 excludes source repository revision while preserving it in Experiment Contract/baseline provenance. A regression test proves revision invariance. Candidate `8e8e6c62...e177` was explicitly re-accepted; historical 1.0.0 remains immutable. | Fixed and closed. |
| POST-ARCH-002 | HIGH | Configuration named accepted report paths but did not contain immutable report/manifest/artifact anchors. A mutually modified report-manifest-artifact chain could be internally consistent and accepted. | Pin SHA-256 for five reports, five manifests, five primary artifacts and four auxiliary artifacts. Runtime comparisons fail closed; focused tests cover hash drift. | Fixed. |
| POST-ARCH-003 | MEDIUM | Evaluation source snapshot hashed only `git status` text for dirty trees, not tracked diff or untracked file content. | Snapshot now checks Git command success and hashes status, binary diff and bounded filesystem evidence for untracked regular files; symlink evidence fails closed. | Fixed. |
| POST-ARCH-004 | MEDIUM | Association imports private tracker helper `_linear_assignment`; person detection similarly consumes a private video-decoding memory helper. These internal imports create change coupling. | Deferred. Current behavior is tested and extracting a shared infrastructure package would be a broader refactor without P1-10 evidence. | No. |
| POST-ARCH-005 | LOW | README, architecture alignment, system architecture and P1-08 document contained stale P1-08/P1-09-next or contracts-only statements. | Canonical documentation updated to actual P1-09/P1-10 status and this verified map. | Fixed. |
| POST-ARCH-006 | LOW | Evaluation bundle manifest covers scientific/operational outputs and visualizations but not its own file, Experiment Contract or run report; those are referenced separately. | Documented as a packaging boundary. Avoid cyclic self-hashing; P1-10 may define an outer run envelope if concrete consumers require it. | No. |

No circular dependency, cross-site asset mix, mutable identity store, import-time model execution, network inference, threshold drift or GT-to-inference path was found. Generated reports, raw data, tools, models, caches and secrets remain ignored.

## 8. Security and privacy boundaries

- Dataset/model/generated inputs are constrained to authorized roots using lexical and canonical containment; symlink escapes have required security fixtures.
- JSONL must be newline-complete, bounded by bytes/records and contract-valid. Non-finite coordinates, embeddings and metric values fail closed.
- Evaluation run names are single safe path segments. Existing output directories cannot be overwritten. Temporary output is recursively cleaned only at the exact generated child path, then published by rename.
- Accepted evaluation inputs now have tracked SHA-256 trust anchors in addition to their internal manifests.
- Appearance features are session-ephemeral; crops are not persisted. Anonymous Global IDs include processing-run scope and are not stable identities.
- No face recognition, demographic inference, persistent profiles, cross-visit linking or external upload exists.
- Filesystem authorization is not claimed race-free against TOCTOU; this remains an explicit limitation.

## 9. Current versus target architecture

Current: validated Site03 data -> bounded decode/iterator -> detector -> local tracker -> independent geometry and appearance evidence -> tracklet candidate accounting -> ambiguity-preserving anonymous mapping -> compatibility/operational evaluation.

Planned, not present:

- P1-10: one evidence-complete orchestration command over the approved subset;
- P2-01: a compatible scientific evaluation source;
- P2-03: duplicate suppression, spatial fusion and global trajectories;
- analytics, synchronized replay, same-site layout/digital twin, API/database/UI/POS runtime.

The stabilization change and semantic baseline re-acceptance decision are now recorded, so the actual P1-10 roadmap prerequisites are satisfied and P1-10 is `READY` to start. Its implementation remains `PLANNED`. P1-10 must not change thresholds, rerun models for favorable outcomes, or reinterpret operational ratios as accuracy.

## 10. Verification record

Executed acceptance evidence: association 29/29, evaluation 17/17, contracts 18/18, security 68/68, full regression 356/356 and independent `phase0:verify` 356/356, with zero failed, skipped or blocked checks. Manifest validation passed; full dataset validation remains `READY WITH WARNINGS` with the same 21 legacy warnings. Environment doctor reported zero required failures. Ruff, `pip check`, `npm audit --omit=dev` and `git diff --check` passed; npm reported zero vulnerabilities. The accepted P1-08 and P1-09 directories are read-only evidence and were not overwritten by this stabilization.

Closure evidence revalidated accepted candidate `8e8e6c62...e177` under `p1-09-semantic-1.0.1`, created the separate ignored run `p1-09-baseline-accepted-1.0.1`, preserved historical `d61f6899...bb5`, and made fresh semantic comparisons return `MATCH`. Evaluation 17/17, security 68/68, full regression 356/356, `phase0:verify` 356/356 and `git diff --check` passed. Project-local FFmpeg 9.1 and provisioned portable Python were used. The local `.venv` currently points to a removed workstation Python installation; this non-blocking workstation limitation was documented and not repaired during baseline closure.

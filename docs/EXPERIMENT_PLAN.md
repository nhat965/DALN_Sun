# Experiment and Evaluation Strategy

P1-09 executes the compatibility gate and operational protocol. It validates fixed accepted artifacts, classifies 24 scientific metrics without numeric placeholders, computes eight explicit operational ratios and verifies two normalized semantic replays. Current scientific status is `NOT_EVALUATED`: no per-camera bbox/local-track GT, no independent prediction-to-publisher correspondence, unverified physical synchronization and no P2-03 fused trajectories. The harness PASS must not be reported as scientific benchmark acceptance.

P1-08 evaluates association implementation readiness, not identity accuracy: it replays fixed accepted P1-05/P1-06/P1-07 artifacts, validates their integrity/signatures, accounts for every pair, applies fixed provisional gates/costs and retains ambiguous outcomes. Publisher Ground Truth is excluded from inference and threshold selection. The accepted run has two eligible ambiguous pairs and zero accepted links; Global-ID accuracy is `NOT_EVALUATED` because compatible identity labels do not exist. Physical synchronization is `UNVERIFIED`, and P2-03 fusion is outside the run.

P1-07 evaluates implementation readiness only: fixed P1-05 observations, one OSNet x0.25 revision, exact crop/preprocessing, 512-D L2 output, artifact replay, runtime and descriptive cosine distributions. Publisher GT, spatial proximity, thresholds and identity matches are excluded from inference and evaluation.

P1-06 is deterministic saved-artifact replay: fixed P1-05 tracks/detections, one bottom-center policy, verified calibration/constraint revisions, complete outcome accounting, contract/integrity checks and descriptive spatial inspection. Ground truth, tuning, accuracy metrics and cross-camera identity are excluded.

## Research questions and limits

Primary question: under privacy-processed, calibrated retail video, does combining geometry, time, topology, motion, observation quality, and optional appearance improve anonymous session-scoped multi-camera association over independent-camera and single-evidence baselines?

Secondary questions:

1. Does source-verified fisheye localization improve association and trajectory quality relative to an appearance-only or time-only baseline?
2. How much does privacy processing/domain shift affect detector, tracker, and appearance evidence?
3. Can uncertainty/confidence-aware gating reduce false merges without unacceptable fragmentation?
4. Which failures come from detection, local tracking, localization, synchronization assumptions, or association?

This is a proposed integration study, not yet a novelty claim. Literature review must establish any claimed research gap. P1-04 has run a detector correctness baseline, but no compatible accuracy evaluation or controlled model comparison has run.

## Experiment contract

P1-03 implements the metadata boundary as Experiment Contract 1.0.0, Prediction Artifact Manifest 1.0.0, and Evaluation Result 1.0.0. The first records dataset/source/component/configuration/environment/execution state; the second binds one typed JSONL artifact to data mode, scope, completion, checksum, size, and record count; the third prevents an unavailable metric from being represented as zero. See `PREDICTION_AND_EXPERIMENT_CONTRACTS.md`.

P1-04 now records detector/decode timing, throughput and process working set in an ignored run report. Metric computation remains a later responsibility and P1-03 itself contains no fabricated performance record.

Every run records:

- experiment ID and purpose;
- Git revision and dirty status;
- dataset/site/session/scene revision, manifest hash, asset provenance and license;
- train/validation/test split and leakage checks;
- model/code/weight revisions, hashes and licenses;
- full configuration, random seed and deterministic settings where applicable;
- OS, CPU, GPU, VRAM, RAM, Python/runtime/dependency versions;
- camera count, frame range, input resolution, batch/workers and processing mode;
- warm-up protocol, end-to-end latency, throughput and peak memory definition;
- raw predictions, raw metric output, summary, failures and artifact hashes.

Reports include negative results. Test data is never used to tune weights or thresholds. Runs with materially different inputs, detectors, splits, preprocessing, or hardware are not presented as controlled ablations.

## Ground-truth compatibility gate

Before a metric runs, its required observation and coordinate semantics are matched to actual labels. Scenario 007 has global floor trajectories but no per-camera 2D boxes. Therefore detector AP and conventional image-box HOTA/IDF1 are `NOT EVALUATED` on this scenario unless an independently approved compatible annotation source is added. Ground truth is never substituted into a predicted pipeline to make it appear accurate.

P1-02 provides 910 typed `GROUND_TRUTH_TRAJECTORY_POINT` records from two anonymous publisher tracks. Each retains the raw tuple, source hash/revision, source grid, publisher-plane metres and derived frame time. P1-01 association is permitted only as `PUBLISHER_SOURCE_FRAME_INDEX_EVALUATION_JOIN`; it is not physical synchronization and never injects Ground Truth into inference. The current capability matrix leaves detection/local image tracking not ready, global/world trajectory contract-ready but not evaluated, and physical localization not evaluated.

Numerical pixel/ray round trips, reprojection residuals, and physical localization error are separate. Metadata-aligned frame indices are not physical synchronization proof. World-space positions are not passed into an image-box metric adapter.

## Staged evaluations

### Geometry and localization

P0-09 evaluates synthetic numerical correctness, invalid-state handling, real transform/constraint coverage, and any compatible independent correspondences. When supported, report position MAE/RMSE/median/percentiles, reprojection residual, success/invalid rate, and uncertainty calibration with units and sample count. Otherwise report the physical metric `NOT EVALUATED` and why.

### Detection

The pinned first baseline is YOLOX-Tiny `0.1.1rc0` on original distorted sensor regions, CPU FP32 batch one. P1-04's deterministic Site03 subset reports successful/empty/failed inference, confidence distribution, latency, throughput and working set only. Precision, recall and AP/mAP remain `NOT_EVALUATED` because compatible per-camera boxes do not exist. A second detector or transformed-view comparison requires a measured gap and compatible labels.

### Local tracking

Primary candidate: detector outputs plus a ByteTrack adapter. BoT-SORT is a later comparison, with camera-motion compensation disabled unless measured evidence supports it. Candidate metrics are HOTA, IDF1, MOTA, ID switches, fragmentation, and runtime, only on compatible annotations.

P1-05 executed the ByteTrack baseline on two independent real camera/sensor scopes for frames 0–99 with stride 1. Scenario 007 cannot support the candidate accuracy metrics because it lacks per-camera box/track GT; only execution counts, lifecycle events, runtime, integrity and qualitative visualization are reported. No GT enters detector or tracker decisions.

### Multi-camera association ablation

Use identical input observations, splits, detector/local tracker, lifecycle policy, metric semantics, and runtime measurement:

| Variant | Evidence |
|---|---|
| A | appearance only, when an approved embedding exists |
| B | geometry only |
| C | geometry + time/topology |
| D | geometry + time/topology + motion |
| E | appearance + geometry + time/topology + motion |
| F | confidence/uncertainty-aware fusion, only after A–E |

Each evidence channel has explicit units, normalization, validity, confidence, and missing-value behavior. Hard gates precede soft costs. Association may remain unmatched or ambiguous. Overlapping-camera simultaneous observations and non-overlapping handovers are evaluated with different feasibility rules.

The P1-08 baseline currently executes only the fixed hybrid variant needed to validate integration. Its exact-frame computational alignment, mean world-distance evidence, motion-consistency gate and optional aggregated OSNet cosine evidence are individually exposed in candidate records so P1-09 can add controlled compatible ablations without changing inputs. No A–F ablation result or scientific improvement claim exists yet.

Candidate MTMC outputs include global-ID precision/recall where definable, IDF1/HOTA where format-compatible, ID switches, fragmentation, duplicate-count error, trajectory completeness and position error. Exact evaluator semantics must be documented.

### Global fusion and analytics

Fusion evaluates spatial duplicate suppression, continuity, confidence propagation, smoothing error, missing observations and failure cases. Analytics are evaluated only after accepted trajectories: visitor-count, occupancy, zone classification, dwell, journey and transition errors when compatible ground truth exists. No transaction conversion or intent metric exists without POS/label evidence.

### Performance

Report both stage and end-to-end measurements, including decode, preprocessing, inference, localization, association, serialization and evaluation. “Real-time” requires measured end-to-end throughput/latency at a stated camera count and hardware, not a model-only FPS number.

## Dataset strategy

- Perceive Site03 Scenario 007 remains the real privacy-processed geometry/trajectory reference and is restricted to non-commercial research/education.
- NVIDIA PhysicalAI-SmartSpaces is a deferred synthetic controlled benchmark candidate; a separate task must pin one small scene/revision and validate its contract before download.
- MMPTRACK is deferred until signed terms, access, package contents, and exact license/annotation semantics are approved.

Results across these sources are reported separately. Cross-dataset generalization may be a later experiment, never a merged-site ground truth.

## Artifact and privacy policy

Raw video, crops, embeddings, weights, caches, external repositories and generated reports remain outside Git. Approved appearance embeddings are ephemeral and session-scoped; retention and deletion are experiment configuration. Reports do not expose restricted imagery, personal identity, demographic attributes, or reconstructable biometric templates.

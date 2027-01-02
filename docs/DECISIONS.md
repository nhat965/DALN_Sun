# Decision Log

## 2027-01-02 · Spatial review and replay

Keep the measured Inventory inputs byte-identical. Attach the spatial read API to the same listener and scope actionable assessments to the original synthetic ledger and pinned placements. Preserve unknown shelf balances and open work through replay. Separate image-space notes, local optical frames, publisher calibration and synthetic geometry. A successful fit or completed pilot form cannot grant physical authority. P0, d77, P0-09 and release gates remain unchanged.

[Evidence and integration decisions](../reports/tasks/spatial_intelligence_digital_twin_v1/architecture_decisions.md)

## 2027-01-01 · Inventory projections and review decisions

Use the selected LT day's opening score slice for both the catalog and direct allocation lookup. Keep the whole-week roster behind explicit review. For Test-shop, apply unit and receiving-SKU limits to all eligible products before paging. Seal the weekly plan before reading subsequent sales. Keep hindsight bounds outside ranking. [Protocol and limits](../reports/tasks/inventory_digital_twin_v1/architecture_decisions.md).

Test-shop may carry a previous balance. Require an explicit usable fraction before treating the current book as an opening for a hypothetical week. Use integer tenths in the shared simulator, respect whole packs and keep delayed deliveries pending. The next week's sales and ledger require an explicit review bound to the original plan and model. Show unserved units alongside the stock and number of top-ups needed. Do not rank policies by shortage alone.

Read a single revision and scope through the existing evidence reducer. Keep source observations, model estimates, and isolated scenarios distinct. Apply availability and ingestion cutoffs before reduction. Treat unknown movements as unknown and record a partial residual only when supported. Set D uses inclusive business dates. Set C comparisons with selling units require an explicit unverified conversion assumption. The calendar diagnostic must never modify a source value.

Retain P0 and the d77 baseline. P5D is locked for retrospective research. Keep shelf placement unbound for public inventory sources. Authorize only synthetic geometry in this revision. Share the measured project budget between verified inputs and run outputs while preserving prior usage and independent workstream limits.

Keep publication time and source time separate in NHI reviews. A repeated reading consumes a publication slot and retains the original source age. Full-session outcomes require an explicit post-review request and matching observation and score indexes. A reminder preview can only read current and past rankings.

Use one claim per reported CGC mass. The annual file and weekly archive are two representations of the same publication. Restrict this comparison to noncommercial retrospective review, leave retail identity fields empty and retain missing flows even for a zero residual. Hold the disputed week, invalidate the next opening and keep the combined eleven-day reporting period separate from regular weeks.

[Design and versioned interfaces](../reports/tasks/inventory_digital_twin_v1/architecture_decisions.md) · [Preregistered P5 comparison](../configs/research/inventory-policy-p5-v1.json) · [Storage scope](../reports/tasks/inventory_digital_twin_v1/storage.md)

## 2026-12-06 — RetailAction-only action/event foundation after RA-01

Use only RetailAction in the newly authorized development cycle; preserve all historical code/data/evidence without treating PRCV, CITIC, NVIDIA or MMPTRACK as inputs to RetailAction experiments. Legacy full-regression checks are baseline preservation evidence, never RetailAction science.

Allow bounded paired-clip loading, normalized annotation review and sample-scoped event/class summaries. Keep annotations distinct from model predictions, physical camera/store IDs unavailable, and normalized label time separate from encoded FPS/source timestamps. Do not infer physical action duration until the paper/README time and endpoint semantics are reconciled. Null timestamps, missing/null poses and 45 frame-count mismatches must remain explicit; do not enforce an incorrect <=32-frame assumption.

Prioritize a proposed lightweight X3D-XS shared-feature/event-head baseline, the paper's RetailAction DETR-style multi-view head and a VideoMAEv2-S candidate only after exact checkpoint/license/preprocess/evaluation/resource gates. No verified RetailAction checkpoint was located in inspected official sources, so inference stays blocked and scientific metrics remain NOT_EVALUATED. Code license does not authorize arbitrary weight distribution or commercial dataset usage.

No camera registry/calibration/floorplan/metric world/continuous tracks are released in this revision. Do not create a fake store or Digital Twin, use bone-length metric proxy as map calibration, count unique customers, infer purchases/revenue/demand from take events, or join simulated POS to these clips. Future production contracts need a new event family/version; preserve strict historical schemas. Full regression remains 558/603 with the known 45 fixture/access failures, not overall PASS. [RA-01 roadmap](../reports/generated/ra-01-retailaction/IMPLEMENTATION_ROADMAP.md) records readiness and blockers separately.


## 2026-12-03 — P2-05 uses a static offline evidence viewer

Node verifies P1-10/P2-03/P2-04 input hashes, schemas, scope and mode before publishing a versioned presentation bundle. Browser-native HTML/CSS/JavaScript/SVG uses one mode-scoped computational timeline; decoded images and prediction boxes share an SVG sensor-pixel `viewBox`. Publisher floor tracks and synthetic geometry remain isolated. This stack meets the roadmap criterion without React, a service, database, CAD invention or inference rerun. A separate replay contract preserves strict existing wire versions. The initial file-URL limitation was resolved during canonical finalization using a temporary Python static server bound to 127.0.0.1 and serving only the verified replay directory. Actual browser inspection found and corrected a full-stereo versus sensor0 crop mismatch; the image crop now follows the existing iterator sensor0 left-region convention. Semantic replay data is unchanged; decoded JPEG hashes change. See `SYNCHRONIZED_2D_REPLAY.md`.

## 2026-12-01 — Use one safely converted OSNet x0.25 appearance baseline

P1-07 adopts only the official TorchReID OSNet x0.25 Market1501 checkpoint at revision `f8cd150f`. Code license and checkpoint governance remain separate. Conversion rejects the upstream unrestricted loader and uses `weights_only=True`, strict tensor state, ONNX opset 17, and a numerical PyTorch/OpenCV comparison. Runtime remains OpenCV DNN CPU FP32. Appearance evidence is session-scoped and descriptive; no identity decision is made.

## 2026-12-01 — Original detection bottom-center is the only P1-06 baseline

Use the linked canonical detection bbox and `(x1+x2)/2, y2` without clamping. Reuse P0-08 rays and P0-09 plane; retain motion-predicted inputs as accounting-only. Additive spatial payload fields preserve evidence without breaking older records. The result is a computational proxy with no physical accuracy claim.

## 2026-11-27 — Perceive scenario 007 is the Phase 0 reference

Chosen because it is publicly accessible, small (~68 MB video), truly multi-camera, synchronized, calibrated, and includes global floor tracks. It is not declared sufficient for the final MVP.

## 2026-11-27 — Reject site08 STL for site03 playback

The inspected `site03_scene03` file has an empty `cad-model-key`; the public STL listing contains site08 models. Combining them would violate spatial provenance.

## 2026-11-27 — Use dependency-free Node utilities for Phase 0

Node.js 24 is available; Python and FFmpeg are absent from `PATH`. Phase 0 validators therefore use only Node built-ins. The target Phase 1 stack remains Python/FastAPI/PyTorch.

This described the original Site03 tools. P0-03 later introduced pinned Ajv for standards-compliant JSON Schema validation; the physical Site03 validator itself remains unchanged.

## 2026-11-27 — Treat the initial projection as a sanity check

Central optical rays intersecting `z=0` verify pose/extent coherence. They are not reported as reprojection or localization accuracy because independent correspondences are missing.

## 2026-11-27 — Keep site03 benchmark and site08 spatial assets separate

Site08 has CAD and scene calibration, but its two public video segments are single-camera, unversioned, explicitly uncalibrated, scene-less, and unlabeled. The CAD may be explored independently; it cannot be aligned to those clips without new publisher evidence.

## 2026-11-28 — Standardize the project on CPython 3.12 virtual environments

P0-02 uses a standard CPython `>=3.12,<3.13` installation to create `.venv`. Exact core, development, and CV versions are locked separately. Portable Python under `.tools` is ignored and explicitly rejected as a bootstrap source.

## 2026-11-28 — Require video tools but defer project PyTorch

FFmpeg and FFprobe are required for the video scope and are verified with a temporary synthetic encode/probe/decode test. OpenCV is installed by the optional `cv` profile. PyTorch and model weights are not installed because no AI workload has selected a supported CPU/CUDA build yet; GPU detection alone is not treated as CUDA readiness.

## 2026-11-28 — Use one Draft 2020-12 manifest schema with a legacy adapter

`schemas/dataset-manifest-1.0.0.schema.json` is the single structural contract, validated in Node with pinned MIT-licensed Ajv 8.20.0. The tracked Site03 `0.1.0` document stays unchanged and is projected deterministically in memory; its complete original content is retained under extensions. Structural validation is kept separate from semantic and physical validation so a schema pass cannot be misreported as reference, path, checksum, or site-consistency evidence.

## 2026-11-28 — Authorize roots externally and allow only contained links

Physical validation never trusts manifest `dataset_root` as authority. Runtime configuration supplies an explicit root, and manifest metadata must match it exactly. The common resolver uses lexical checks plus native canonical paths and permits a symlink/junction only when its target remains inside the canonical root. This preserves legitimate internal organization while rejecting outside redirection. The implementation does not claim TOCTOU immunity.

## 2026-11-28 — Keep Perceive rules in an exact profile

Generic validation no longer assumes Site03, `polynomial<8>`, a 0.1–0.2 metre baseline, or absent CAD. The explicit Perceive profile preserves those audited checks and maps testcase scene `site03_scene03` only to exact publisher scene key `site03_scene03_v1`; prefix collisions are rejected.

## 2026-11-28 — Separate test evidence by dependency boundary

Unit, synthetic, environment-capability, platform-security, and real-dataset tests use non-overlapping file lists. `test:clean` excludes real-dataset evidence, while `test:all` and `phase0:verify` retain it. Required security skips are blocking rather than successful. Synthetic fixtures are generated under verified OS temporary roots; raw data is never copied into clean-clone tests.

## 2026-11-28 — Preserve rational packet time and leave physical synchronization unverified

P0-06 uses FFprobe as the structured metadata source while retaining the lightweight MP4 parser as an independent container check. Timestamp calculations preserve integer ticks plus a rational stream timebase; PTS intervals are evaluated in presentation order and DTS in decode order. Packet count, stream `nb_frames`, and decoded frame count are separate evidence categories.

The six Site03 streams have equal reported rates, timebases, starts, counts, coverage, and publisher-declared anonymized timestamps. This is recorded as metadata-level alignment only. Without independent hardware clock, trigger, or observable-event evidence, physical synchronization stays `UNVERIFIED`; no offsets or master timeline are invented.

## 2026-11-29 — Use secure Node orchestration with a streaming Python FFmpeg worker

P0-07 keeps manifest normalization, authorized-root policy, canonical path resolution, publisher hash checks, executable discovery, and P0-06 comparison in Node. A narrow stdin contract passes only already-resolved assets to Python, which independently rechecks canonical containment. This reuses the audited security boundary while placing pixel work in the future CV language. It does not claim TOCTOU immunity.

FFprobe `show_frames` is the decoded-frame timestamp source; FFmpeg raw `RGB24` is the pixel source. Pixel records are accepted only when both executions use the same asset/selected stream and agree on presentation order, dimensions, and final frame count. OpenCV `VideoCapture` is not used as the timestamp authority. PyAV was not added because the existing FFmpeg pair provides the required semantics without a new native dependency.

## 2026-11-29 — Treat stereo halves as geometric regions, not calibrated sensors

P0-07 verifies a metadata-declared side-by-side split and half-open encoded↔region pixel transforms. It names the crops `left_region` and `right_region`, keeps output as explicit RGB uint8, and performs no default transform. P0-08 supplies later publisher evidence: official `hsplit` assigns left→sensor0/right→sensor1, and `set_working_format` maps 896×672 coordinates to 2592×1944 by origin scale `81/28`. The decoder itself remains transform-free.

## 2026-11-30 — Source-backed Perceive calibration, separate versioned contract

We use PRCV Labs `multiview` commit `7e334db96ca7ab685628365a2eaa2d5e8117eac3` as the exact model reference because the local calibration/scene assets match its Git blobs. `polynomial<8>` is implemented as the official two-dimensional degree-eight distorted-pixel→ideal-ray mapping, not OpenCV fisheye, Brown-Conrady, Kannala-Brandt, or a guessed radial polynomial. Ray→pixel is a bounded numerical inverse inside `calib-hull`.

Calibration Contract 1.0.0 is separate from Unified Dataset Manifest 1.0.0 to preserve backward compatibility. Node retains filesystem authority; Python receives only validated JSON values. Capability readiness is granular. Manifest revision metadata and physical accuracy remain unverified even when the geometry operation is ready. Synthetic pinhole exists only for framework tests and is never a fallback for real fisheye assets.

## 2026-11-30 — Align on logical hybrid architecture without package proliferation

ARCH-01 adopts the ten-layer Research-Integrated Hybrid Architecture v2.0 as a responsibility map, not as ten services or packages. Existing Node authorization/orchestration and narrow Python pixel/numerical workers remain the executable foundation. New package or schema boundaries require a concrete consumer and compatibility plan.

The primary vertical slice is tracking-first: verified frames → one detector → one local tracker → valid localization → evidence-aware association → global trajectories → evaluation. Neural BEV/fusion-first systems remain research references until the geometric late-fusion baseline works and resource, license, camera-model, and dataset assumptions are evaluated.

## 2026-11-30 — Keep P0-09 as the next implementation gate

P0-08 proves encoded-pixel-to-world-ray geometry, not a unique world point. P0-09 remains next because downstream footpoint localization and geometry-aware association require an evidence-backed floor constraint, structured invalid states, and independent spatial evidence. Detector/tracker work may be planned but does not bypass this critical path.

## 2026-11-30 — Gate open-source integration by license, revision, and adapter

External components are not dependencies merely because they appear in the research register. PRCV semantics remain adapted locally. ByteTrack and TrackEval are preferred later adapter candidates under MIT; BoT-SORT is a comparison baseline. Ultralytics and BoxMOT are not approved production dependencies because their inspected repositories are AGPL-3.0. MVDet and TrackTacular remain reference-only because a clear repository license was not established. Model weights require a separate license/provenance decision from source code.

Perceive remains the real privacy-processed reference. NVIDIA PhysicalAI-SmartSpaces is a deferred synthetic dataset candidate and MMPTRACK remains access/terms-gated. No dataset may be blended across sites or presented as another dataset's ground truth.

## 2026-11-30 — Treat Site03 z=0 as a publisher localization constraint, not a physical-floor measurement

PRCV `FloorHistogram` source at the pinned revision defines metre-scale XY grid conversion and emits `z=0` when unprojecting histogram coordinates. Together with the Site03 `hist-aabb` and scenario 007 track grid, this is sufficient to execute a versioned publisher-localization-plane constraint. The scene has no known plane or same-site CAD, so the constraint is not labeled an independently surveyed physical floor.

Every pixel-to-plane operation must receive an explicit constraint and preserve frame, unit, revision, provenance, valid region, calibration identity, and failure status. It reuses P0-08 world rays rather than duplicating the camera model. Because scenario 007 has no image/world correspondence, synthetic or round-trip agreement is never promoted to physical accuracy; that metric remains `NOT EVALUATED`.

## 2026-11-30 — Use canonical versioned records and bounded JSONL at the model boundary

P1-03 uses one Prediction Record 1.0.0 schema with typed payloads plus separate artifact, experiment, and evaluation schemas. Model/tracker-specific tensors and classes remain behind adapters. Calibration and spatial localization are linked by versioned references and are not duplicated. The first version has no predecessor to migrate; future breaking changes require a new schema version and explicit compatibility tests.

Potentially large prediction output uses deterministic newline-terminated JSONL, one record type/data mode/dataset scope per artifact. A separate manifest records completion and integrity. The validator consumes an already-authorized stream, applies resource limits, rejects malformed/partial/duplicate/mixed records, and verifies SHA-256/size/count for complete artifacts. Filesystem authorization and atomic creation remain the caller's responsibility.

Canonical boxes are continuous half-open floating-point xyxy in an explicit observation coordinate space. Optional observation points remain `IMAGE_SPACE_OBSERVATION_ONLY`; bottom-center is not physical footpoint evidence. Local IDs are dataset/session/camera/sensor/tracker-run scoped. `GROUND_TRUTH`, `PREDICTED`, and `SYNTHETIC` remain separate modes, and non-evaluated metrics cannot carry a numeric value.

## 2026-11-30 — Freeze the MVP to one tracking-first baseline

The authorized MVP sequence is metadata-aligned frames → one approved person detector → ByteTrack local tracking → optional approved OSNet appearance evidence → geometry/time/motion association → global trajectory fusion → compatible evaluation. Only one baseline per component is integrated until P1-10 exposes a measured gap. Alternative trackers, neural BEV fusion, NeRF, Gaussian Splatting, DUSt3R/MASt3R, advanced trajectory models, behavior clustering, distributed runtime and POS integration are deferred.

P1-01 source-frame-index groups are metadata-aligned only; physical synchronization remains `UNVERIFIED`. P1-02 publisher IDs remain Ground Truth provenance and never become predicted global identity. Their frame-index join is evaluation-only and cannot enter inference.

## 2026-11-30 — Reconstruct same-site geometry only from observed evidence

The later spatial direction is static observations → calibrated stereo depth → multi-view geometry → point-cloud fusion → metric geometry → 2D floor plan → mesh. Traditional geometry is preferred first and must reuse P0-08/P0-09 coordinate/provenance contracts. Unobserved regions remain unknown. Open3D and Three.js are candidates only; no runtime is selected here. Digital Twin delivery should progress from world-space 2D to verified reconstruction, mesh interaction, camera-view verification and dynamic overlays without mixing Site08 CAD into Site03.

## 2026-12-01 — Adopt one YOLOX-Tiny CPU detector baseline

P1-04 adopts only the official YOLOX-Tiny `0.1.1rc0` ONNX release asset through OpenCV DNN. The source adapter is pinned to `6ddff4824372906469a7fae2dc3206c7aa4bbaee`; the release revision is `e1052df71842031413f6030723c3607b839c80ce`. Repository code is Apache-2.0. The checkpoint is an official project release asset, but no separate checkpoint statement or publisher checksum was found, so the recorded SHA-256 is explicitly local and approval is limited to local non-commercial research with no redistribution.

The adapter reuses the authorized Node boundary, P1-01 iterator and P1-03 contracts. OpenCV loads an authorized byte buffer; pickle, remote code, runtime download and silent device/precision fallback are prohibited. The baseline operates on original 896×672 distorted sensor regions and maps top-left-letterboxed 416×416 model coordinates back to continuous half-open sensor xyxy. It adds no footpoint, tracker, Re-ID or identity semantics.

Scenario 007 lacks per-camera 2D boxes, so detection accuracy remains `NOT_EVALUATED`. The accepted result is operational evidence only: deterministic inference/empty/failure counts, canonical record validity, artifact integrity, visualization and machine-specific runtime. P1-05 may consume saved detections but may not reinterpret confidence as accuracy or publisher track IDs as predictions.

## 2026-12-01 — Adapt ByteTrack as the only local tracker baseline

P1-05 pins FoundationVision ByteTrack revision `d1bf0191adff59bc8fcfeaa0b33d3d1642552a99` under MIT and ports only the tracking semantics needed by canonical detections. NumPy plus deterministic assignment replaces the upstream PyTorch/SciPy/LAP/cython dependencies; the implementation is labeled ADAPTED, not an unqualified official package.

The P1-04 threshold 0.30 remains accepted and unchanged. Tracking uses an explicit 0.10 detector candidate threshold so ByteTrack can consume lower-score boxes; high/low/new-track thresholds are 0.25/0.10/0.35. Each camera/sensor has separate state, input must be contiguous at stride 1, empty frames advance state, and missing/failed frames never masquerade as empty detections. Local numeric IDs are anonymous and never cross camera, session, or visit boundaries.

## 2026-12-02 — Retain ambiguity in the first hybrid association baseline

P1-08 uses accepted saved P1-05/P1-06/P1-07 artifacts and validates their integrity, dataset scope, calibration/constraint signatures, appearance model/preprocessing signatures and observation references before association. Tracklets are camera-scoped. Publisher source-frame indices provide only an offline computational alignment; physical synchronization remains `UNVERIFIED`.

Temporal, geometry and motion hard gates precede a provisional normalized geometry/appearance cost. Deterministic Hungarian assignment enforces one-to-one edges, but any competing eligible edge within the configured ambiguity margin prevents a merge. Ambiguous and unmatched tracklets receive separate random anonymous IDs scoped to the dataset session and processing run. These IDs are technical grouping labels, not customers, verified identities or cross-visit identifiers.

The accepted run produces two eligible competing candidates and zero accepted links. This is retained as the correct negative result. Thresholds are not tuned with Ground Truth, association accuracy remains `NOT_EVALUATED`, and spatial fusion/global trajectories remain P2-03. P1-09 must evaluate only metrics whose label and coordinate semantics are compatible.

## 2026-12-02 — Separate operational evaluation from scientific accuracy

P1-09 uses the existing Evaluation Result and Experiment Contract 1.0.0 rather than creating a competing scientific schema. A metric is computed only when prediction type, independent Ground Truth, correspondence, coordinates, time and scope are compatible. Current Site03 evidence fails those prerequisites for every requested scientific metric, so 24 results remain explicitly unevaluated with no numeric value or unit.

Operational ratios retain numerator, denominator, population, scope and source artifact in a separate diagnostic representation. Zero accepted candidates out of ten is a valid operational observation, not association accuracy zero. Two canonical semantic replays exclude timestamp, runtime and run-name metadata and must share a SHA-256. Existing output directories cannot be overwritten; future comparisons require protocol compatibility.

TrackEval is not installed merely to produce unavailable metrics. P2-03 fusion remains outside P1-09, publisher identities never enter inference or threshold tuning, and P1-10 is the next authorized milestone.

## 2026-12-02 — Re-accept P1-09 semantic baseline under protocol 1.0.1

The user explicitly approved semantic candidate `8e8e6c62dff7f5fce9163b18ca0e8e3331acccd85113af169f274ba3bb38e177` under `p1-09-semantic-1.0.1`, tied to verified source revision `c2a6551f9b74a3ec56e3bb423590186b8c9fd4fa`. The new accepted run is `reports/generated/evaluation/p1-09-baseline-accepted-1.0.1/`. It is created as a new immutable ignored run under `NEW_RUN_REQUIRED_NO_SILENT_OVERWRITE`; the historical accepted run and hash `d61f68990983428d555f8ee326f4f124f23b0566a2d857057cd3c540488dbbb5` remain preserved.

The migration changes only semantic protocol metadata, provenance treatment of source revision, and integrity metadata. Repository revision remains in the Experiment Contract and baseline provenance but no longer changes semantic equality. Accepted artifact hashes, the frozen P1-08 configuration, operational results, compatibility statuses and all scientific readiness results remain semantic inputs and fail closed on drift. Configuration schema/id remain 1.0.0 because scope, metrics and policies did not change; the changed config content is distinguished by its SHA-256.

This approval closes the post-P1-09 stabilization task. It authorizes neither threshold tuning nor P1-10/P2-03 implementation. P1-10 is implementation-ready against the current roadmap dependency and gate criteria, but remains `PLANNED` until separately started.

## 2026-12-02 — Keep P1-10 orchestration separate from algorithms and baseline acceptance

P1-10 adds one orchestration package and command. It reuses the existing validation, detection, tracking, geometry, appearance, association and evaluation packages without moving algorithm logic into the orchestrator or changing frozen P1-08 weights, gates, thresholds or ambiguity margin.

Fresh evaluation inputs are authorized only through explicit same-run report paths and integrity anchors. They are labeled `NOT_ACCEPTED_FRESH_RUN` and cannot overwrite or silently regenerate the P1-09 trust anchor. A P1-10 bundle becomes `COMPLETE` only after all stages and required invariants pass, then is published by atomic directory rename under `NEW_RUN_REQUIRED_NO_SILENT_OVERWRITE`.

## 2026-12-03 — Keep P2-03 fusion downstream of association authority

P2-03 consumes only verified saved P1-10 artifacts. Association remains the sole identity-link authority: only `MATCHED/MERGED` mappings can form multi-source groups, while `AMBIGUOUS` and `UNMATCHED` mappings remain singleton. Candidate costs cannot create a merge and the frozen P1-08 configuration is unchanged.

The baseline uses source-record-ID exact duplicate suppression, single-source pass-through, and an arithmetic mean for compatible accepted multi-source groups. Explicit reliability weighting is used only when every source supplies a positive reliability with documented semantics; otherwise weights are equal. A centered moving average with window three is stored separately from original positions and never crosses a missing observation, frame gap, continuity segment or identity boundary. Interpolation is disabled.

Unknown source measurement uncertainty remains `UNKNOWN` without covariance or numeric accuracy. Known isotropic standard deviations may propagate only under the explicit independent-error assumption. Heuristic reliability is never described as calibrated probability.

The real input has zero accepted links and seven singleton Global IDs, so its valid outputs are pass-through estimates rather than multi-view fusion. Multi-camera evaluation is `NOT_EVALUATED_ZERO_DENOMINATOR`; scientific accuracy remains `NOT_EVALUATED`. Synthetic analytical fixtures test multi-source behavior but are not real-data scientific evidence.

Prediction Record 1.0.0 receives additive optional P2-03 fields because existing identity, coordinate, time, status and required-field meanings remain unchanged. The P2-03 producer is subject to stricter semantic validation. Outputs follow `NEW_RUN_REQUIRED_NO_SILENT_OVERWRITE`; P1-09 and P1-10 evidence remain immutable.

## 2026-12-03 — Correct P2-03 strict-wire versioning before downstream use

The post-P2-03 review reproduced that the original Prediction Record 1.0.0 validator rejects P2-03 fields under `additionalProperties: false`. This violates the documented rule that an in-version additive field is allowed only when old consumers still accept and preserve the wire meaning. Prediction Record 1.0.0 is therefore restored byte-for-byte, while P2-03 records and their manifests move to explicit version 1.1.0 with version-aware dispatch and manifest/record matching.

The historical `p2-03-semantic-1.0.0` evidence remains immutable as audit evidence but is not the downstream contract reference. A new run and semantic protocol 1.1.0 record the contract correction without changing upstream inputs or the numerical singleton positions.

Multi-source observations from different cameras are legitimate distinct evidence, not duplicates. Because no calibrated spatial-disagreement threshold exists, 1.1.0 reports maximum pairwise distance with `UNASSESSED_NO_CALIBRATED_THRESHOLD`. It does not label the mean spatially verified. Offline centered smoothing explicitly records future-observation use and `accuracy_effect: NOT_EVALUATED`.

## 2026-12-03 — Separate anonymous analytics implementation from real-zone availability

P2-04 consumes the corrected immutable P2-03 1.1.0 bundle through a new strict Analytics Record/Artifact Manifest 1.0.0 boundary. It uses original positions by default, rational timestamp differences, metre/second units and observed-span accounting. Missing evidence, session/identity/continuity/frame/timeline incompatibility always breaks an interval; final observations are never extrapolated. Smoothed positions are permitted only as an explicitly labeled derived mode.

Occupancy is defined as a per-camera, sensor, timeline and timestamp observation count. It is not a unique-person or physically simultaneous cross-camera count. Unknown upstream position uncertainty remains unknown and no threshold or confidence is invented.

Zone Config 1.0.0 requires explicit same-site scope and provenance. Synthetic polygons validate general membership, boundary, overlap, dwell and transition behavior but never enter real Site03 outputs. Without authorized real geometry, the real zone/dwell/transition artifacts are published as zero-record unavailable artifacts with `UNAVAILABLE_NO_AUTHORIZED_ZONE_GEOMETRY`; zero records do not mean measured zero activity. This permits the official implementation criterion to pass with warnings without misrepresenting real-world availability or scientific accuracy.

## 2026-12-03 — Isolate the approved NVIDIA source and keep Stage C acceptance blocked

Use a narrow versioned source policy with exact revision, 21 paths/sizes/hashes, camera/session identity and pilot selection; reuse the existing official manifest pipeline and raw decoder. The acquired P/H matrices remain publisher projective metadata, without a fabricated K/R/t decomposition or metre-scale capability. Do not apply Perceive stereo, polynomial calibration, world gates or 15 Hz replay assumptions.

Dataset Manifest 1.0.0 truthfully represents source metadata through its explicit extension point. Mono encoded pixels require new Common 1.1.0 and Prediction/Artifact 1.2.0 versions; old 1.0.0/1.1.0 schemas are unchanged. Publisher GT uses separate strict 1.0.0 evaluation-only observation, availability and artifact contracts. GT namespaces/fields cannot enter prediction or frame-worker inputs.

The 69,702,246-byte GT input has one exact-path/size/SHA source-policy exception, not a global size-limit increase. Bounded line/row streaming and a temporary SQLite duplicate index normalize only the approved pilot. Preserve raw lexical fields, XYWH, arithmetic extents, source line, timestamp and provenance. Missing rows never establish verified negatives or automatic FP accounting. Endpoint/clipping/completeness decisions and all metric protocols remain proposed, not enabled.

Resolve only NVIDIA ByteTrack nominal_frame_rate=30, keeping buffer/thresholds frozen; instantiate the existing tracker without observations to confirm its runtime limit. This does not establish scientific equivalence to the Perceive 15 FPS baseline.

Stage C sections 1, 15 and 17 forbid model inference while requiring existing regression. The opt-in SMARTSTORE_FORBID_MODEL_INFERENCE=1 runner explicitly blocks the existing detector/Re-ID inference files, runs all permitted files and returns nonzero. Default runner behavior and legitimate tests remain intact. 507 executed tests pass but two mandatory files remain blocked; Stage C is BLOCKED, scientific evaluation NOT_EVALUATED and P2-01 incomplete. Later authorization must explicitly resolve these regression files before acceptance; Stage D does not start automatically.

## 2026-12-03 — Close Stage C acceptance after the authorized Perceive regressions

Stage C-R explicitly permits the two existing detector/Re-ID regression files and their normal official full-suite execution. Remove SMARTSTORE_FORBID_MODEL_INFERENCE only in the authorized child environment; do not persistently change it or expand selection to NVIDIA. Verified local CPU ONNX weights and all model/association/tracker parameters remain unchanged. Focused tests each pass 1/1, and phase0:verify includes the full 515/515 regression with no skips or blocks.

The focused review reproduced a GT validation/consumption race: checking a file path before and after reading does not prove that the consumed bytes were the pinned content if a writer restores the original path. Bind the digest and exact input-byte ceiling to the bytes actually read. Reuse authorize_asset for GT video-timeline probes and the final GT path/size/hash check. Six synthetic regression tests cover the correction; two fresh real-source normalizations preserve the original output hashes. No global file-size limit, schema, coordinate policy or output semantics changes.

Worker modes and strict request/record contracts enforce application data-flow separation. They do not provide OS-level filesystem confinement against a malicious same-account process; external FFmpeg access assumes an immutable trusted local raw tree during execution. Do not describe the WeakSet or JSON worker modes as a sandbox.

Stage C acceptance is PASS_WITH_WARNINGS, superseding its authorization-only blocker. This accepts technical integration/regression evidence, not a scientific metric protocol or P2-01 completion. Annotation/box/world semantics remain unresolved, capabilities fail closed and scientific evaluation is NOT_EVALUATED. Stage D and NVIDIA inference remain separately unapproved.


## 2026-12-03 — Approved D-1 annotation-relative detection protocol

Approve a narrow NumPy image-detection evaluator and full-mono source wrapper, preserving frozen YOLOX numerics and historical schemas. The D-0 secondary proposal is superseded only for prediction boxes: both policies use identical retained canonical postprocessing predictions/scores; secondary changes GT to raw arithmetic extents. Pin the approved protocol and resolved producer by byte SHA; no runtime policy override, extra NMS, truncation, Hungarian matching or best-score selection.

Add EvaluationResult1.1/Common1.1, explicit frame coverage and sealed prediction-run contracts. Missing records do not establish processed-empty frames. Fail invalid/incomplete/cross-source inputs before accepted metrics. Use bounded streams, per-image IoU, compact NumPy flags and a temporary SQLite index. Synthetic fixture namespaces and result provenance remain separate from NVIDIA model artifacts. Reuse consumed-byte integrity checks and canonical semantic digests; local evidence seals do not provide external authentication or OS sandboxing.

D-1 authorizes synthetic/stub verification and the existing Perceive YOLOX/OSNet regression files only. NVIDIA construction/warmup/inference, smoke, actual scoring, new acquisition/dependencies, training/tuning, commit and push remain unapproved. Scientific evaluation NOT_EVALUATED; P2-01 PARTIALLY IMPLEMENTED. See PHYSICALAI_DETECTION_PROTOCOL.md and PHYSICALAI_STAGE_D2_EXECUTION.md.

## 2026-12-05 — SmartStore R1 same-site research integration

Choose CITIC-MTMC capture3 HallSeg/HallWide at Git7b2f3a6e2564f179ef33947bf2ef890d82817b02 and DOI10.5281/zenodo.17512043 as the primary source for spatial import. It supplies real video, publisher floor geometry and calibration from the same HA hall with a small local payload. It is a non-retail research centre. DataCC-BY-NC-SA-4.0 supports the noncommercial research scope; it does not establish commercial deployment permission. PRCV Site03 is retained as a real-retail secondary without CAD. Reject Site08 CAD/video joins because public clips are explicitly uncalibrated/scene-less. Do not force a retail-complete claim from incomplete sources.

Reuse Dataset Manifest1.0.0, existing YOLOX/OpenCV CPU, NumPy ByteTrack and Product/Twin/server. Add a source-specific version1 product view and bounded worker/replay builder rather than changing historical scientific contracts or creating another dashboard. Scope aliases are explicit and revision-locked. The producer has no annotation/map/phone input; map projection happens only after strict prediction validation. Ground truth remains evaluation-only. Camera-local IDs have no cross-camera or cross-visit meaning.

Preserve CITIC X-right/Y-down,25px/m,zero raster offset and publisher computational z=0. HallSeg uses image-to-map homography; HallWide uses K[R0 R1 t]. Display source camera markers separately from derived optical centres and retain the unresolved HallWide height/handedness discrepancy. Do not axis-flip or shift matrices to make the image look aligned. Independent physical synchronization and accuracy stay unverified. Show only2D research geometry; do not fabricate retail walls, shelves or3D heights.

Only VALID projections inside publisher coverage enter map analytics. Missing, rejected and terminated points are null; adjacent same-segment observed endpoints determine heat and dwell. Visits are censored observation fragments. Do not sum cameras into unique customers, infer checkout/queue zones or link research-centre tracks to simulated POS. Sealed runs are immutable and selected by a tracked manifest SHA; all media are allowlisted and hash checked. Corruption returns UNAVAILABLE. An interrupted run requires a new name, with no silent overwrite.

The canonical full regression was actually executed and its558/603 result retained. Existing PhysicalAI fixture placement and inaccessible ignored evidence block45 cases; source hashes prove the affected code is unchanged. Do not relax the global disk-budget scan, alter ACLs or move prior evidence to manufacture PASS. Targeted R1 and existing product regressions may be accepted for a research integration commit while overall/full acceptance remains PARTIAL/BLOCKED. The next deployment gate requires measured same-store geometry, held-out calibration/synchronization references, independent labels, business-zone and actual POS adapters plus rights/privacy review.

## 2026-12-05 — Preserve the accepted interface across data integration

The canonical location determines integration authority, not visual authority. New R1 source adapters must extend the already accepted Visual Intelligence frontend rather than expose an older fallback interface as the main product. Keep legacy routes for compatibility, serve React at /app/, and route standard product/CITIC entry commands to that interface. Import the existing12simulation support modules without changing calculations; compose their API with the existing R1 server instead of replacing the server or scientific contracts.

Keep dataset selection in the shared app scope and key playback by dataset. CITIC remains real non-retail research with publisher Y-down2D geometry and camera-local tracks; simulation retains its synthetic3D and business fixtures. Test visual continuity against the actual previous live shell as well as testing new data behavior. No independent physical calibration/sync or full-regression claim follows from interface continuity.

## 2026-12-06 — RA-02 bounded event research acceptance

Use the existing 12-task RA-01 roadmap and keep each task/gate status separate. New RetailAction experiments are authorized only against revision49cb590723db921a4bd5a38adea92f6abd3f7a00. Preserve the RA-01 bundle and historical sources. App integration extends the accepted shell with a Research route; it does not mix source scenes or business metrics.

Keep sample-scoped annotation and prediction contracts explicit, with revision, split, event identity, model/checkpoint/preprocess provenance and raw normalized interval/points. One event may have two view points; it remains one event. Missing prediction returns unavailable, never ground truth. Immutable bundles and the product manifest are SHA-pinned. Physical seconds, endpoint parity, pose ordering and physical synchronization are not inferred from normalized progression.

External X3D pretrained weight terms are not verified, so no external weights/frameworks are acquired. Qualify a bounded CPU fallback using deterministic fixed RGB features and an actually trained task-specific five-query head. Freeze256train/all1277validation, seed1702, architecture/loss, sampling, threshold0.3 and final-epoch policy before training. Inference accepts RGB only. Keep test unopened; no early stopping or threshold tuning uses it. Report internal clip/event/conditional-point metrics, the oracle-event reference and always-event reference separately.

Accept the executed research vertical slice with warnings. Weak Put/Touch and temporal results prevent a production recognition claim; a bootstrap interval containing zero prevents a demonstrated paired-view improvement over rank0. No storewide customer, purchase intent, revenue, POS, SKU or spatial claim follows from curated clips.

The canonical regression verdict remains partial because45PhysicalAI environment failures persist. The fresh isolated checkpoint executes82original fixture cases with unchanged guards and records both the earlier EPERM attempt and the successful retry. This is diagnostic evidence, not a replacement full-regression pass. No ACL widening, fixture fabrication, source algorithm change or old evidence modification is permitted. Generated data, videos, checkpoints, features and evidence stay outside Git; commit only reviewed code/config/schema/tests/docs, with no push.

Post-review runner integrity: error reporting is allowed only in an output directory created by the current invocation. Rejecting an existing run must not add RUN_FAILURE or mutate any accepted artifact. A synthetic subprocess regression proves existing bytes and file lists remain unchanged; injected decode failure confirms a fresh run still records unavailable coverage and refuses complete-scope metrics. No numerical model, threshold, cohort or accepted result changed.

## 2026-12-06 — RA-03 model selection uses train-only development and retains RA-02

Preserve the unchanged RA-02 evaluator as the historical comparator. Add a separately versioned normalized-diagnostics protocol for specificity, balanced accuracy, retained-proposal precision/recall traces, conditional contact quantiles/coverage and error counts. Endpoint/frame-duration/pose semantics remain unresolved; no seconds, metres or official AP/mAP are inferred. Two ranked views remain dependent parts of one sample.

Register the experiment matrix before extraction/training. Reserve development from train by label-independent hash, select all fitting rare clips before deterministic fill, keep all natural validation clips, and report the historical S0 overlap. Sample-scale comparisons keep architecture and loss formula fixed while declaring changed class mix and data-dependent class weights. Three seeds are always reported. No validation or test score selects architecture, checkpoint, threshold or seed; final epoch and0.30proposal threshold are fixed.

B wins the registered mean train-development macro objective among A/B/C. Qualification is a separate multi-objective judgment: zero Touch performance and weaker background discrimination prevent replacement of RA-02 despite temporal/macro gains. Keep RA-02 as default; expose B paired seed1702 only for opt-in evidence inspection, never best-seed selection or production readiness. Contact errors use different temporal-matched populations and must include coverage. Confidence is uncalibrated. Storewide/POS/SKU/purchase/identity/spatial claims remain outside scope.

Fix the specific PhysicalAI pytest fixture placement in the harness, leaving the original fresh-output and global disk-budget guards intact. Remaining permission failures are explicit canonical blockers; a clean isolated checkout pass is diagnostic only. No ACL widening, historical evidence edit or validator weakening. Keep CUDA setup isolated and bounded; compatible driver evidence does not establish an executed GPU runtime. No unverified external pretrained weights or production dependencies are introduced.

## 2026-12-06 — RA-04 fixed comparisons, explicit gating cost and qualified execution paths

Preserve every historical model/artifact and the RA-03 partitions. Register error-driven F1 representation and balanced presence hypotheses before full runs. Fixed and selected threshold comparisons include ungated/event0.30, fixed gate0.50/event0.30, selected operating point and gate-off at the same selected event cut. Keep all gate-rejected positives in scoring. Shared three-seed thresholds and model choice use train-development only; natural validation is repeated development validation, not an unbiased benchmark.

Keep raw normalized-u and image coordinates, distinct clip/event supports, common-GT contact sets and clip-paired bootstrap. No physical time, metres, calibration, independent view count, purchase or storewide KPI follows from these clips. Uncalibrated presence scores and event confidence are separate. F1 modifies chronology/spatial representation together; do not attribute a causal gain to sample count or one feature component. Hard-negative mining remains prospective, without validation errors entering fitting.

Accept generic CUDA qualification separately from model-specific Gate F. Exact fixed-pool equivalence and isolated small probes do not establish a reliable registered CNN runner. Close F3/E4 after recorded native/cuBLAS failures, retain all failed profiles and open only CPU-qualified families via a pre-full-training amendment. Input frames, resolution, batch, loss, seeds and thresholds are unchanged; no silent OOM fallback or outcome-based tuning. User installer completed; no agent pip race, historical CPU/driver change or unverified external weights.

Select E2/1702 for explicit research comparison, keep RA-02 default and B1702 available separately. Reduced negative FP comes with additional positive FN and weaker Put/Touch, so macro/presence headline values cannot justify default promotion. Common B point error is unchanged by clip gating. No learned/attention fusion expansion is justified by the registered development criteria. Canonical permission failures remain a separate gate, with narrow operator guidance; do not grant ACL changes or skip unreadable output to manufacture PASS. Local commit only, no remote push.

## 2026-12-06 — RA-05 learned RGB, scoped qualification and unchanged product default

Replace handcrafted-feature iteration with two scratch learned spatial/temporal candidates, retaining paired RGB8x112 frame mappings and supervised-only annotation use. Separate actual runtime smoke, same-fitting-example overfit and end-to-end development validation. Keep all rare classes and every gate-rejected positive in the denominators. Do not equate a sanity loss decrease or gradient exposure with Touch reliability.

Freeze source/cohort/cache hashes and three-seed policy before main training. Allow only train-development to open background expansion, choose shared thresholds and rank families using balanced presence, Put F1, macro-F1, internal temporal F1 and all-clip count MAE. Retain sensitivity floors; an infeasible S2 result remains a negative result, not grounds to retune using validation. Report fixed and selected operating points, per-seed spread and common-GT contact populations. Seed1702 is predeclared export. Original validation remains repeated development validation; test is sealed.

Keep genuine GPU fitting qualification separate from full GPU experiments and from CPU results. Preserve the initial native/resource failures, the pre-main CPU fallback amendment, host-RAM guard stops and both successful/failed diagnostic-tool profiles. Backend TF32 changes numerical state and does not establish a recovery; it never changes the frozen science source or candidate selection. Driver and historical environments remain unchanged. Privileged ACL remediation is operator-owned, narrow and reversible; canonical45 failures are not skipped or reclassified.

Keep RA-02 default and B1702/E21702 available. Expose only the real selected learned candidate as research/unreviewed, with zero specificity, rare-class limits, count error and normalized localization visible. One proposal per clip can lower countMAE while remaining wrong on all background clips. No uncalibrated confidence becomes a probability, no prediction becomes a human review, and no interaction becomes a purchase/storewide KPI. No push or merge.

## 2026-12-06 — RA-06 diagnose before scaling; Gate L remains closed

Keep tiny technical overfit, held-out component behavior and end-to-end model quality as different evidence. Use fitting-only normalization, immutable event/feature/source hashes and the unchanged train-development split. Oracle GT intervals/actions are explicit prerequisites and never enter product prediction contracts. Keep normalized-u and image XY; no seconds, metres or purchases follow.

Label-index and lost-target hypotheses are not supported in audited scope. Sampling loss exists but cannot alone explain zero Touch; limited annotation visibility, rare support, representation/generalization and multi-task interactions remain partly unresolved. Nonzero gradient does not prove learning. D1 shows tiny learnability but no reliable rare-class generalization, D2 misses fixed sensitivity, D3 misses the mean-interval baseline, and D4 improves contact only with oracle intervals. Joint Lead/QA Gate L does not open an integrated candidate; do not force a larger model, tune on original validation, export an oracle or add RA06 product presets.

Accept only scoped GPU recovery: batch1, deterministic FP32, one worker, bounded cohort, mmap cache, exact resume, fixed RAM/commit guards. Explicit early/late CUDA initialization alone does not reproduce historical native failure. Preserve failed probes and weight provenance; exact Apache-2.0 MobileNetV4 checkpoint and isolated dependency closure qualify a frozen image representation, not action quality. Keep all old environments/driver/ACLs and historical outputs unchanged. Canonical permission remediation is operator-owned and narrowly reversible; no guard bypass, broad ACL grant, remote push or merge.

## 2026-12-07 — RA-07 product first with explicit source modes

Prioritize a coherent thesis demo, evidence review and reuse of working retail simulation modules over additional action-recognition variants. Keep real research, synthetic business scenarios and unconnected pilot readiness separate. RetailAction has no same-site floorplan/POS/SKU/continuous tracking; do not invent joins. Historical spatial code stays opt-in, never becomes RetailAction geometry. No new external data/dependencies or MMPTRACK before supplied.

Add humanreview as a fourth channel with exact model/event/snapshot lineage, append-only local history, optimistic concurrency, scoped latest-only counts and explicit self-declared reviewer. Raw predictions/annotation remain immutable. Hash chaining is corruption detection under trusted local filesystem, not authenticated/tamperproof audit; mutable journals stay outside static evidence seal and Git. Automated demo UNCERTAIN is labeled and never described as human-confirmed data.

Keep RA02 default and RA03–05 opt-in. RA07 AI branch NOT_RUN because RA06 learnability/foreground/temporal evidence does not justify a combined E2E candidate. Do not substitute oracle metrics or aggregate Take for promotion. Separate scientific, engineering, product and demonstration readiness. Operator authorization gates narrow ACL remediation; no broadgrants, guardbypass, evidence deletion or repeatedfullsuite while blocker unchanged. No push/merge.

## 2026-12-07 — RA-08 scope, decisions and recoverable errors

Reuse canonical information architecture/components. Research sample/model/review progress describes evidence scope. Review history remains separate from prediction and annotation; confirmed fraction is not accuracy, and reviewer identity is self-declared. Preserve wire 1.0.0. Retain drafts and require explicit acknowledgement after version conflict; block save on digest or state errors.

Explain three existing deterministic scenarios using committed inputs, current/trial results, assumptions, unmodeled factors and operator checks. Do not infer wait time from queue count, revenue from exposure or guaranteed demand. Workforce remains DATA_REQUIREMENT. Prepare future spatial boundaries without MMPTRACK payload, geometry/identity linkage or needless schema changes.

Use an isolated temporary fault harness for QA. Report actual IAB scope, per-measurement timing methods/repeats, excluded scenario CUA timing and cross-browser NOT_RUN. No after-the-fact acceptance threshold. Preserve history and guards. Operator authorization still gates narrow ACL remediation and full regression. No AI training, driver/dependency change, push or merge.

## 2026-12-07 — SS-01 canonical system baseline and phase boundary

Close RetailAction development at research/demo baseline rather than opening another improvement cycle. Retain RA02 default/RA03–05 opt-in, oracle diagnostics separate, sealed test and unchanged raw sources and historical byte pins. Reconcile actual runtime imports/I/O/contracts before labeling a subsystem implemented; source availability alone is not runtime verification. Treat 17 subsystems as responsibilities across existing product and offline packages, not 17 new services.

Reuse canonical app and current artifacts; no redesign or new dashboard. Simulation-only business calculation and Pilot readiness remain distinct from RetailAction real evidence. Future spatial acceptance must gate exact source/license/site/clock/calibration/coordinate/GT/coverage; MMPTRACK adapter remains absent. Preserve user untracked and legacy branches; propose approved local ff-only only after rechecking ancestry, not blanket side branch merges. Engineering full regression waits operator ACL fix with backup/rollback, no guard weakening or redundant full run. Product demo does not imply production readiness. P0–P3 roadmap is a project proposal, not invented school criteria. No push/merge.

## 2026-12-07 — Preserve recoverable source and local research assets during cleanup

Do not equate .cache with disposable data: dirty historical worktrees and decoder forensics remain local. Remove clean or byte-identical duplicate temporary checkouts via Git only after scope/status checks; retain branch history. Keep source modules, versioned schemas and third-party notices while referenced by commands, tests or evidence. Publish source/docs on a dedicated branch; keep local agent configuration and generated intermediates ignored. The user authorizes this GitHub push, without a master merge or force update.

## 2026-12-07 — SS-02 versioned simulation setup

Dùng cấu hình v1 cho một profile synthetic đã có hình học và nghiệp vụ nhất quán. Giao diện cấu hình và chế độ xem bố trí trong Digital Twin đọc cùng bản lưu. Tách cú pháp cấu hình khỏi chất lượng calibration và dữ liệu quan sát thực. Giữ phép tính hành trình và commerce trong cửa sổ fixture gốc. Lưu phiên bản vào thư mục local cố định, từ chối bản sửa dựa trên revision cũ. Nguồn research theo site và pilot tiếp tục dùng cổng bằng chứng riêng.

## 2026-12-07 — SS-03 camera-local video replay

Ràng buộc phát lại MP4 vào canonical CITIC Capture 3, clip 750 khung không tiếng và nguồn calibration đã pin. Tái dựng view để kiểm lại lineage trước khi cấp URL. Dùng PTS của khung thực tế trong video cho cả box và bản đồ. Quỹ đạo giữ camera/session scope. Giữ calibration và accuracy vật lý ở phạm vi chưa xác minh và chưa đánh giá tương ứng.

## 2026-12-07 — SS-04 scoped behavior aggregates

Dùng half-open windows và một engine cho các metric cùng semantics. Chỉ nhận canonical CITIC đã qualified hoặc fixture R11 synthetic cùng store, floor và clock. Occupancy có mẫu số processed samples riêng với thời lượng valid adjacent spans. Bố trí lưu chỉ reclassify, không thay movement, POS hoặc checkout assumptions.

## 2026-12-07 — SS-05 ngữ cảnh bán lẻ

Đặt tổng hiện diện cạnh POS khi cùng fixture R11/R12, cửa sổ half-open, hình học và placement revision 0. Bố trí lưu chưa có placement tương thích vẫn tính hiện diện và hiển thị POS mẫu riêng. Giữ số dư tại giây 240 và lịch bán R13 theo ngày kinh doanh. Forecast là đại diện theo số lượng bán, dùng MA3 và đối chứng giá trị ngày trước trên cùng rolling origins. Tách thiếu trước ETA khỏi thiếu ròng của kỳ chờ. Đầu vào SS-06 đủ điều kiện có giới hạn trong Simulation.

## 2026-12-07 — SS-06 so sánh quyết định

Tái dùng FCFS R11, lịch tồn và dự báo R13, và hai preset quảng bá trên đồ thị R11 đã xác minh. Dùng toàn kỳ fixture cho hồ sơ quầy và layout. R13 tiếp tục tính theo ngày kinh doanh. Nhân sự chỉ xếp ưu tiên khung theo lượt vào. Mục tiêu so sánh hiển thị cùng giới hạn và đánh đổi. Kết quả phục vụ quản lý xem xét. Cấu hình lưu bản khác 0 cần nguồn graph và placement tương thích trước khi dùng cho so sánh.

## 2026-12-07 — SS-07 ngữ cảnh và điều hướng

Dùng URL cho mode, site, cửa sổ, SKU/vùng, revision và phương án đã tính. Chuyển màn thêm mục lịch sử. Áp dụng bộ lọc cập nhật mục đang xem. Tách camera-local selection khỏi liên kết. Tổng quan đọc API hiện có, ghi rõ scope và mở kịch bản liên quan. Saved revision dùng khóa hiện tại đã xác minh và có nút tải bản mới. Các thuật toán, contract số học và dữ liệu không đổi.

## 2026-12-08 — DT-01 Site03 theo bằng chứng camera

Chọn phương pháp chú thích mốc sàn và chiếu tia qua model polynomial của Perceive. Dùng chung geometry cho 2D và 3D. Chỉ dựng phần nhìn thấy, giữ kệ/tường và chiều cao ở trạng thái chưa xác định. Stereo thăm dò dùng riêng để đánh giá tính khả thi. Seal kiểm ba artifact cùng camera và timeline trước khi app phục vụ một clip H.264 local. Mã track chỉ trong một camera/phiên. Heatmap tính các cặp điểm hợp lệ liền khung, ngắt khi thiếu quan sát. [Quy ước và lệnh chạy](SMARTSTORE_DT01_CAMERA_FLOORPLAN.md)

## 2026-12-08 — DT-02 tách geometry và camera clocks

Giữ một mô hình 2D/3D cho Site03. Tách floor proxy có bằng chứng ảnh khỏi nội thất/chiều cao ước lượng, vùng trưng bày thăm dò và ứng viên lưu từ editor. Các ảnh/clip giữ source cùng phiên; timeline dùng PTS tương đối, đồng bộ vật lý vẫn chưa đánh giá. Dùng local ID và heatmap theo camera. Điều kiện trước khi phân tích engagement chính thức là vùng có geometry được qualify. [Hợp đồng và lệnh chạy](SMARTSTORE_DT02_SEMANTIC_SHOWROOM.md)

## 2026-12-08 — DT-02 Recovery giữ ranh giới dữ liệu

Đối chiếu camera ảo trên ảnh rectified từ cùng optical pose và lens nguồn. Pixel native dùng nghịch đảo Polynomial<8>. Tách số dư các mốc độc lập khỏi residual tự nhất quán. Giữ bản hình học đủ điều kiện DT-02 làm gốc vì stereo và footpoint chẩn đoán chưa cung cấp phép đo độc lập cho vùng mới. Suy luận liên tục giới hạn vào file, một camera, theo PTS và có backpressure. [Quy trình](SMARTSTORE_DT02_RECOVERY.md)

## 2026-12-08 — Giữ hình học phân tích và định vị Site03 đã niêm phong

Lưu các đa giác sàn, phép thử thảm sáng và độ cao mốc stereo ở lớp hồ sơ thử nghiệm. Chỉ ghi một mốc vật lý cross-rig mới qua phép kiểm sai lệch ảnh. Các phép đo chân người dùng chênh lệch pixel và proxy z=0, chưa có sai số định vị vật lý. Heatmap tiếp tục dùng cùng quy tắc lịch sử. [Phương pháp và quy trình](SMARTSTORE_DT02_FOUNDATION.md)

## 2026-12-08 — Studio dùng cấu hình theo nguồn và revision

Sử dụng hệ XY mét và z=0 cho mặt bằng đo. Hai chế độ hiển thị dùng cùng đỉnh và ID. Studio lưu ứng viên Site03 trong cấu hình riêng, còn SS-08 và replay nghiên cứu dùng tuyến hiện có. Homography dùng ít nhất sáu mốc dựng và hai mốc đối chiếu, vùng hỗ trợ theo bao mốc dựng. Gắn phép chiếu vào đúng cặp media cùng lưới pixel. Frame giữ PTS và ID cục bộ theo lần chạy. Giới hạn xử lý tối đa 150 khung đầu mỗi lần. Kết quả kỹ thuật từ fixture chưa xác nhận độ chính xác vật lý. [Mẫu nghiệm thu](SMARTSTORE_STUDIO_MEASURED_ROOM.md)

## 2027-01-01 — Giữ P0 trong nghiên cứu phân bổ 10 lượt

So sánh chính là P2 theo lịch sử trừ P0 cấp đủ từ đầu, cùng dự báo ba ô và ngưỡng từng tuần. Chỉ tính báo sớm khi có ít nhất một ô trọn vẹn ở giữa. Hai tuần train đạt `CANDIDATE_RETROSPECTIVE`. Ở kỳ mới LT, khoảng 95% của thay đổi báo sớm mỗi ngày-cửa hàng là [−0,01586 đến 0,01833]. Giữ P0 và mô hình chính. P3 và mô hình xếp thứ tự báo sớm vẫn là nghiên cứu bổ sung.

Phân tách chỉ mục từng tuần với eval v1. Máy chủ chỉ đưa nhãn tương lai vào Hậu kiểm. Quyết định dùng lịch sử đã kết thúc và phần đã quan sát của ngày hiện tại. Không tạo việc nghiệp vụ hoặc ghép với camera. [Quy tắc đã đăng ký](../reports/tasks/retail_alert_policy_v2/protocol.md) · [Số liệu ghép cặp](../reports/tasks/retail_alert_policy_v2/metrics.json)

Giữ cách xếp theo điểm sớm trong Hậu kiểm. Cùng lịch và điều kiện được xét, P2_EARLY thêm 926 báo sớm nhưng thêm 569 báo sai và bỏ thêm 591 đợt so với P2 trong hai tuần hồi cứu. Khi đổi thứ tự, tính lại cả ngày vì lượt đã dùng và chặn trùng thay đổi ở những giờ sau. Không áp dụng kết quả này để chọn lại tham số trên LT. [Đối chiếu theo đợt và theo ngày](../reports/tasks/retail_alert_policy_v2/order.json)

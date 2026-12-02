# Progress

## 2026-12-02 — P1-08 hybrid multi-camera association baseline

- Implemented bounded saved-artifact replay over accepted P1-05/P1-06/P1-07 evidence with upstream manifest/hash/scope/signature validation, exact observation joins, tracklet construction, temporal/geometry/motion gates, provisional geometry/appearance costs, deterministic Hungarian assignment and explicit matched/unmatched/ambiguous lifecycle outcomes.
- The accepted Site03 run consumed 197 local-track records, formed seven tracklets, joined 189 observed records, retained one invalid spatial observation and 189 appearance-supported observations, and fully accounted for ten cross-camera candidate pairs: four no-overlap, two geometry-rejected, two insufficient-evidence and two eligible.
- The two eligible pairs cost `0.415959` and `0.442223`, within the configured `0.05` ambiguity margin. The implementation correctly accepted zero links, retained both pairs as ambiguous, reported zero conflicts and emitted seven anonymous singleton Global IDs. This is a retained negative association result, not a failed implementation or an identity claim.
- Physical synchronization remains `UNVERIFIED`; source-frame indices are an offline computational alignment assumption. Thresholds are `PROVISIONAL_UNCALIBRATED`; publisher Ground Truth was not used for inference or tuning. Global-ID accuracy and compatible IDF1/HOTA remain `NOT_EVALUATED`. Spatial fusion/global trajectories remain P2-03.
- Accepted-run CPU evidence: artifact validation `0.085739 s`, tracklet/evidence join `0.163758 s`, candidate/gating/cost `0.002497 s`, assignment `0.000789 s`, association core `0.171029 s`, visualization `0.480909 s`, complete command `1.421197 s`, Python `tracemalloc` peak `9,801,720` bytes. These are single-run implementation measurements, not a real-time claim.
- Final gates: association 29/29, security 64/64, full regression 335/335 and independent `phase0:verify` 335/335; zero failure, skip or blocked check. Ruff, environment doctor, semantic manifest validation, `pip check` and `npm audit --audit-level=high` passed; npm reported zero vulnerabilities. Dataset validation remains `READY WITH WARNINGS` with the same 21 legacy warnings. P1-09 reproducible evaluation harness is next.

## 2026-12-02 — P1-07 OSNet x0.25 appearance baseline

- Pinned official TorchReID revision `f8cd150fdf77e8d9e1ed143b7f308c2c609ded50`, MIT code, official Market1501 checkpoint and separate limited checkpoint governance. The unrestricted upstream loader is not used.
- Safely loaded the 567-tensor checkpoint with `weights_only=True`, exported ONNX opset 17, and verified OpenCV against PyTorch at max absolute error `4.0531e-6` and cosine `0.99999994`.
- Replayed accepted P1-05/P1-06 evidence: 197 input, 189 detection-supported, 189 valid crops/512-D L2 embeddings, eight motion-predicted ineligible, zero failures. Spatial validity did not filter appearance eligibility.
- Final verified CPU FP32 batch-one evidence: 200 sensor frames, model initialization 0.1000 s, metadata probe 2.8961 s, crop 0.0288 s, preprocessing 0.1724 s, inference 0.6627 s, normalization 0.0112 s and end-to-end 14.3384 s; model-only 285.20 embeddings/s and end-to-end 13.18 embeddings/s. The 7.8142 s iterator measurement includes frame decoding plus feature-loop orchestration and is not presented as decode-only time; memory was not measured.
- Similarity inspection is descriptive only; Rank-1/Rank-5/mAP/cross-camera identity accuracy remain `NOT_EVALUATED`. No face recognition, association threshold, Global ID, raw crop persistence or external upload was added.
- Final gates: appearance Re-ID 19/19, geometry adapter 9/9, tracker 20/20, detector 18/18, iterator 7/7, Ground Truth 13/13, contracts 18/18, calibration 8/8, spatial 12/12, security 60/60, full regression and `phase0:verify` 302/302; zero failed, skipped or blocked checks. Manifest/dataset validation retained the 21 documented legacy warnings. Environment Doctor had zero required failures, Ruff and `pip check` passed, `npm audit --omit=dev` found zero vulnerabilities, and `git diff --check` passed.

## 2026-12-01 — P1-06 perception-to-geometry adapter

- Reused P0-08 Polynomial<8> rays and the P0-09 Site03 z=0 publisher constraint with one original-detection bottom-center policy.
- Verified 197 P1-05 records (412,336 bytes; SHA-256 `efeaf9dcdef308ae795db9eb42ceeaf8aecd7765fcd1630e4f06c18d63d2a56c`) and the linked 360-detection artifact (`53c846b919de771c36f7f2cb83ab208b52431c3ac160eba82d1eb4a9f35ff3f0`).
- Actual replay: 189 eligible, 188 valid, one outside calibrated domain, eight motion-predicted/ineligible, zero failures. Bounds: X `[-3.752997, 0.496543]`, Y `[-0.916903, 6.336503]` metres. Physical accuracy remains `NOT_EVALUATED`.
- Generated contract-valid spatial JSONL, complete accounting and actual world/trajectory/image visualizations under ignored output. No GT, global identity, fake uncertainty, pose, depth or Site08 geometry was used.
- Final accepted atomic replay mapped at 1,884 records/s in 0.884 s end-to-end on an AMD Ryzen 5 6600H; normalized geometry matched an independent replay at SHA-256 `d4f91dcf60efa9dee0afa93984fb34729963c8ed8ed4e483c1ddbbb2809929a8`.
- Final gates: geometry adapter 9/9, contracts 18/18, calibration 8/8, spatial 12/12, tracker 20/20, detector 18/18, iterator 7/7, Ground Truth 13/13, security 57/57, full regression and `phase0:verify` 280/280; zero failed, skipped or blocked checks. Dataset remains `READY WITH WARNINGS` with 21 legacy warnings. Ruff, Environment Doctor, `pip check`, `npm audit --omit=dev`, and `git diff --check` passed.

Status date: 2026-12-02.

## Completed and executed

- Audited an empty Git repository and the available tools.
- Verified Node.js 24.16.0, npm 11.13.0, Git 2.49.0; confirmed Python and FFmpeg are unavailable in `PATH`.
- Established the P0-01 local Git baseline from an explicit allowlist after file-size, secret-pattern, ignore-rule, license/provenance, staged-diff, and regression checks; no remote push was performed.
- Strengthened `.gitignore` for raw/processed data, generated reports, portable tools, virtual environments, caches, model weights/checkpoints, local secrets, and common credential/key files.
- Completed P0-02 with a standard CPython 3.12 `.venv`, pinned core/dev/CV lock files, an idempotent Unicode-safe PowerShell bootstrap, scoped environment doctor, and machine-readable JSON output.
- Verified FFmpeg/FFprobe 9.0.1 by encoding, probing, and decoding a temporary synthetic 160×120 H.264 video; this is environment evidence, not Perceive decoding evidence.
- Verified the project `.venv` with Python 3.12.10, pip 26.3, Pydantic 2.14.4, pytest 9.2.0, Ruff 0.17.6, NumPy 2.5.5, and headless OpenCV 5.1.0.
- Observed system Python PyTorch 2.5.1+cu121 complete CPU and CUDA tensor smoke tests on the RTX 3050, but kept PyTorch outside the project `.venv` and out of the P0-02 dependency locks.
- Completed P0-03 structural manifest validation using one JSON Schema Draft 2020-12 contract and pinned Ajv 8.20.0. The unchanged Site03 legacy manifest validates through a deterministic adapter, and three metadata-only synthetic fixtures cover monocular, heterogeneous multi-camera, and stereo configurations.
- Completed P0-04 with the semantic graph, authorized-root resolver, canonical link/junction containment, streaming physical validation, structured scopes/reports, and exact Perceive profile. The initial Windows file-symlink fixture failed with `EPERM`; after symbolic-link capability became available, a Node smoke test proved creation of a real file symlink and the escape regression executed successfully.
- Completed P0-05 test isolation with dependency-scoped commands, machine-readable summaries, deterministic synthetic negative fixtures, zero-skip security acceptance, explicit missing-dataset failures, and a local clean-clone verification procedure. The clean scope never substitutes for real Site03 validation.
- Completed P0-06 manifest-driven FFprobe inspection with secure asset resolution, explicit stream selection, rational timebase normalization, packet timestamp analysis, provenance-separated duration/FPS comparisons, a future timeline contract, and ignored JSON/Markdown reports.
- Executed FFprobe inspection on all six real Site03 videos. Each selected stream reported H.264, 1792×672, `1/15360`, 15 FPS, 500 `nb_frames`, 500 packets, and 33.333333 s stream/container duration. Packet timing was CFR-like with no missing/duplicate timestamps or suspected discontinuities; B-frame PTS reordering and two negative initial DTS values per stream were retained as expected decode-order evidence.
- Verified metadata-level alignment across the six cameras but retained physical synchronization as `UNVERIFIED`; equal timestamps, FPS, counts, and coverage are not independent clock/trigger evidence.
- Rejected an available reduced FFmpeg `n7.1` build after it failed the synthetic encode smoke test, then verified ignored FFmpeg/FFprobe 9.1 essentials with Unicode-path encode, probe, and decode before the final real-data run.
- Final P0-06 regression evidence: focused video inspection 25/25, clean suite 130/130, security 30/30 with zero skips/blocks, full suite and `phase0:verify` 134/134, manifest/dataset validation, CAD inspection, npm audit, Ruff, pip check, and `git diff --check` all passed.
- Implemented P0-07 with a secure Node-authorized/Python-revalidated contract, FFprobe decoded-frame metadata, bounded FFmpeg RGB24 streaming, explicit frame provenance, geometric stereo extraction, tested pixel-coordinate transforms, cleanup/error handling, JSONL timeline, and ignored preview/contact-sheet artifacts.
- Fully decoded all six real Site03 videos: 3,000 FFprobe decoded-frame records equaled 3,000 complete FFmpeg RGB frames; 6,000 896×672 geometric regions were extracted. Every camera had PTS `0…510976`, timebase `1/15360`, uniform 1024-tick intervals, and 33.333333 s decoded coverage, with no missing effective timestamps, duplicates, non-monotonic PTS, short buffers, or decoder errors.
- Visually reviewed the six-camera middle-frame contact sheet. Publisher privacy blur remained present and no obvious boundary, orientation, or RGB/BGR swap error was observed. P0-08 later verified sensor identity and native-to-encoded mapping from official source rather than visual inference.
- Measured the artifact-producing CPU run on the current Ryzen 5 6600H host: 105.309 s, 28.488 decoded frames/s, 56.975 regions/s, batch 1, one worker, and 23,219,726 bytes Python tracemalloc peak. Child FFmpeg peak memory was not measured; no GPU acceleration was requested or claimed.
- The initial P0-07 acceptance attempt was blocked by Windows `EPERM` on the required real file-symlink escape fixture: 150/151 tests passed, with 0 failures, 1 skipped, and 1 blocked. No commit was created from that blocked run.
- P0-07.1 reproduced and diagnosed the blocker in both sandbox and approved non-elevated Admin contexts while Developer Mode was disabled (`AllowDevelopmentWithoutDevLicense=0`) and neither token held `SeCreateSymbolicLinkPrivilege`. After the user enabled Developer Mode and restarted the process, the registry value was `1`; a real Node preflight verified file-symlink identity, canonical target resolution, non-copy semantics, and cleanup. The unchanged security fixture then passed 33/33 with zero skips/blocks.
- Completed P0-07 final acceptance with the project FFmpeg toolchain explicitly enabled through `SMARTSTORE_USE_PROJECT_TOOLS=1`: focused Python decoding 14/14; clean 133/133; full 152/152; security 33/33; real-dataset 5/5; manifest/dataset validation, environment doctor, FFmpeg smoke, CAD inspection, npm audit, Ruff, pip check, and `git diff --check` all passed. No test or security requirement was weakened.
- Researched official Perceive, MMPTRACK, WILDTRACK, MultiviewX, and MOT17 sources.
- Downloaded Perceive scenario 007: six MP4s, source manifest, floor-track ground truth, scene calibration, and six stereo calibrations.
- Validated publisher SHA-256 for every MP4, camera/scene linkage, publisher-declared synchronization metadata, aligned 500-packet/15 FPS stream metadata, fisheye model declarations, grid geometry, and ground-track presence. Physical synchronization is not independently verified.
- Intersected all six camera central optical rays with `z=0`; all intersections fall inside the declared floor extent.
- Added a versioned dataset manifest, validation scripts, MP4 inspector, spatial mapping functions, tests, and Phase 0 documentation.
- Traversed the complete Perceive inventory, downloaded only site08 metadata/calibration and two decimated STLs, and established a NO-GO for aligning public site08 clips with CAD.
- Parsed and rendered the site08 STL top-down; verified the scene's explicit `0.001` CAD scale and documented the absence of semantic labels.

## Test evidence

The P0-04 baseline contained 94 tests. P0-05 increased this to 109 and P0-06 to 134. P0-07 adds 18 tests: 3 Node security, 9 Python unit, 5 Python synthetic integration, and 1 real-dataset full decode. Final P0-07.1 evidence is clean 133/133 and full 152/152, with zero failures, skips, or blocked checks. No CV/ML benchmark metrics exist yet.

## Not completed

Race-free filesystem capabilities, automated licensed dataset/model acquisition from a clean clone, cross-platform test verification, independently verified camera synchronization, independent physical calibration/detection/tracking accuracy, cross-camera association, database, API, worker service, UI, analytics, and digital-twin rendering. Project PyTorch/CUDA is intentionally not configured. The MVP is not complete.

## 2026-12-01 — P1-05 ByteTrack local tracking

- Adapted only FoundationVision ByteTrack revision `d1bf0191adff59bc8fcfeaa0b33d3d1642552a99` (MIT) into a tracking-only NumPy port; no PyTorch, SciPy, LAP, training stack, Re-ID, cross-camera identity, or tracker-supplied detector was added.
- Added explicit tracking detector threshold 0.10 while preserving the accepted P1-04 baseline at 0.30. High/low/new-track thresholds are 0.25/0.10/0.35 and NMS remains 0.45.
- Executed a 10-frame real smoke and a two-camera, 200-frame continuous baseline. The baseline processed 200/200 frames, 360 detections, four valid empty frames, zero missing/failed frames, 197 track records and seven camera/sensor-scoped local tracks.
- Deterministic replay from saved detections produced seven initializations, five lost events, one reactivation and three terminations. Artifact integrity is verified at 412,336 bytes, 197 records, SHA-256 `efeaf9dcdef308ae795db9eb42ceeaf8aecd7765fcd1630e4f06c18d63d2a56c`.
- Independent FFmpeg extraction reproduced corruption at frame 0 for C0001029_v2 and C0001053_v5 while later sampled frames were normal; both are classified `SOURCE_IMAGE_ANOMALY_CONFIRMED` for the initial frame and were excluded from the accepted two-camera run.
- Focused tracker tests passed 20/20, detector regression passed 18/18, security passed 56/56, and both full regression and `phase0:verify` passed 271/271 with zero failure, skip, or blocked check. The dataset retains 21 legacy warnings. Actual contact sheets were generated from real privacy-processed frames. No tracking accuracy metric or unique-customer count is claimed.

## 2026-11-30 — P0-08 camera calibration and coordinate transforms

- Audited six binocular assets, twelve sensors, and the Site03 scene; all seven local JSON files match official Git blobs at commit `7e334db96ca7ab685628365a2eaa2d5e8117eac3`.
- Implemented reusable NumPy quaternion, rotation, rigid transform, pixel transform, synthetic pinhole, and source-verified `polynomial<8>` geometry.
- Added secure Node authorization and a JSON-only Python numerical boundary, Calibration Contract 1.0.0, readiness gates, generated JSON/Markdown evidence, focused security/synthetic/real tests, and npm commands.
- Verified active `xyzw`, scene eye→world direction, left→sensor0/right→sensor1, and region→native origin scaling `81/28`.
- Real geometry is READY WITH WARNINGS. Six legacy calibration-revision warnings remain because the manifest field is absent; no physical accuracy benchmark or ground mapping was claimed.

## 2026-11-30 — ARCH-01 research-integrated architecture alignment

- Verified the starting repository at `c69c9601c724e1dc47134cfec56e935bc5cd28f7` on `master`, with a clean working tree, nine local commits, no configured remote, and no push.
- Audited tracked packages, scripts, schemas, tests, manifests, project instructions, Git history, current documentation, and ignored real-data capabilities. P0-01 through P0-08 remain accepted; P0-09 remains the Phase 0 gate.
- Mapped all ten logical architecture layers to executable evidence. Data infrastructure and camera geometry are implemented with warnings; spatial localization and research/evaluation are partial; perception, association, fusion, analytics, and application runtime remain planned; visualization has only coordinate/STL audit foundations.
- Adopted a tracking-first offline vertical slice and geometric late fusion as the primary path. Neural BEV feature fusion is a conditional research extension, not an MVP prerequisite.
- Recorded exact observed revisions and license/reuse decisions for PRCV Multiview, Ultralytics, ByteTrack, BoT-SORT, TorchReID/OSNet, BoxMOT, TrackEval, MVDet, MVDeTr, TrackTacular, RetailVision, Perceive, and NVIDIA PhysicalAI-SmartSpaces. No external repository, dependency, weight, or dataset was installed or downloaded.
- Kept PRCV as an adapted source reference; selected ByteTrack and TrackEval as later adapter candidates; kept BoT-SORT as a benchmark; deferred Ultralytics pending AGPL/weight review; rejected BoxMOT from the current production graph; kept unclear-license BEV repositories reference-only.
- Defined P0-09 as the exact next milestone: evidence-backed floor constraint, status-bearing ray/plane intersection, independent-correspondence audit, and honest physical-metric availability. Detector/tracker implementation remains out of ARCH-01 scope.
- Pre-change and post-change `npm run phase0:verify` each passed 168/168 with zero failures, skips, or blocked checks; the dataset retained 21 documented legacy warnings and physical synchronization remained `UNVERIFIED`.
- ARCH-01 changes documentation and project instructions only. It adds no production code, schema, dependency, raw data, generated artifact, or benchmark result.

## 2026-11-30 — P0-09 floor-constraint spatial mapping

- Verified the starting ARCH-01 commit `ed3b7f81661d42cd3851f83319dafcead9aaa132` and retained the P0-08 calibration boundary.
- Traced PRCV Multiview commit `7e334db96ca7ab685628365a2eaa2d5e8117eac3`: floor-histogram cell size is in metres, XY/grid conversion is explicit, and `unproject_hist_xyz` uses `z=0`. Site03 has `hist-aabb=[-6,-3,3,10]`, no known planes, and no CAD.
- Classified `z=0` as the publisher computational localization/grid plane, not an independently surveyed physical floor. Site08 assets were not used.
- Added Spatial Localization Contract 1.0.0, a generic normalized ray/plane intersection with explicit constraint/frame/unit/provenance and structured invalid statuses, plus a secure Node/Python worker that reuses the P0-08 encoded-pixel-to-world-ray chain.
- Executed all six cameras/twelve sensors at their encoded region centers; 12/12 produced forward intersections inside the declared histogram extent. This is coverage only.
- Audited scenario 007 ground truth: it has two anonymous grid trajectories but no per-camera boxes, matched pixels, surveyed landmarks, or independent pixel/world correspondences. Physical localization accuracy is `NOT EVALUATED` with sample count 0 and explicit data requirements.
- Focused spatial tests passed 12/12 and calibration regression passed 8/8. A first full run without the documented portable-tool opt-in exposed three missing-FFmpeg environment failures (181/184); with `SMARTSTORE_USE_PROJECT_TOOLS=1`, full regression passed 184/184 with zero failures, skips, or blocked checks.
- Final `phase0:verify` passed 184/184 under the approved toolchain. Security passed 40/40; manifest validation, real dataset validation, environment doctor, Site08-independent CAD inspection, Ruff, `pip check`, `npm audit`, and `git diff --check` all exited successfully. The 21 legacy dataset warnings remain unchanged.

## 2026-11-30 — P1-03 prediction and experiment contracts

- Started from accepted P0-09 commit `67700b963eb9d7ea40f0a0f80dcad583821ce4c3`. During execution, commit `4fdec1430e69d2de61c9f604afb62392cf685a8c` appeared on local and remote `master` with the initial schemas, validator, and synthetic fixture; it was preserved rather than rewritten. P1-03 acceptance work completes and verifies that foundation.
- Added Draft 2020-12 Contract 1.0.0 definitions for canonical prediction records, one-type JSONL artifact manifests, experiments, and evaluation results while reusing Calibration and Spatial Localization contracts by reference.
- Standardized dataset/frame/time identity, explicit `GROUND_TRUTH`/`PREDICTED`/`SYNTHETIC` modes, continuous half-open xyxy boxes, preprocessing provenance, local-track scope/lifecycle, image-only observation-point semantics, status-bearing spatial evidence, session-ephemeral appearance references, and minimal association/fusion/trajectory extension records.
- Implemented one Ajv/semantic validator authority with deterministic serialization, bounded streaming JSONL validation, completed-artifact SHA-256/size/count verification, duplicate/type/mode/scope protection, unsafe-path rejection, secret-field rejection, and explicit resource limits. Filesystem authorization and atomic writing remain caller responsibilities.
- Inspected official detector/tracker/Re-ID/evaluator I/O semantics and recorded adapter requirements and revision/license evidence. No external code, dependency, model weight, dataset, inference, association, or metric integration was installed or executed.
- Added synthetic positive and adversarial tests plus the `test:contracts` suite. Contract fixtures are explicitly synthetic and contain no raw video, embeddings, model weights, real metric values, or benchmark claims.
- Final P1-03 evidence under `SMARTSTORE_USE_PROJECT_TOOLS=1`: contracts 18/18, calibration 8/8, spatial 12/12, security 45/45, full regression 202/202, and `phase0:verify` 202/202; all had zero failures, skips, and blocked checks. Manifest/dataset validation, environment doctor, Ruff, `pip check`, `npm audit --omit=dev`, and `git diff --check` passed. Dataset readiness remains `READY WITH WARNINGS` with the unchanged 21 legacy warnings; no CV/ML benchmark was run.

## 2026-11-30 — P1-01/P1-02 Phase 1 development batch 01

- P1-01 reuses the authorized P0-07 decoder, FFprobe frame metadata and stereo extraction. It adds a bounded streaming iterator with deterministic camera/sensor ordering, range/stride selection, explicit missing/ambiguous states, cleanup on cancellation/failure, and P1-03-compatible frame identity. Source-frame-index alignment is labeled metadata-only and physical synchronization remains `UNVERIFIED`.
- Real P1-01 execution used six Site03 videos and twelve sensors for three requested groups: 36 observations were available, none missing/ambiguous, every decoded region was 896×672, and FFprobe returned 500 decoded-frame metadata records per camera. Wall time was 12.208 s on Ryzen 5 6600H/12 logical CPUs with FFmpeg/FFprobe 9.1; this bounded correctness run is not a real-time claim.
- P1-02 adds an additive Ground Truth Trajectory 1.0.0 schema to the single existing contract validator and a secure, size-bounded adapter. It preserves source hash/revision/tuple, anonymous publisher track ID, grid representation, publisher-plane metres, frame-derived time and explicit limitations. Ground Truth never becomes a predicted global ID or inference input.
- Actual annotation evidence: 99,710 bytes; SHA-256 `a7bb188d6841c54c62b9673f761e1fcbc060b6f62b361a61fbe372fca03df0fc`; 910 source, 910 normalized, 0 rejected, 2 tracks, frames 0–499, publisher-plane bounds X −5.3–0.8 m and Y −1.7–7.7 m. Raw hash remained unchanged.
- The integration join is limited to matching publisher/source frame index for evaluation, with compatible dataset scope and `GROUND_TRUTH` mode. It remains metadata linkage, not physical synchronization, and produces no metric without compatible predictions.
- Targeted evidence before final batch regression: iterator 7/7, Ground Truth 13/13, contracts 18/18, and security 48/48, all with zero failures/skips/blocked checks.
- Final evidence with `SMARTSTORE_USE_PROJECT_TOOLS=1`: full regression 231/231 and `phase0:verify` 231/231; calibration 8/8; spatial 12/12; contracts 18/18; security 48/48. Manifest and full dataset validation, environment doctor, Ruff, `pip check`, `npm audit --omit=dev`, and `git diff --check` passed. Dataset readiness remains `READY WITH WARNINGS` with the unchanged 21 legacy warnings.
- MVP scope is frozen to one tracking-first baseline. Same-site reconstruction and digital-twin directions are documented for later phases only; no detector, tracker, reconstruction, frontend, backend, POS, weight, PyTorch dependency, or benchmark was added.

## 2026-12-01 — P1-04 YOLOX-Tiny person detector

- Selected exactly one detector: official YOLOX-Tiny release `0.1.1rc0`. Pinned source/release revisions, official asset URI, size, local SHA-256, Apache-2.0 code evidence, separate checkpoint-terms limitation, local-only no-redistribution scope and safe ONNX loader policy are recorded in a tracked config. The 20,219,662-byte weight remains ignored.
- Added a minimal OpenCV DNN CPU/FP32 adapter that consumes P1-01 sensor pixels, implements official RGB→BGR/top-left 416 letterbox semantics, filters COCO person class 0, maps boxes back to continuous half-open distorted sensor coordinates, and distinguishes empty results from failures. It adds no tracker, Re-ID, footpoint or global/local ID.
- Added secure model authorization, exact config/size/hash checks, junction escape rejection, no-auto-download policy, explicit 1,000-observation/64 MiB limits, atomic JSONL writing, Prediction Artifact Manifest and Experiment Contract validation, integrity hashes/counts/bytes and actual inference visualizations under ignored generated output.
- Stage A processed one real C0001020/sensor0 frame with zero failure and a valid empty result. Stage B deterministically processed frames 0/100/200/300/400 for sensor0 across six cameras: 30/30 processed, 0 failed, 22 empty and 8 person detections. Confidence range/mean/median were 0.355671/0.524433/0.515678; these are model scores, not accuracy.
- Accepted Stage B CPU evidence: model load 0.1153 s, warm-up 0.0446 s, metadata probe 9.7254 s, decode/stereo 93.7211 s, preprocessing 0.1332 s, inference 0.7777 s, postprocessing 0.0443 s, artifact writing 0.0037 s and end-to-end worker 104.8607 s. Mean/median inference were 25.92/26.08 ms, model-only inference throughput 38.57 images/s, end-to-end 0.286 images/s, and Python peak working set 149,278,720 bytes excluding FFmpeg children.
- Visually inspected the contact sheet. Representative boxes were plausible on three cameras. Severe striping/color artifacts on C0001029/C0001053 match earlier P0-07 source-decode artifacts and are recorded as qualitative input-quality evidence; no image correction or accuracy conclusion was invented.
- The moved repository initially exposed a broken standard-Python installation and `.venv` launcher. Inference tests used the ignored portable Python while diagnosis proceeded; cached CPython 3.12.10 repair restored the standard project `.venv`, and Environment Doctor then passed all required checks. No new Python/Node dependency or lockfile change was required.
- Detector targeted gate passed 18/18 (11 unit, 6 security, 1 real integration) with zero failure/skip/block. Full regression, Phase 0 verification and ancillary gates are recorded after final execution below.
- Final evidence with the standard repaired `.venv` and `SMARTSTORE_USE_PROJECT_TOOLS=1`: full regression 249/249 and `phase0:verify` 249/249; detector 18/18; iterator 7/7; Ground Truth 13/13; contracts 18/18; calibration 8/8; spatial 12/12; security 54/54. All had zero failure, skip or blocked check. Manifest/full dataset validation, Environment Doctor, Ruff, `pip check`, `npm audit --omit=dev` and `git diff --check` passed. Dataset readiness remains `READY WITH WARNINGS` with the unchanged 21 legacy warnings.

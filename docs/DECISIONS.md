# Decision Log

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

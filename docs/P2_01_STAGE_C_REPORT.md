# P2-01 Stage C integration report — current acceptance

**Current Stage C verdict after Stage C-R: PASS_WITH_WARNINGS. Scientific evaluation: NOT_EVALUATED. P2-01 remains incomplete.**

Stage C-R explicitly authorized the two existing Perceive model regression files. Both focused tests pass 1/1; complete official phase0:verify/full regression passes 515/515 with zero failures/skips/blocks. The focused review corrected consumed-GT integrity and video-timeline authorization, with six new synthetic regression tests. Source 58/58, contracts 19/19, security 92/92 and before/after preservation pass. No NVIDIA inference, scoring, installation, commit or push occurred. See P2_01_STAGE_CR_REPORT.md and the separate reports/generated/physicalai-integration/p2-01-stage-cr-20261203/ evidence.

## Historical Stage C implementation record (superseded acceptance)

The following records the original Stage C result under its previous inference prohibition. Its BLOCKED condition has been resolved by the explicit Stage C-R authorization and verification above. Original generated Stage C evidence remains immutable.

The approved synthetic NVIDIA MTMC_Tracking_2024 val/scene_041 pilot is integrated at revision `d38193be60906679124732a4be9a6516821e2bed`, all ten cameras and source frames `[0,300)` at stride one. Canonical checkout is `D:\Đồ án liên ngành`, master at `b4cad5e259f3cecad46177d81c47189b7d58f5d2`. The initially clean checkout is intentionally left with reviewable, unstaged Stage C changes; no commit or push.

## Implemented foundation

The source manifest/profile pins 21 paths, sizes and hashes, source/session identity, provenance, timeline, pilot and capability boundaries. It passes full official validation with zero failures/blocks and two warnings: unknown coordinate units and unresolved physical/world semantics. Raw input remains 2,099,415,266 bytes. The common decoder is reused for full mono frames, without stereo cropping or stored RGB.

Two published runs each decode 3,000 camera-frames and independently repeat streaming normalization. Frame contexts and both normalized artifact types are deterministic across runs. Independent lexical-source reconciliation confirms 18,611 pilot GT rows, 28 global IDs, 109 camera-scoped tracks, 77 gaps, 186 segments, 25 multicamera IDs, 5,093 simultaneous identity/frame groups, 20,191 observation pairs across 30/45 camera pairs, 17,717 possible GT retrieval queries and 1,724 partially outside boxes. These are source coverage counts, not model results or metric denominators.

New GT observation, annotation-availability and artifact contracts are evaluation-only. Prediction 1.2.0/Common 1.1.0 add explicitly mono encoded coordinates; historical strict schemas remain byte-identical. Raw projective calibration is preserved without an invented K/R/t, distortion, physical floor or metre unit. The source-specific runtime resolves 30 FPS once and confirms ByteTrack max_time_lost=30 with first expiry after 31 absent updates; frozen P1-08 remains unchanged.

Annotation absence on frames 0/1 is unresolved on every camera; it never becomes a verified negative or automatic false positive. Box endpoints, clipping, completeness/ignore policy and world semantics remain unresolved. All metric scoring is disabled. Protocols in PHYSICALAI_PROPOSED_EVALUATION_PROTOCOL.md are proposed and require separate review/authorization.

## Fresh verification and blocker

Commands use portable project Python/FFmpeg, `SMARTSTORE_USE_PROJECT_TOOLS=1`, `PYTHONDONTWRITEBYTECODE=1`, D-based TEMP/TMP, and `SMARTSTORE_FORBID_MODEL_INFERENCE=1`.

- `npm run test:physicalai`: 52/52 passed (14 Node contracts, 22 Python, 16 security).
- `node --test tests/global_trajectory_fusion.test.mjs tests/physicalai_source.test.mjs tests/physicalai_source_security.test.mjs`: 60/60 passed after correcting the obsolete unknown-version fixture from newly supported 1.2.0 to 1.3.0.
- `npm run phase0:verify`: official dataset/video/projection checks passed; 507/507 permitted tests passed, zero failure/skip, two mandatory real-model files explicitly blocked; command exit 1. This is not a full-regression pass.
- Contracts: 19/19; security: 92/92. Environment Doctor, Ruff, syntax, `pip check`, offline `npm ls --all --json`, metadata/full source manifest checks and Git diff checks passed. No dependencies were installed.
- A first full attempt had one fixture failure because 1.2.0 became supported; final official execution has no test failures. Initial source fixture and Ruff failures were fixed and rerun; their logs are preserved.

The blocked files are `tests/person_detection_dataset.test.mjs` and `tests/appearance_reid_dataset.test.mjs`. They run real YOLOX/OSNet inference. Stage C sections 1, 15 and 17 prohibit that execution. The runner records explicit blocked-file evidence and exits nonzero rather than omitting tests silently. Separate authorization for these existing regression files is required before acceptance can be reconsidered. No NVIDIA model inference or scientific scoring was performed.

## Evidence and preservation

Main ignored evidence: `reports/generated/physicalai-integration/p2-01-stage-c-20261203/`. Published source runs: `p2-01-stage-c-source-20261203-a/` and `p2-01-stage-c-source-20261203-b/` under the same parent. The main directory holds the detailed A–V report, before/after preservation, current-code artifact validation, count reconciliation, resource accounting, test logs, review snapshot, changed-file list and verified evidence inventory. Its exact inventory SHA-256 is supplied in the final handoff to avoid a circular self-hash.

The preflight verifies all raw 21 files and Stage B inventories (23/68/56 entries). Stage B-R2 inventory SHA-256 is `2233a0cc17f654e4a7ae680caf35e2d57e1e071442e800434250d9d9791b5e60`, matching the earlier conversation anchor; no external signed authentication is available. P1-08/P1-09 and 86/11/19/204-entry accepted upstream bundles are protected and checked before/after, without regenerating historical artifacts. Perceive invariants remain 0 links, 2 ambiguous candidates, 7 singleton IDs, 188 valid/9 missing positions (3 terminated), 10 segments and 0 interpolation.

Resource design: one RGB frame at a time, bounded subprocess timeouts/outputs, bounded lines/rows/artifacts and an 8 MiB temporary SQLite cache. No pilot RGB persistence, full-video decoding, new download, installation, model execution, GPU migration, training or scoring. Measured final byte accounting and free-space evidence are in resource-usage-final.json; no measured peak-RAM claim is made.

Review PHYSICALAI_SOURCE_INTEGRATION.md for architecture/contracts, and PHYSICALAI_PROPOSED_EVALUATION_PROTOCOL.md for proposals. Stop after Stage C; Stage D is separately scoped and not started.

# Progress

Status date: 2026-11-28.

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
- Researched official Perceive, MMPTRACK, WILDTRACK, MultiviewX, and MOT17 sources.
- Downloaded Perceive scenario 007: six MP4s, source manifest, floor-track ground truth, scene calibration, and six stereo calibrations.
- Validated publisher SHA-256 for every MP4, camera/scene linkage, synchronized 500-frame/15 FPS streams, fisheye model declarations, grid geometry, and ground-track presence.
- Intersected all six camera central optical rays with `z=0`; all intersections fall inside the declared floor extent.
- Added a versioned dataset manifest, validation scripts, MP4 inspector, spatial mapping functions, tests, and Phase 0 documentation.
- Traversed the complete Perceive inventory, downloaded only site08 metadata/calibration and two decimated STLs, and established a NO-GO for aligning public site08 clips with CAD.
- Parsed and rendered the site08 STL top-down; verified the scene's explicit `0.001` CAD scale and documented the absence of semantic labels.

## Test evidence

The P0-04 baseline contained 94 tests. P0-05 preserves all of them and adds only gap-driven negative cases for ground-truth references, CLI process contracts, legacy/profile security propagation, missing raw data, empty files, checksum warnings, and streaming-read failure. Suite-by-suite and clean-clone results are recorded in `TESTING.md` and the task report. No CV/ML benchmark metrics exist yet.

## Not completed

Race-free filesystem capabilities, automated licensed dataset acquisition from a clean clone, cross-platform test verification, full Perceive frame decoding, pixel-level projection/overlay, detector, tracker, cross-camera association, database, API, worker, UI, analytics, ML, and digital-twin rendering. Project PyTorch/CUDA is intentionally not configured. The MVP is not complete.

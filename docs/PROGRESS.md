# Progress

Status date: 2026-11-27.

## Completed and executed

- Audited an empty Git repository and the available tools.
- Verified Node.js 24.16.0, npm 11.13.0, Git 2.49.0; confirmed Python and FFmpeg are unavailable in `PATH`.
- Established the P0-01 local Git baseline from an explicit allowlist after file-size, secret-pattern, ignore-rule, license/provenance, staged-diff, and regression checks; no remote push was performed.
- Strengthened `.gitignore` for raw/processed data, generated reports, portable tools, virtual environments, caches, model weights/checkpoints, local secrets, and common credential/key files.
- Researched official Perceive, MMPTRACK, WILDTRACK, MultiviewX, and MOT17 sources.
- Downloaded Perceive scenario 007: six MP4s, source manifest, floor-track ground truth, scene calibration, and six stereo calibrations.
- Validated publisher SHA-256 for every MP4, camera/scene linkage, synchronized 500-frame/15 FPS streams, fisheye model declarations, grid geometry, and ground-track presence.
- Intersected all six camera central optical rays with `z=0`; all intersections fall inside the declared floor extent.
- Added a versioned dataset manifest, validation scripts, MP4 inspector, spatial mapping functions, tests, and Phase 0 documentation.
- Traversed the complete Perceive inventory, downloaded only site08 metadata/calibration and two decimated STLs, and established a NO-GO for aligning public site08 clips with CAD.
- Parsed and rendered the site08 STL top-down; verified the scene's explicit `0.001` CAD scale and documented the absence of semantic labels.

## Test evidence

`npm run phase0:verify` passes four tests: manifest consistency, synchronized MP4 metadata, the central-ray spatial sanity check, and the dependency-free ASCII STL fixture. `npm run inspect:cad` also completes for the separate site08 audit assets. No CV/ML metrics exist yet.

## Not completed

Reproducible Python/FFmpeg bootstrap, visual video-frame inspection, pixel-level projection/overlay, detector, tracker, cross-camera association, database, API, worker, UI, analytics, ML, and digital-twin rendering. A portable ignored Python runtime exists locally, but FFmpeg/FFprobe are not installed and the environment is not reproducible from Git. The MVP is not complete.

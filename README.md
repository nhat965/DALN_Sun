# SmartStore AI

SmartStore AI is a research-oriented system for anonymous multi-camera customer tracking, spatial analytics, and a retail digital twin. The repository is currently at **Phase 0: feasibility research**. It does not claim an MVP or production readiness.

## Verified Phase 0 result

The local sample is Perceive scenario `007_site03_sparse_tracks`: six synchronized, privacy-processed stereo MP4 streams, matching fisheye/stereo calibration, scene camera poses, and two anonymous floor-plane ground-truth tracks. Publisher SHA-256 hashes, MP4 structure, frame count, FPS, camera IDs, scene IDs, grid geometry, and a central-ray-to-ground sanity projection are validated automatically.

The sample is **not sufficient for the final digital twin requirement**: its `site03` scene explicitly has no CAD model, while the public STL files belong to `site08`. The repository therefore refuses to attach those STL files to this session.

## Reproduce the current checks

Requirements: Node.js 20 or newer. The checked machine has Node.js 24.16.0. Python and FFmpeg are not currently available in `PATH`.

```powershell
npm run phase0:verify
```

The raw sample lives under `datasets/raw/` and is intentionally ignored by Git. Its declarative linkage is in `datasets/manifests/perceive-site03-scenario007.json`.

## Current status

- Phase 0 metadata research: complete for the shortlisted sources at the level documented in `docs/DATASET_FEASIBILITY_REPORT.md`.
- Perceive sample download and consistency validation: complete.
- Camera pose to ground-plane sanity projection: complete; not a reprojection benchmark.
- Person detector, tracker, API, database, and dashboard: not started.
- Full same-site CAD digital twin: blocked for Perceive site03; requires another verified dataset/site or a clearly labeled reconstruction.

Read `docs/PROGRESS.md`, `docs/KNOWN_ISSUES.md`, and `docs/ROADMAP.md` before extending the project.

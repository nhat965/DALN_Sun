# Phase 0 Audit

> Historical snapshot: this audit predates the P0-01 Git baseline and the completed P0-02 through P0-08 milestones. Use `PROGRESS.md`, `ARCHITECTURE_ALIGNMENT.md`, and `ROADMAP.md` for current status. The original evidence is retained unchanged below.

Audit date: 2026-11-27. Repository state: no commits yet; all project files are untracked, while raw datasets are intentionally ignored. No user files were deleted or overwritten.

## Re-executed quality gate

`npm run phase0:verify` completed successfully. The existing three tests passed: site03 manifest consistency, six synchronized MP4 container streams, and the explicit central-ray working-convention check. `git diff --check` reported no whitespace errors.

## Environment

| Component | Observed state |
|---|---|
| PowerShell | 7.6.9 |
| Node.js / npm | 24.16.0 / 11.13.0 |
| Git | 2.49.0.windows.1 |
| Python / virtual environment | Not available in `PATH`; not configured |
| FFmpeg / FFprobe | Not available in `PATH` |
| GPU | NVIDIA GeForce RTX 3050 Laptop GPU, driver 537.70, 4096 MiB |
| CUDA/PyTorch usability | Not verified; GPU presence is not treated as CUDA readiness |

## Module status and audit findings

| Module | Status | Evidence / critical gap |
|---|---|---|
| Dataset manifest | Partial, working for one sample | Declarative site03 manifest exists; no JSON Schema/Pydantic validation yet |
| Dataset validator | Working but not general | Hard-coded provenance, `cad_file === null`, site03 messages, exact baseline range, and source shape; scene revision uses unsafe `startsWith` |
| MP4 inspection | Partial | Reads dimensions, media duration, sample count and derived FPS; does not decode codec, PTS/DTS, frame drops, or visual content |
| Spatial mapping | Prototype only | Quaternion rotation, ray/ground intersection and world-to-grid; optical-axis convention remains inferred |
| Calibration engine | Not implemented | No polynomial pixel↔ray, resolution transform, camera/world projection, coverage, or error metrics |
| Ground-truth adapter | Not implemented | Validator reads raw track structure but does not emit normalized point records |
| Computer vision | Not implemented | No detector, tracker, results schema, latency or FPS benchmark |
| Multi-camera association | Not implemented | Research design only |
| Backend / jobs / database | Not implemented | Design documentation only |
| Frontend / timeline / digital twin | Not implemented | No application code |
| Tests | Phase 0 smoke tests only | Three integration-heavy Node tests depend on local ignored raw data; negative fixtures were absent at audit start |

## Dataset inventory audit

The Hugging Face API was traversed through every pagination page at revision `6cf0e1066653f7efe1d0aae5c49860b19ef9a6e5`.

- `testcases/`: 82 directories across site01–site07; zero site08 testcases.
- `unlabeled/`: 84 segment directories plus `index.json`; only two belong to site08.
- Site08 public clips: one unversioned camera `C0000048`, stereo, 15 FPS; both explicitly declare `calibrated=false`, `scene_key=null`, `ground_truth=false`.
- Calibration store: three `C0000048` revisions, thirteen site08 scene JSONs, four site08 ArUco result files, and six site08 STL variants.
- Strongest spatial asset set: `site08_scene01_v3` references `site08_model_v4.few-triangles.stl`, scale `0.001`, and four versioned cameras including `C000000048_v1`.
- No official field links either public site08 segment to that scene/revision. Selecting v1, v2, or v3 by camera number alone would be an unsupported assumption.

Decision: site08 is usable for a clearly separated CAD/calibration explorer, but **NO-GO** for aligned video playback, trajectory benchmark, or camera projection on the public clips. Site03 remains the tracking benchmark and must use only its coordinate grid.

## Immediate critical fixes for Phase 1

1. Provision Python 3.11/3.12 and FFmpeg reproducibly, then verify CPU fallback before installing GPU-specific packages.
2. Replace site-specific Node validation with a typed, adapter-based manifest layer and exact revision/scene relationships.
3. Preserve the current Node gate until Python parity and negative tests pass.
4. Confirm the official polynomial camera implementation and encoded-video resize/crop transform before pixel projection.
5. Build the first UI around site03 coordinate data; expose site08 CAD only as a separate, unaligned dataset record.

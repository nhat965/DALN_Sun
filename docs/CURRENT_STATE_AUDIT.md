# Current State Audit

> Historical snapshot: this file records the pre-baseline audit of 2026-11-27. Its statements about no commits, missing environment/video/calibration implementation, and recommended P0-01 work are superseded by P0-01 through P0-08 and the 2026-11-30 ARCH-01 review. Use `PROGRESS.md`, `ARCHITECTURE_ALIGNMENT.md`, `SYSTEM_ARCHITECTURE.md`, and `ROADMAP.md` for current status. It is retained as audit history rather than rewritten as if its original evidence were current.

Audit date: 2026-11-27 (Asia/Bangkok). Audited repository: `D:\Đồ án liên ngành`.

## Executive result

The repository is a functioning but narrow Phase 0 research foundation, not an AI MVP or retail-operations product. Its dependency-free Node gate validates one real, privacy-processed Perceive site03 sample and performs bounded MP4, spatial, and STL checks. The intended detector, tracker, camera association, pixel projection, AI evaluation, backend, frontend, POS, forecasting, replenishment, routing, and workforce functions are not implemented.

The audit changed documentation only. No running code, manifest, raw asset, or test was modified. Existing behavior was retained, and the complete available Node gate passed both before and after the documentation changes.

## Scope reviewed

The review covered `AGENTS.md`, `README.md`, all files under `docs/`, `scripts/`, `tests/`, and `packages/`, the reference file in `datasets/manifests/`, the site08 audit catalog, `package.json`, `pyproject.toml`, `.gitignore`, and `.env.example`. Ignored raw assets were inspected only through the existing validation commands and inventory evidence; their contents were not changed.

## Implementation status

| Capability | Status | Evidence |
|---|---|---|
| Site03 dataset manifest and provenance binding | Implemented and executed for one sample | `datasets/manifests/perceive-site03-scenario007.json`; validator passed |
| Publisher hash, file presence, camera/scene/grid linkage | Implemented and executed, site-specific | `scripts/validate_dataset.mjs`; six MP4 hashes passed |
| MP4 container metadata inspection | Implemented and executed, partial | Six streams reported 1792×672, 500 samples, ~15 FPS |
| Quaternion rotation, ray/ground intersection, grid mapping | Implemented and executed as a sanity check | `packages/spatial_mapping/index.mjs`; six central rays inside extent |
| ASCII STL geometry inspection and top-down rendering | Implemented and executed | Tetrahedron fixture passed; two separate site08 models inspected |
| Automated tests | Implemented, limited | Four Node tests; one relies on ignored local dataset, one self-contained STL fixture |
| General manifest/schema system | Documented requirement, not implemented | Current validator contains site03/provenance/CAD constants |
| Video pixel decoding and visual verification | Not implemented | No installed FFmpeg/FFprobe; OpenCV runtime exists locally but no repository decoder |
| Polynomial fisheye pixel↔ray and resize/crop transform | Documented, blocked | Publisher semantics/preprocessing transform not confirmed |
| Ground-truth normalization | Documented, not implemented | Raw structure is read only by validation code |
| Person detection and per-camera tracking | Documented, not implemented | No model, adapter, output schema, or executed metric |
| Cross-camera association | Design only | `docs/MULTI_CAMERA_TRACKING.md`; no runtime module |
| Experiment/evaluation pipeline | Design only | `docs/EXPERIMENT_PLAN.md`; no executed CV/ML metrics |
| 2D application or 3D digital twin | Design only / blocked | Site03 has no CAD; site08 assets cannot be aligned to its public video |
| API, database, workers, frontend | Design only | Documentation exists; no runtime code |
| POS, placement optimization, forecasting, replenishment, routing, staffing | Not started and deferred | Added as long-term direction, outside current task scope |

## Executed test evidence

Commands were run from the audited D-drive repository on 2026-11-27:

| Command | Result |
|---|---|
| `npm run phase0:verify` | Passed; exit 0 |
| `npm test` (invoked by the Phase 0 command) | 4 passed, 0 failed, 0 skipped |
| `npm run validate:dataset` | Passed all emitted checks for site03 scenario 007 |
| `npm run inspect:videos` | Six MP4 containers; each 500 samples, 1792×672, approximately 15 FPS |
| `npm run verify:projection` | Six camera central rays inside declared site03 floor extent |
| `npm run inspect:cad` | Exit 0; site08 v3/v4 ASCII STL reports and previews generated separately from site03 |
| `git diff --check` | Exit 0 before and after documentation edits |

These results are smoke/integrity evidence. They are not person-detection, tracking, association, reprojection, localization, behavior, or business-performance benchmarks.

## Environment and repository state

- Node.js 24.16.0 and npm 11.13.0 execute the current gate.
- A portable ignored Python 3.12.10 runtime imports NumPy 2.5.5, SciPy 1.18.1, OpenCV 5.1.0, Pydantic 2.14.4, and pytest 9.2.0. This is local evidence, not a reproducible repository setup.
- No `ffmpeg.exe` or `ffprobe.exe` is installed under `.tools` or available to the project audit. A 7,331,555-byte incomplete download is not treated as a tool installation.
- The NVIDIA RTX 3050 Laptop GPU was previously inventoried, but CUDA/PyTorch usability remains unverified.
- Git reports no commits and no tracked files; project files are untracked. `.tools/`, `datasets/raw/`, and generated reports are ignored as intended.

## Findings, debt, and blockers

### High priority

1. **No source-control baseline.** With no commit or tracked file, regression history, reviewable diffs, and recovery are weak even though local tests pass.
2. **Validator is sample-specific.** It hard-codes `real_privacy_processed`, no CAD, site03-oriented messages, polynomial model, and a narrow stereo-baseline range. It is not yet the generalized manifest gate described by the documentation.
3. **Scene revision check is unsafe.** `startsWith(manifest.scene_id)` can accept an unrelated suffix. Exact, schema-aware identity/revision matching is required.
4. **Manifest paths are trusted.** `path.resolve(root, relativePath)` is not followed by a containment check, so an untrusted manifest could reference files outside its declared root.
5. **No negative validation suite.** Duplicate-camera behavior is checked, but malformed/malicious manifests, wrong-site layout, bad numeric values, path escape, unsupported calibration, and revision conflicts lack isolated fixtures.
6. **Pixel geometry is blocked.** The generic `polynomial<8>` mapping and native 2592×1944 to encoded 896×672 sensor-view transform are not confirmed. Detector footpoints must not be projected until this is resolved.

### Medium priority

7. The MP4 inspector loads each complete file into memory, parses a small subset of ISO BMFF, and does not validate codec, PTS/DTS, dropped frames, corruption, stereo content, or privacy processing. Extended/truncated boxes need stronger bounds checks.
8. The projection script assumes quaternion order and local `+Z`, does not validate quaternion normalization, and reports JSON without a failing exit code when the spatial result itself is false. The test currently catches the reference case only.
9. Phase 0 tests depend on ignored local raw data, so a clean clone cannot run the full gate without a documented acquisition/check command or compact legal fixtures.
10. The STL parser supports ASCII only. Edge-count watertightness does not prove consistent winding, lack of self-intersection, valid semantics, or units; signed volume may be misleading for reversed/mixed winding.
11. Python dependencies are not declared in `pyproject.toml`, and the working portable runtime is ignored. The README/Progress/Phase 0 audit statements about tool availability are now stale relative to the local portable Python evidence, though Python remains absent from system `PATH`.
12. Several scripts use default paths tied to the reference sample. A future adapter/CLI must require explicit manifest selection and produce stable machine-readable errors.

### Dataset blockers

- Perceive site03 provides synchronized calibrated video and floor tracks but no same-site CAD and no per-camera 2D boxes.
- Site08 provides CAD/calibration candidates but its two public clips are single-camera, explicitly uncalibrated, scene-less, unlabeled, and ambiguous across three camera revisions. It remains separate from site03.
- No current verified source supports every desired metric and digital-twin requirement. MMPTRACK access and other candidate licenses remain unresolved.

## Documentation consistency observations

`API_SPECIFICATION.md`, `DATABASE_DESIGN.md`, `MULTI_CAMERA_TRACKING.md`, `EXPERIMENT_PLAN.md`, and `DIGITAL_TWIN.md` are useful target designs but have no corresponding runtime modules. `DEMO_GUIDE.md` still says to expect three tests while the suite now has four. `PROGRESS.md`, `README.md`, `KNOWN_ISSUES.md`, and `PHASE0_AUDIT.md` predate the portable Python setup and should be reconciled in a later documentation-maintenance task; this audit does not rewrite them because the requested change set is limited to the three direction documents plus this report.

## Recommended next task

Implement roadmap tasks P0-01 through P0-05 as one bounded hardening increment: establish a safe Git baseline, add a reproducible environment/doctor command, define a generalized manifest schema, harden exact identity and root-contained path validation, and add negative fixtures. Preserve the existing Node behavior and require `npm run phase0:verify` to stay green. Do not begin detector/tracker work until P0-06 through P0-08 provide typed adapter parity, decoded-frame evidence, and confirmed calibration conventions.

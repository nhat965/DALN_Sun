# SmartStore AI

Run `npm run product:start` for the main Visual Intelligence interface at <http://127.0.0.1:18767/app/>. Run `npm run spatial:citic` for the real-source CITIC research Twin in that same interface. Frontend build/setup: [frontend/README.md](frontend/README.md). R1 source, coordinates and validation limits: [docs/SMARTSTORE_R1.md](docs/SMARTSTORE_R1.md).

SmartStore is a privacy-preserving retail decision-support project. Run `node packages/retail_dashboard/server.mjs --spatial` and open `http://127.0.0.1:18767/twin/` to inspect the Site03 coordinate extent, camera frames and anonymous trajectories from verified local artifacts. The product route `http://127.0.0.1:18767/product/` presents separately scoped behavior and commerce fixtures. [Spatial research decisions](docs/ALGORITHM_DECISION_RECORD.md) · [Dashboard 03 and commerce contracts](docs/SMARTSTORE_DASHBOARD_03.md) · [Product roadmap](docs/SMARTSTORE_PRODUCT_ROADMAP.md)

P2-05 offline replay implementation and evidence instructions: see [docs/SYNCHRONIZED_2D_REPLAY.md](docs/SYNCHRONIZED_2D_REPLAY.md). Canonical browser acceptance and regression gates passed; see the finalization evidence in that document.

P1-09 adds a reproducible compatibility/operational evaluation harness over the accepted P1-04–P1-08 artifacts and P1-02 Ground Truth. The harness passes while all incompatible scientific accuracy metrics remain explicitly unevaluated. See [Reproducible Evaluation Harness](docs/REPRODUCIBLE_EVALUATION_HARNESS.md).

P1-08 implements deterministic hybrid geometry/time/motion/appearance association with complete candidate accounting and anonymous run-scoped Global IDs. The accepted real-data run correctly retained two competing candidates as ambiguous and accepted no cross-camera link. See [Hybrid Multi-camera Association](docs/HYBRID_MULTI_CAMERA_ASSOCIATION.md).

P1-07 adds local, session-scoped OSNet x0.25 appearance feature extraction for future association without creating identities. See [Appearance Re-ID Baseline](docs/APPEARANCE_REID_BASELINE.md).

P1-06 provides an evidence-preserving local-track-to-world adapter. See [Perception-to-Geometry Adapter](docs/PERCEPTION_TO_GEOMETRY_ADAPTER.md).

SmartStore AI uses anonymous multi-camera customer tracking, spatial analytics, and a retail digital twin to support store operations. The repository has accepted Phase 0, P1-01 through P1-10, saved-artifact trajectory fusion, and the P2-04/P2-05 analytics and replay pilot. Site03 physical synchronization and store-level KPI accuracy remain unevaluated.

P1-10 orchestrates the accepted detector, local tracker, geometry, appearance, association, and evaluation stages in the **Research-Integrated Hybrid Architecture v2.0**. The Business Dashboard reads downstream P2-04 evidence without model execution. The separate [Scene041 detection experiment](docs/P2_01_STAGE_D2_RESULTS.md) reports annotation-relative results for synthetic warehouse imagery.

## Verified Phase 0 result

The local sample is Perceive scenario `007_site03_sparse_tracks`: six publisher-declared synchronized, privacy-processed stereo MP4 streams, matching fisheye/stereo calibration, scene camera poses, and two anonymous floor-plane ground-truth tracks. Publisher SHA-256 hashes, MP4 structure, stream-reported counts/rates, packet timing, camera IDs, scene IDs, grid geometry, and the source-defined camera geometry are validated automatically. Metadata alignment and calibration geometry are verified; physical camera synchronization and physical accuracy are not.

The sample is **not sufficient for the final digital twin requirement**: its `site03` scene explicitly has no CAD model, while the public STL files belong to `site08`. The repository therefore refuses to attach those STL files to this session.

## Environment setup

Requirements are Git, Node.js 20 or newer, standard CPython 3.12, and working FFmpeg plus FFprobe. On Windows, create the isolated project environment with:

```powershell
npm ci
& .\scripts\setup_environment.ps1 -Profile cv -DoctorScope all
npm run env:doctor
npm run env:ffmpeg-smoke
npm run validate:manifests
```

`npm ci` installs the locked Node validation dependency. The PowerShell bootstrap uses exact Python lock files, retains an existing valid `.venv`, handles spaces and Unicode paths, and does not install PyTorch, pretrained weights, drivers, or CUDA. See `docs/ENVIRONMENT_SETUP.md` for prerequisites, FFmpeg discovery, CPU/GPU interpretation, JSON reports, and troubleshooting.

## Test scopes and Phase 0 checks

The test suites make raw-data and platform dependencies explicit:

```powershell
npm run test:unit
npm run test:synthetic
npm run test:environment
npm run test:security
npm run test:detector
npm run test:clean
```

`test:clean` runs the non-dataset suites plus tracked metadata validation. It does not claim real-dataset verification. `test:security` treats a skipped symlink/junction check as a blocking failure. Machine-readable reports are available with `-- --json`. See `docs/TESTING.md` for classification, prerequisites, missing-data behavior, and the executed clean-clone procedure.

To run the full Phase 0 checks, including the ignored real dataset:

```powershell
npm run phase0:verify
```

P0-06 adds manifest-driven FFprobe inspection with explicit stream selection and rational packet timestamp analysis. P0-07 adds secure Node-authorized, Python/FFmpeg streaming decode with frame-level timestamps and geometric stereo extraction:

```powershell
$env:SMARTSTORE_FFMPEG_DIR = 'C:\trusted\ffmpeg\bin' # only when not already on PATH
npm run inspect:videos
npm run test:decoding
npm run decode:videos
```

See `docs/VIDEO_INSPECTION.md` for packet semantics and `docs/VIDEO_DECODING.md` for the frame contract, pixel/timestamp association, executed 3,000-frame result, ignored preview artifacts, and the unverified physical-synchronization conclusion.

The raw sample lives under `datasets/raw/` and is intentionally ignored by Git. Its declarative linkage is in `datasets/manifests/perceive-site03-scenario007.json`.

The Draft 2020-12 schema and semantic checks validate tracked manifests without raw data. Physical/full scopes require an explicit authorized dataset root and never fall back silently:

```powershell
node scripts/validate_manifest_schema.mjs --scope semantic datasets/examples/synthetic-monocular.json
node scripts/validate_manifest_schema.mjs --scope physical --dataset-root "D:\approved\dataset" "path\to\manifest.json"
```

See `docs/DATASET_MANIFEST_SCHEMA.md` and `docs/DATASET_VALIDATION.md`. P0-04 is complete: real file-symlink and junction security fixtures execute on the current Windows host. P0-05 keeps those checks isolated and requires zero security skips for acceptance.

A clean environment setup does not provide the raw dataset. The full command below succeeds only after the approved site03 assets have been acquired and verified locally.

## Current status

- Phase 0 metadata research: complete for the shortlisted sources at the level documented in `docs/DATASET_FEASIBILITY_REPORT.md`.
- Perceive sample download and consistency validation: complete.
- Container/packet inspection and full CPU decoding of all six videos: complete; 3,000 decoded frames and 6,000 stereo regions verified. P0-08 verifies left→`sensor0`, right→`sensor1`, the 81/28 origin-scale mapping to native pixels, and encoded-pixel→world-ray geometry. Physical synchronization remains unverified.

Calibration commands:

```powershell
npm run test:calibration
npm run verify:calibration
```

Generated calibration JSON/Markdown stay under `reports/generated/` and are ignored by Git.
- Camera pose to ground-plane sanity projection: complete; not a reprojection benchmark.
- Perception and association: YOLOX-Tiny, ByteTrack, localization, OSNet appearance, hybrid association, and geometric fusion have saved Site03 evidence. The dashboard runs locally on that evidence. POS integration, the production API, and persistent application storage remain planned.
- Full same-site CAD digital twin: blocked for Perceive site03; requires another verified dataset/site or a clearly labeled reconstruction.

Read `docs/PROGRESS.md`, `docs/KNOWN_ISSUES.md`, and `docs/ROADMAP.md` before extending the project.

P1-05 now provides an executed CPU ByteTrack local-tracking baseline over continuous real frames. See `docs/LOCAL_TRACKING_BASELINE.md`. Local IDs are camera/sensor/run scoped and are not unique customers or cross-camera identities.

Architecture decisions and external-component licensing/reuse status are maintained in `docs/ARCHITECTURE_ALIGNMENT.md`, `docs/SYSTEM_ARCHITECTURE.md`, and `docs/RESEARCH_AND_OPEN_SOURCE.md`.

# SmartStore R1 — spatial research foundation

## Run the accepted local replay

From the canonical repository `D:\Đồ án liên ngành`:

```powershell
npm run spatial:citic
```

Open <http://127.0.0.1:18767/app/?source=RESEARCH&dataset=citic#twin>. The main product now uses the previously accepted Visual Intelligence interface at `/app/`, including its blue/slate sidebar, 3D simulation and business views. The Research source selector keeps Site03 and CITIC separate while the Twin and Camera views share the selected source clock. The old `/product/` and `/twin/` routes remain available for compatibility. CITIC uses 750 decoded frames per camera, source indices [0,750), video-local 25 Hz, with source images, YOLOX-Tiny detections, camera-local ByteTrack events and derived ground projections. Seek to frame261 for visible tracked people. Replay uses verified proportional JPEGs and native-coordinate SVG overlays under a shared PTS cursor. It is an offline frame replay, not live video ingestion.

## Provenance and limits

Primary source is CITIC-MTMC capture3, Git `7b2f3a6e2564f179ef33947bf2ef890d82817b02`, exact DOI <https://doi.org/10.5281/zenodo.17512043>, version `v2025-11-03_lfs`. HallSeg and HallWide belong to the same research-centre entrance hall HA. It is **real non-retail research**. Source data license is CC-BY-NC-SA-4.0; publisher code is MIT. Attribution: GTEC-UDC / CITIC-MTMC. Research use does not establish commercial deployment permission. Raw assets remain ignored under `datasets/raw/citic-mtmc/<revision>`.

The raster is 765×405 at25px/m, world bounds [0,0,30.6,16.2]m; X right and Y down. Publisher room rectangles, doors and coverage polygons are manually authored simplified geometry. Ground z=0 is the publisher computational plane. This is no surveyed retail CAD. Camera marker positions are displayed without substituting them into calibration. HallWide's marker and derived optical centre differ by6.334139m in3D /0.557389m inXY, including unresolved height/handedness semantics; this is not measured calibration error.

Source pairing, integer timestamps and projection round trips are verified. Independent physical synchronization remains **UNVERIFIED** and localization/association accuracy **NOT_EVALUATED**. No reference survey or independent image/world landmarks were supplied. A box bottom centre is only derived localization, uncertainty UNKNOWN. Rejected/out-of-coverage and missing points are null; trajectories break across gaps. Empty processed frames remain explicit.

Analytics are per-camera occupancy, local track counts, observed contiguous track-seconds,0.5m heat cells, censored room visits/dwell and adjacent room transitions. They do not yield unique customers or verified entry/exit flow. There is no checkout zone, queue metric or cross-camera identity. Raw sources are `real`; derived geometry, images, predictions and analytics are `reconstructed`; synthetic diagnostics remain separately labeled. Interpolated smartphone waypoint GT is evaluation-only and excluded from inference and product predictions. No phone accounts, BLE data, facial recognition, demographic inference or cross-visit IDs enter the adapter. Commerce/POS/inventory remain **SIMULATION**.

## Reproduce

Use the existing supported environment override on this host:

```powershell
$env:SMARTSTORE_PYTHON='D:\Đồ án liên ngành\.tools\python-embed\python.exe'
$env:SMARTSTORE_USE_PROJECT_TOOLS='1'
npm run env:doctor
node scripts/acquire_citic_subset.mjs --canonical-root 'D:\Đồ án liên ngành'
npm run spatial:citic:build -- --run capture3-new-run --select
```

Acquisition verifies pinned bytes and hashes, reuses exact existing files, and downloads only the11 declared assets (59,101,191 bytes), never the full archive. Builder verifies source hashes/4094 integer PTS per stream and uses the existing20,219,662byte YOLOX-Tiny model (SHA256427cc366d34e27ff7a03e2899b5e3671425c262ea2291f88bb942bc1cc70b0f7), OpenCV DNN CPU and existing ByteTrack. Tracking input confidence.10/NMS.45 and ByteTrack thresholds remain unchanged; only nominal source FPS is25. This policy is distinct from the historical.30 detection baseline, whose source code and results are unchanged. No training or new model download.

Run names are immutable: an existing output directory fails. `--select` updates the tracked manifest-hash pointer only after a complete sealed run is produced. Restart the product server after selecting a run. Missing, truncated or hash-modified bundles return UNAVAILABLE, never plausible zero analytics. The loopback server accepts only local GET requests and sealed allowlisted assets. Scientific GT is not served by the new CITIC routes.

```powershell
$env:SMARTSTORE_CITIC_MAP_CONFIG='D:\Đồ án liên ngành\datasets\raw\citic-mtmc\7b2f3a6e2564f179ef33947bf2ef890d82817b02\map_config'
npm run test:spatial-foundation
& $env:SMARTSTORE_PYTHON -m pytest -q tests/python/test_spatial_foundation_inference.py
node scripts/validate_manifest_schema.mjs --scope semantic --json datasets/manifests/citic-mtmc-capture3.json
npm run spatial:setup:validate -- --export-draft capture3-new-draft
npm run phase0:verify
```

Store Setup MVP validates only the supported pinned CITIC JSON+PNG/calibration/offline-video format and exports a new ignored draft. It is not a general store upload wizard, manual homography solver or RTSP/ONVIF deployment. Real-store setup still requires a same-store measured plan, independently checked camera calibration and synchronization, business-zone configuration, rights/privacy review, representative evaluation labels and actual POS/inventory adapters.

## Compatibility and decisions

Dataset Manifest1.0.0 is reused. Historical schemas and Prediction Record bytes are unchanged. `bundle.mjs` validates an additive source-specific product view (`schemaVersion:1`, `sourceKind:CITIC_CAPTURE3`) because the old Site03 view does not represent a same-site raster, mono source images or publisher Y-down geometry. No old scientific contract is redefined. The existing Twin, server and Research product panel are extended; no parallel dashboard is introduced. Alias normalization is explicit: manifest `citic-research-center`/`entrance-hall`/`citic-capture3` maps only to locked publisher scope `CITIC`/`HA`/`capture3` at the same revision.

R1 implementation and operational demonstration are research-only. Detailed canonical execution, test results, dataset selection and independent QA evidence belong in `reports/generated/smartstore-r1/20261205-foundation/`, with the sealed replay in `reports/generated/citic-spatial/r1-capture3-750-canonical/`. Reports/media are intentionally ignored; this document and pinned acquisition/build commands preserve reproducibility in Git.

Full regression on 2026-12-05:558/603 passed;45 existing PhysicalAI cases are blocked by inaccessible ignored report directories and fixture output placement. The affected package/tests/runner/config remain byte-identical to the pre-R1 snapshot. Targeted R1 Node17/17/Python12/12 and product regressions pass. Overall acceptance remains PARTIAL; do not interpret this integration as a full-regression or deployment PASS.

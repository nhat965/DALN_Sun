# Known Issues

- P0-02 was verified on Windows x64. Linux/macOS bootstrap scripts are not implemented; their environment doctor paths are designed but unverified.
- A portable Python remains under ignored `.tools`, but the bootstrap rejects it and the project uses a standard CPython 3.12 `.venv` instead.
- FFmpeg/FFprobe are installed on the current machine and pass a synthetic smoke test, but a clean clone must install or explicitly configure trusted binaries separately.
- System Python has PyTorch 2.5.1+cu121 with working CUDA, but project `.venv` intentionally has no PyTorch. This external observation is not reproducible project AI readiness.
- The P0-01 baseline is local only; no Git remote is configured and nothing has been pushed.
- The full Phase 0 gate requires ignored Perceive raw assets, so a clean clone needs a documented acquisition/verification workflow before it can reproduce all tests.
- The current dataset validator is site03-specific, uses prefix-based scene matching, and does not yet enforce that resolved manifest paths stay inside the declared dataset root.
- The integrated browser blocks local `file://` playback, so downloaded MP4 content has not been visually inspected; container metadata and publisher hashes were verified.
- Perceive site03 has no same-site CAD model or background image in the inspected scene calibration.
- Site08 has matching scene/CAD assets, but its public clips explicitly have no scene key, calibration association, or ground truth; three possible camera revisions make automatic alignment unsafe.
- `site08_scene02_v1.json` contains the different embedded scene key `site08_scene01_v3`; strict adapters must report this rather than normalize it silently.
- Scenario 007 ground truth is floor-track based and lacks per-camera 2D bounding boxes, constraining HOTA/IDF1 evaluation.
- The publisher's generic `polynomial<8>` fisheye model still needs a verified arbitrary pixel↔ray implementation; only a central-ray working convention has been tested.
- Native calibration resolution (2592×1944 per sensor) differs from each encoded stereo half (896×672); the publisher preprocessing transform must be confirmed before pixel projection.
- Perceive's dataset card subtotal (2.36 GB) and current repository tree size (4.64 GB) differ because the repository evolved; use file-level metadata for downloads.
- MMPTRACK requires signed terms and maintainer approval; its actual package and license text were not inspected.
- WILDTRACK and MultiviewX official pages/repositories do not expose sufficiently clear dataset-license terms for unqualified use.
- No detector, tracker, backend, database, frontend, ML model, or benchmark metric is implemented yet.

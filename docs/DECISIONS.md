# Decision Log

## 2026-11-27 — Perceive scenario 007 is the Phase 0 reference

Chosen because it is publicly accessible, small (~68 MB video), truly multi-camera, synchronized, calibrated, and includes global floor tracks. It is not declared sufficient for the final MVP.

## 2026-11-27 — Reject site08 STL for site03 playback

The inspected `site03_scene03` file has an empty `cad-model-key`; the public STL listing contains site08 models. Combining them would violate spatial provenance.

## 2026-11-27 — Use dependency-free Node utilities for Phase 0

Node.js 24 is available; Python and FFmpeg are absent from `PATH`. Phase 0 validators therefore use only Node built-ins. The target Phase 1 stack remains Python/FastAPI/PyTorch.

## 2026-11-27 — Treat the initial projection as a sanity check

Central optical rays intersecting `z=0` verify pose/extent coherence. They are not reported as reprojection or localization accuracy because independent correspondences are missing.

## 2026-11-27 — Keep site03 benchmark and site08 spatial assets separate

Site08 has CAD and scene calibration, but its two public video segments are single-camera, unversioned, explicitly uncalibrated, scene-less, and unlabeled. The CAD may be explored independently; it cannot be aligned to those clips without new publisher evidence.

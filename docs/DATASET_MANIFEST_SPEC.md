# Dataset Manifest Specification (Legacy 0.1.0)

This document describes the original Site03-specific format. The generalized version `1.0.0` contract, compatibility strategy, and validation layers are documented in `DATASET_MANIFEST_SCHEMA.md`. Do not use this legacy document as the template for a new dataset.

Version `0.1.0` binds assets that are allowed to enter one processing run. The reference instance is `datasets/manifests/perceive-site03-scenario007.json`.

Required identity fields are `dataset_id`, immutable `dataset_revision`, `site_id`, `session_id`, and `scene_id`. `provenance` must be one of `real`, `real_privacy_processed`, `reconstructed`, or `synthetic`. License and permitted use must be recorded.

Every camera entry must contain a unique camera ID, video path, matching calibration path, and an integrity hash when the publisher supplies one. The source manifest camera set and scene-calibration camera set must match exactly.

Timebase records the master clock, FPS, epoch semantics, and expected frames. If dates are anonymized, the manifest must say so. Coordinates record world unit, ground plane, grid origin/cell/size, axis convention, and layout version/source.

Layout assets are site-scoped. A missing layout is represented by `cad_file: null`; a file from another site is invalid. The compatibility adapter normalizes this document before the common validation pipeline. Perceive-only scene, camera, calibration, MP4-header, grid, and timebase checks are retained in the explicit Site03 profile; generic path, identity, reference, file, and checksum checks are not duplicated here.

P0-08 consumes the legacy document through a separate Calibration Contract 1.0.0. The adapter preserves exact camera order, requires exact scene/camera identity, secure-resolves assets within the authorized root, and rejects cross-site input. The publisher resource suffix may be reported as evidence, but it does not populate the absent legacy `calibration.revision` field. Migration is additive: do not modify Manifest 1.0.0 in place; introduce a new manifest version if calibration transforms later become first-class manifest entities.

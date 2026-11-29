# Unified Dataset Manifest Schema

Status date: 2026-11-28. Schema version: `1.0.0`. Validation standard: JSON Schema Draft 2020-12.

## Purpose and validation layers

`schemas/dataset-manifest-1.0.0.schema.json` is the single structural source of truth for SmartStore dataset manifests. Node validation uses pinned Ajv 8.20.0 against that file; there is no separate Python schema.

Validation is deliberately separated into three layers:

1. **Structural (P0-03, implemented):** JSON types, required properties, enums, supported schema version, numeric ranges, SHA-256 syntax, relative-path syntax, camera/sensor shape, and optional sections.
2. **Semantic (P0-04, implemented):** unique IDs, reference resolution, exact site/scene/revision consistency, sensor membership, cross-entity consistency, and bounded metadata relationships.
3. **Physical assets (P0-04, implemented and executed):** authorized-root enforcement, lexical/canonical containment, real file-symlink/junction handling, existence, regular-file checks, streaming checksum, and file size. The current Windows acceptance run executed the required link fixtures with no skips.

A structural `PASS` does not mean referenced files exist, references resolve, assets belong to the same site, or metadata was independently verified.

## Identity and provenance

Required top-level fields are:

- `schema_version`: exactly `1.0.0`.
- `dataset`: identity, revision, source, provenance, license, and classification.
- `site`: site, scenario, scene, and explicit scene revision.
- `dataset_root`: machine-independent relative root for physical validation later.
- `assets`: normalized file references; it may be empty for metadata-only manifests.
- `cameras`: one or more camera declarations.
- `video_streams`: zero or more stream declarations.

Dataset and asset provenance use `real`, `reconstructed`, `synthetic`, `mixed`, or `unknown`. Asset provenance is required even when it repeats dataset-level provenance, so a mixed dataset does not lose per-asset evidence. Verification fields use `verified`, `unverified`, `partially_verified`, `unknown`, or `not_applicable`.

License identity and license verification are separate. A license string copied from a legacy manifest is not silently upgraded to `verified`. Data classification is `public`, `restricted`, `confidential`, or `unknown`.

## Entity relationships

```text
dataset + site
      |
      +-- assets <---------- video_streams
      |      ^                     |
      |      +-- calibrations      +-- camera_ref / sensor_refs
      |      +-- ground_truth
      |      +-- spatial_assets
      |
      +-- cameras -- sensors
      +-- coordinate_systems
```

References are identifier strings. Structural validation checks their syntax, while the P0-04 semantic layer rejects duplicates and broken, wrong-owner, wrong-type, or cross-site references.

### Cameras and sensors

Each camera requires `camera_id`, `camera_type`, and at least one sensor. Supported camera shapes are `monocular`, `stereo`, `multi_sensor`, and `unknown`. A monocular camera has exactly one sensor. A stereo camera has exactly two sensors and a `stereo` block naming two sensor references. Resolutions are optional because legacy or incomplete metadata may not establish them; when present, width and height must be positive integers.

Different cameras may use different sensor models, resolutions, formats, and frame rates. No camera count is hard-coded.

### Video streams

Each stream requires an ID, camera reference, one or more sensor references, asset reference, frame rate, and metadata verification status. Frame rate may be a positive number or `{numerator, denominator}` with positive integers. Frame count cannot be negative. Synchronization has its own method and verification status; equal nominal FPS is not treated as synchronization proof.

### Calibration and coordinates

Calibration records describe references and metadata only. They do not implement projection, pixel-to-ray, distortion conversion, or transforms. Camera and distortion models are strings so publisher-specific values such as `polynomial<8>` can be preserved without assigning unverified semantics.

Coordinate systems can describe units, origin, axes, handedness, floor plane, floor extent, grid, and transform references. Unknown conventions remain explicit. The schema does not assume metres, right-handed axes, or `z=0`.

### Ground truth, CAD, and floor plans

Ground truth is optional and supports bounding boxes, local tracks, global tracks, floor trajectories, and publisher-specific `other` annotations. CAD and floor plans are optional `spatial_assets`; alignment verification is distinct from file availability. A dataset without ground truth, CAD, or a floor plan remains structurally valid.

## File references

Assets have a stable ID, relative path, type, format, provenance, and availability. File size and SHA-256 are optional; when present, size is non-negative and SHA-256 is 64 hexadecimal characters. Windows drive paths and rooted paths are rejected structurally.

The schema does not prove path containment. The P0-04 physical layer applies one shared lexical and canonical resolver against an explicit authorized root. See `DATASET_VALIDATION.md` for policy and residual TOCTOU risk.

## Legacy Site03 compatibility

`datasets/manifests/perceive-site03-scenario007.json` remains unchanged at legacy version `0.1.0`. `packages/dataset_manifest/index.mjs` applies a deterministic in-memory adapter before structural validation:

- Legacy identity, assets, cameras, streams, calibration references, timebase, coordinates, ground truth, checksums, and notes are projected into version `1.0.0` fields.
- `real_privacy_processed` maps to provenance `real`; the exact legacy value is retained in the embedded original document.
- Missing scene and calibration revisions remain the literal status `unknown`.
- Camera/distortion details not present in the tracked manifest remain `unknown`; the adapter does not inspect raw files to fill them.
- The complete original manifest is retained under `extensions.legacy_manifest`, preserving dataset-specific fields and enabling exact comparison.

The adapter is idempotent in result and does not write a migrated file. Existing sample-specific physical validator behavior remains unchanged until P0-04.

## Examples

- `datasets/manifests/perceive-site03-scenario007.json`: real, privacy-processed legacy manifest validated through compatibility mode; raw assets are not needed for structural validation.
- `datasets/examples/synthetic-monocular.json`: one camera, no CAD, no ground truth, rational FPS, unverified metadata.
- `datasets/examples/synthetic-multicamera.json`: cameras with different resolutions and frame rates.
- `datasets/examples/synthetic-stereo.json`: one stereo camera with two sensors and unverified synthetic calibration metadata.

The three fixtures are metadata-only and explicitly `synthetic`. Their referenced files are `not_acquired`; they are not recordings or benchmark evidence.

## Creating a new manifest

1. Copy the closest synthetic example without reusing its IDs as real-world facts.
2. Set `schema_version` to `1.0.0` and use relative paths.
3. Record dataset identity, source, license status, classification, provenance, site, scenario, scene, and revision. Use `unknown` where evidence is absent.
4. Add every file to `assets`, then reference assets from streams, calibrations, annotations, or spatial assets.
5. Declare camera and sensor topology without assuming shared resolution or FPS.
6. Label metadata and alignment verification independently from availability.
7. Run structural validation before any physical processing.

```powershell
npm run validate:manifests
node scripts/validate_manifest_schema.mjs path/to/manifest.json
```

The command emits JSON and returns exit code `0` only when every requested document passes structural validation. It returns `1` for invalid or unreadable documents.

## Validation beyond the schema

- P0-04 now handles duplicate IDs, references/ownership/types, exact scene revision, same-site spatial assets, secure paths, file readiness, streaming hashes, and bounded cross-field checks.
- Dataset-specific rules live in explicit profiles rather than the generic schema.
- P0-05 provides isolated negative fixtures, dependency-scoped commands, zero-skip security acceptance, and clean-clone verification. See `TESTING.md`.
- Decoded media remains a separate task. P0-08 adds `schemas/calibration-contract-1.0.0.schema.json` for calibration math and transforms without changing Unified Dataset Manifest 1.0.0.

## Calibration contract 1.0.0

The additive contract carries dataset/site/scene identity, securely resolved scene and calibration payloads, SHA-256 local integrity hashes, coordinate frames, source/target transform directions, units, quaternion ordering, provenance policy, and verification requirements. It is intentionally separate because Manifest 1.0.0 cannot represent a complete transform graph without a breaking change. Unsupported contract versions are rejected; a later change requires a new schema/version. Legacy normalization never upgrades unknown revision metadata to verified.

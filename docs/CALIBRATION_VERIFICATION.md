# Calibration Verification

## Outcome and scope

P0-08 implements reusable NumPy geometry, a Perceive adapter, a secure Node→Python contract, capability readiness, and generated evidence for six cameras and twelve sensors. Real calibration geometry is **READY WITH WARNINGS**. This means an encoded region pixel may be converted to a world-space ray with source-backed conventions. It does not mean a pixel has depth, a unique world point, measured physical accuracy, or synchronized multi-camera time.

## Publisher evidence

The official source is `https://github.com/prcvlabs/multiview`, commit `7e334db96ca7ab685628365a2eaa2d5e8117eac3`, inspected 2026-11-29. Relevant definitions are:

- `calibration-utils.hpp::lift<8>`: 45-term bivariate monomial ordering.
- `polynomial-model.hpp::undistort`: conditioned distorted pixel → ideal image coordinate.
- `quaternion.hpp::QuaternionT`: active `[x,y,z,w]` representation.
- `euclidean-transform.hpp::EuclideanTransformT`: apply, inverse, and composition.
- `cv-helpers.cpp::hsplit` plus `scene-description.cpp::unpack_raw_images`: left→sensor0 and right→sensor1.
- `binocular-camera.cpp::euclid_transform/make_et1`: stereo and eye→world transform direction.

All seven local Site03 calibration/scene files have the same Git blob IDs as these files at that official revision. This is exact content identity, separate from publisher checksums. Source code is Apache-2.0; bundled calibration data is CC-BY-NC-4.0.

## Model and numerical method

For distorted pixel `D`, radial center `C`, and scale `s`:

1. `x=(D.x-C.x)*s`, `y=(D.y-C.y)*s`.
2. Build `[x^8,x^7y,…,y^8,x^7,…,y^7,…,x,y,1]`.
3. Compute `U=A·X` where `A` is `2×45`.
4. Return normalized ray `[U.x,U.y,1]`.

The optical center is numerically ordinary because the constant and linear terms remain defined at `(0,0)`. Valid pixels must be within native bounds and `calib-hull`. Projection uses a linear-term initialization and bounded Newton iterations against the verified forward pixel→ray function. It rejects `z<=0`, singular Jacobians, out-of-hull solutions, non-finite state, and non-convergence. The acceptance tolerance is `1e-5 px`; the generated real report records the observed maximum.

## Contract and security

`schemas/calibration-contract-1.0.0.schema.json` is additive and does not modify Unified Dataset Manifest 1.0.0 or the legacy manifest. Node resolves manifest-declared assets under the canonical authorized dataset root, enforces file/type/size/identity/site limits, hashes bytes, and sends JSON values—not file authority—to Python. Python performs numerical validation and reporting. Cross-site assets, traversal, malformed JSON, excessive files, malformed arrays, non-finite values, unsupported models, and unverified operations fail closed.

Migration policy: later contract versions must be new schema files. Consumers must reject unsupported versions; unknown metadata remains unknown. The legacy manifest may be adapted into this contract but is never overwritten.

## Readiness

`CALIBRATION_PARSED`, `PARAMETERS_VALIDATED`, `MODEL_SEMANTICS_VERIFIED`, `NATIVE_PIXEL_UNPROJECTION_READY`, `EXTRINSIC_CONVENTION_VERIFIED`, `SENSOR_IDENTITY_VERIFIED`, `ENCODED_TO_NATIVE_TRANSFORM_VERIFIED`, and `ENCODED_PIXEL_TO_WORLD_RAY_READY` are READY for all twelve Site03 sensors.

`CALIBRATION_REVISION_MANIFEST_METADATA` remains UNVERIFIED: publisher resource suffixes exist and exact blobs are known, but the legacy manifest has no explicit calibration revision field. `REAL_WORLD_ACCURACY_BENCHMARK` is NOT EVALUATED because no independent image correspondences or same-site CAD are available.

## Reproduction

```powershell
$env:SMARTSTORE_USE_PROJECT_TOOLS = "1"
npm run test:calibration
npm run verify:calibration
```

The report is written to `reports/generated/site03-scenario007-calibration.{json,md}` and remains outside Git.

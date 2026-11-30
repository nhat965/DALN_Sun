# Spatial Localization Verification

Status date: 2026-11-30. Scope: P0-09, Perceive Site03 scenario 007 only.

## Accepted meaning of the Site03 constraint

The accepted constraint is the publisher computational localization plane in `dataset_world`:

```text
constraint_id: site03_scene03_v1:publisher-localization-plane-z0
normal: [0, 0, 1]
offset: 0
unit: metre
valid XY region: [-6, -3, 3, 10]
```

This is **not** relabeled as an independently surveyed physical floor. At PRCV Multiview commit `7e334db96ca7ab685628365a2eaa2d5e8117eac3`, `FloorHistogram::Params::hist_sz` is documented in metres, `project_to_histogram_f` maps world XY into grid coordinates, and `unproject_hist_xyz` returns `(x,y,0)`. The Site03 scene supplies `hist-aabb=[-6,-3,3,10]`, an identity global transform, no known planes, and no CAD key. Scenario 007 ground truth supplies `hist-sz=0.1`, `top-left=[-6,-3]`, width 90, and height 130.

These sources verify publisher localization/grid semantics. They do not prove that every physical floor point is planar, surveyed, or accurately reconstructed.

## Coordinate and evidence separation

| Concept | P0-09 interpretation | Evidence status |
|---|---|---|
| Physical floor | real store surface | `NOT VERIFIED` |
| Publisher localization plane | `dataset_world z=0` used by PRCV localization/grid code | `VERIFIED` |
| Histogram/grid plane | 0.1 m XY grid over `hist-aabb` | `VERIFIED`; coincident computational plane |
| Ground-truth position | anonymous track samples indexed in the floor grid | verified as grid/world XY, not linked to pixels |
| Visualization plane | optional rendering of world XY | not an accuracy oracle |

Site08 CAD and calibration remain separate and are never used in this operation.

## Runtime contract

`Spatial Localization Contract 1.0.0` composes the unchanged `Calibration Contract 1.0.0` with an explicit plane identity, revision, frame, unit, equation, valid region, provenance, and independent-evidence inventory. Node retains manifest, authorized-root, canonical-path, scene/grid consistency, and subprocess authority. The Python worker receives validated JSON only.

The pixel-to-plane chain is:

```text
encoded 1792x672 pixel
 -> half-open left/right sensor region
 -> native 2592x1944 pixel by origin scale 81/28
 -> calibrated-hull check
 -> source-backed polynomial<8> unprojection
 -> sensor optical to dataset-world ray
 -> explicit evidence-bearing ray/plane intersection
```

The operation never defaults to `z=0`. Ray and plane frame/unit must match. Direction and normal are normalized; the denominator is therefore an incidence cosine and returned distance uses the declared length unit. The default near-parallel tolerance is `1e-12` after normalization, the plane-distance tolerance is `1e-9` length units, and intersections beyond `1e6` length units are rejected as numerically unstable.

Stable statuses include `VALID_INTERSECTION`, `INVALID_INPUT`, `INVALID_RAY`, `INVALID_PLANE`, `FRAME_MISMATCH`, `UNIT_MISMATCH`, `PARALLEL`, `COPLANAR`, `BEHIND_CAMERA`, `OUTSIDE_CALIBRATED_DOMAIN`, `CONSTRAINT_UNVERIFIED`, `OUTSIDE_VALID_REGION`, and `NUMERICALLY_UNSTABLE`.

## Executed evidence

- Analytical unit cases cover exact, oblique, scaled-normal, scaled-direction, origin-on-plane, parallel, coplanar, behind-camera, zero/non-finite, frame/unit mismatch, unverified constraint, valid-region, and extreme-distance behavior.
- All six real cameras and twelve sensors executed the P0-08 chain at their encoded region centers. All 12 produced a forward in-region `VALID_INTERSECTION` on the explicit publisher plane.
- This 12/12 result is operation coverage, not a physical localization error measurement.
- `npm run test:spatial` passed 12/12 with zero failures, skips, or blocked checks.
- With `SMARTSTORE_USE_PROJECT_TOOLS=1`, `npm run test:all` passed 184/184 with zero failures, skips, or blocked checks.

The ignored evidence files are `reports/generated/site03-scenario007-spatial-localization.json` and `.md`; reproduce them with `npm run verify:spatial`.

## Independent spatial evidence

`PHYSICAL_LOCALIZATION_ACCURACY` is **NOT EVALUATED** with sample count 0. Scenario 007 contains two anonymous global floor-grid tracks but no per-camera boxes, matched pixels, surveyed landmarks, or independent pixel-to-world correspondences. Calibration round trips, synthetic tests, agreement with publisher grid code, and sensor-center intersections are not substituted for physical accuracy.

Evaluation requires Site03 correspondences that link calibrated image pixels to independently surveyed world/floor points, with units, acquisition method, measurement uncertainty, and an explicit residual definition.

## Remaining limitations

- Physical camera synchronization remains unverified.
- Physical floor planarity and pixel-to-floor accuracy remain unmeasured.
- The real valid region is the publisher histogram extent, not a semantic walkable-floor polygon.
- The legacy manifest still lacks calibration revision fields and publisher checksums for non-video assets.
- Filesystem authorization retains the documented residual TOCTOU limitation.

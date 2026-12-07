# Coordinate System

P1-06 preserves sensor-region bottom-center pixels, maps sensor0/1 into the verified encoded stereo domain, applies the publisher 81/28 origin scale, and records the `dataset_world` ray and metre-scale z=0 intersection. Exact image boundaries remain invalid; no clamp or half-pixel offset is introduced.

## Verified Perceive site03 convention

- Video image: each MP4 frame is 1792×672. Half-open left `[0,896)` is `sensor0`; right `[896,1792)` is `sensor1`. Each 896×672 working image maps to native 2592×1944 by publisher origin scaling `81/28` on both axes.

## P0-08 frame registry

| Frame | Origin / axes | Unit | Status |
|---|---|---|---|
| `encoded_video` | top-left; +x right, +y down | pixel | verified |
| `left_region`, `right_region` | crop top-left; +x right, +y down | pixel | verified |
| `native_sensor` | publisher image origin; +x right, +y down | pixel | verified |
| `sensor_optical` | optical center; ideal x/y and publisher +Z ray | metre for points, unitless ray | verified |
| `dataset_world` | publisher scene origin, right-handed | metre | verified |
| `publisher_localization_plane` | dataset-world computational plane `z=0` | metre | verified publisher semantics; not a surveyed physical-floor claim |
| `store_floor` | real physical floor surface | metre | not independently verified |
| `cad` | unavailable for Site03 | unknown | not available |

`T_target_from_source` means `p_target = R p_source + t`. Directions use `d_target = R d_source`; translation is never added. Publisher quaternions are active `[x,y,z,w]`. Scene `bcam-transforms` are `dataset_world_from_sensor0_optical`. The sensor1 pose is derived only through the source-defined stereo transform. P0-08 does not change the legacy central-ray implementation silently; it supersedes its earlier working assumption with source evidence while preserving its behavior.
- Camera: each sensor uses a `polynomial<8>` generic fisheye model. A pinhole matrix must not be substituted.
- Stereo: `sensor0` and `sensor1` are linked by relative rotation, translation, and a baseline near 0.15 m.
- World: scene camera poses are translations plus active `xyzw` quaternions in metres. Publisher code defines the ideal ray as `[u,v,1]`, confirming local `+Z`; all six central axes point toward the floor.
- Floor: `z=0`; scenario 007 extent is `x ∈ [-6,3]`, `y ∈ [-3,10]` metres.
- Ground-truth grid: origin `(-6,-3)`, cell size 0.1 m, width 90, height 130. A grid point `(gx, gy)` maps to `(x,y)=(-6+0.1·gx,-3+0.1·gy)`.
- Rendering: the first vertical slice should use world `(x,y)` directly and apply only a documented viewport transform. No unexplained axis flip is permitted.

P0-09 accepts no implicit ground plane. A caller must name the versioned Site03 publisher-localization constraint, whose normal is `[0,0,1]`, offset is `0`, frame is `dataset_world`, unit is metre, and valid XY region is `[-6,-3,3,10]`. The encoded-pixel chain retains camera, sensor, region/native pixel, transform, calibration hash, constraint revision, and result status. All twelve sensor-center samples intersected the valid region; that is executable coverage, not physical accuracy. Physical pixel-to-floor residual remains `NOT EVALUATED` because no independent pixel/world correspondences exist.

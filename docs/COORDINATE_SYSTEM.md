# Coordinate System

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
| `store_floor` | dataset world plane `z=0` | metre | declared; P0-09 mapping not implemented |
| `cad` | unavailable for Site03 | unknown | not available |

`T_target_from_source` means `p_target = R p_source + t`. Directions use `d_target = R d_source`; translation is never added. Publisher quaternions are active `[x,y,z,w]`. Scene `bcam-transforms` are `dataset_world_from_sensor0_optical`. The sensor1 pose is derived only through the source-defined stereo transform. P0-08 does not change the legacy central-ray implementation silently; it supersedes its earlier working assumption with source evidence while preserving its behavior.
- Camera: each sensor uses a `polynomial<8>` generic fisheye model. A pinhole matrix must not be substituted.
- Stereo: `sensor0` and `sensor1` are linked by relative rotation, translation, and a baseline near 0.15 m.
- World: scene camera poses are translations plus active `xyzw` quaternions in metres. Publisher code defines the ideal ray as `[u,v,1]`, confirming local `+Z`; all six central axes point toward the floor.
- Floor: `z=0`; scenario 007 extent is `x ∈ [-6,3]`, `y ∈ [-3,10]` metres.
- Ground-truth grid: origin `(-6,-3)`, cell size 0.1 m, width 90, height 130. A grid point `(gx, gy)` maps to `(x,y)=(-6+0.1·gx,-3+0.1·gy)`.
- Rendering: the first vertical slice should use world `(x,y)` directly and apply only a documented viewport transform. No unexplained axis flip is permitted.

The Phase 0 central-ray test rotates `[0,0,1]` by each camera quaternion and intersects the ray with `z=0`. Publisher semantics are now verified, but the floor intersection remains only a coherence check. Reprojection and ground-localization errors remain unmeasured until independent correspondence labels are available.

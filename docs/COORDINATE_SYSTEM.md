# Coordinate System

## Verified Perceive site03 convention

- Video image: each MP4 frame is 1792×672, containing left and right 896×672 stereo images. The calibration native sensor format is 2592×1944, so publisher preprocessing/scaling must be respected.
- Camera: each sensor uses a `polynomial<8>` generic fisheye model. A pinhole matrix must not be substituted.
- Stereo: `sensor0` and `sensor1` are linked by relative rotation, translation, and a baseline near 0.15 m.
- World: scene camera poses are translations plus quaternions. Units are consistent with metres. Treating local camera `+Z` as the optical axis makes all six axes point toward the floor; this is a working convention pending code-level confirmation.
- Floor: `z=0`; scenario 007 extent is `x ∈ [-6,3]`, `y ∈ [-3,10]` metres.
- Ground-truth grid: origin `(-6,-3)`, cell size 0.1 m, width 90, height 130. A grid point `(gx, gy)` maps to `(x,y)=(-6+0.1·gx,-3+0.1·gy)`.
- Rendering: the first vertical slice should use world `(x,y)` directly and apply only a documented viewport transform. No unexplained axis flip is permitted.

The Phase 0 central-ray test rotates `[0,0,1]` by each camera quaternion and intersects the ray with `z=0`. This is a convention/coherence check, not a measured localization error. Reprojection and ground localization errors remain unmeasured until publisher semantics and independent correspondence labels are available.

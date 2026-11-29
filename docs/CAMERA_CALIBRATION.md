# Camera Calibration

Scenario 007 uses six ceiling-mounted stereo fisheye cameras. Each downloaded binocular JSON is self-contained and includes two `polynomial<8>` sensor models, sensor format, center, scale, calibration region/hull, polynomial coefficient matrices, stereo rotation/translation, and baseline.

The scene JSON provides the six sensor0-optical-to-world poses. P0-08 implements a versioned contract, strict quaternion/rotation validation, separate native/encoded pixel frames, the publisher polynomial model, stereo extrinsics, and capability readiness. OpenCV pinhole or OpenCV fisheye parameters are not interchangeable with this format.

P0-07 verifies that every encoded 1792×672 frame splits into two 896×672 regions. P0-08 traces the official `hsplit` implementation and scene loader: the left half becomes `sensor0`, the right half becomes `sensor1`, without rectification or undistortion. The official model's `set_working_format`/`undistort` path establishes `native = region × (2592/896, 1944/672) = region × (81/28, 81/28)` with continuous origin scaling and no half-pixel offset.

Completed: secure asset loading, all 12 model parses, source-backed pixel-to-ray unprojection, bounded in-hull ray-to-pixel inversion, active `xyzw` quaternion math, point/direction transforms, stereo transforms, sensor ordering, region/native mapping, and encoded-pixel-to-world-ray readiness. Not completed: pixel-to-unique-world-point inference, ground-plane mapping, visual landmark overlay, independent reprojection accuracy, physical synchronization, or localization-error measurement.

The exact model is not a radial one-dimensional polynomial. It conditions distorted pixel coordinates as `x=(D.x-C.x)*s`, `y=(D.y-C.y)*s`, lifts them into 45 bivariate monomials ordered from total degree 8 down to 0, and computes ideal coordinates `U=A·lift(x,y)`. The ray is normalized `[U.x,U.y,1]`. Projection numerically inverts this verified mapping inside `calib-hull`; non-convergence and out-of-domain requests are structured failures.

Evidence is pinned to PRCV Labs `multiview` commit `7e334db96ca7ab685628365a2eaa2d5e8117eac3`. All six local binocular JSON files and the scene JSON match the corresponding official Git blobs exactly. Code is Apache-2.0; bundled data is CC-BY-NC-4.0. See [CALIBRATION_VERIFICATION.md](CALIBRATION_VERIFICATION.md).

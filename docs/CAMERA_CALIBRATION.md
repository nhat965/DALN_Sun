# Camera Calibration

Scenario 007 uses six ceiling-mounted stereo fisheye cameras. Each downloaded binocular JSON is self-contained and includes two `polynomial<8>` sensor models, sensor format, center, scale, calibration region/hull, polynomial coefficient matrices, stereo rotation/translation, and baseline.

The scene JSON provides the six camera-to-world poses. A production parser must version the publisher schema, validate quaternion normalization and units, retain both native calibration dimensions and encoded video dimensions, and implement the publisher's polynomial camera model. OpenCV pinhole or OpenCV fisheye parameters are not interchangeable with this format without a verified conversion.

P0-07 verifies that every encoded 1792×672 frame splits geometrically into two 896×672 regions, with tested half-open crop rectangles and coordinate round trips. The names `left_region` and `right_region` do not establish their mapping to `sensor0`/`sensor1`. The native 2592×1944 to encoded-region transformation remains unknown, so calibration intrinsics must not be applied to extracted pixels yet.

Completed: schema/integrity checks, central optical-axis ground intersection, full frame decode, and encoded-region geometry. Not completed: sensor ordering, native-to-encoded transform, pixel undistortion, arbitrary pixel ray casting, world-to-image projection, visual landmark overlay, reprojection error, and localization-error measurement.

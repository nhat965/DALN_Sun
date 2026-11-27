# Camera Calibration

Scenario 007 uses six ceiling-mounted stereo fisheye cameras. Each downloaded binocular JSON is self-contained and includes two `polynomial<8>` sensor models, sensor format, center, scale, calibration region/hull, polynomial coefficient matrices, stereo rotation/translation, and baseline.

The scene JSON provides the six camera-to-world poses. A production parser must version the publisher schema, validate quaternion normalization and units, retain both native calibration dimensions and encoded video dimensions, and implement the publisher's polynomial camera model. OpenCV pinhole or OpenCV fisheye parameters are not interchangeable with this format without a verified conversion.

Completed: schema/integrity checks and central optical-axis ground intersection. Not completed: pixel undistortion, arbitrary pixel ray casting, world-to-image projection, visual landmark overlay, reprojection error, and localization-error measurement.

# P1-06 Perception-to-Geometry Adapter

P1-06 replays the accepted P1-05 artifact without detector/tracker inference. It validates saved track and detection integrity, uses the original linked detection bbox, selects the exact continuous-half-open bottom-center `(x1+x2)/2, y2`, and maps only detection-supported observations through the existing P0-08 Polynomial<8> ray implementation and P0-09 explicit Site03 publisher localization plane.

The accepted real run consumed 197 local-track records: 189 were detection-supported, 188 produced `VALID_INTERSECTION`, one produced `OUTSIDE_CALIBRATED_DOMAIN`, and eight motion-predicted records remained accounting-only with `MISSING_SPATIAL_EVIDENCE`. No position, confidence, covariance, global ID, publisher track ID, pose, depth, or alternate geometry was invented.

## Contracts and coordinates

Input is Prediction Record 1.0.0 `LOCAL_TRACK_OBSERVATION` plus the exact linked `DETECTION`. Output is Prediction Record 1.0.0 `SPATIAL_OBSERVATION` in `PREDICTED` mode. Additive backward-compatible fields preserve local-track scope, detection reference, observation point, native pixel, world ray, and quality flags.

The verified chain is `896×672 sensor pixels → 1792×672 encoded stereo coordinate → native 2592×1944 via 81/28 origin scale → Polynomial<8> ray → dataset_world ray → explicit z=0 plane`. There is no half-pixel offset or clamp; `y == 672` is invalid. The constraint is `site03_scene03_v1:publisher-localization-plane-z0`, X `[-6,3]`, Y `[-3,10]` metres. It is computational publisher evidence, not a surveyed floor.

## Reproduce and outputs

Use `npm run map:geometry:smoke`, `npm run map:geometry:baseline`, and `npm run test:geometry-adapter`. Set `SMARTSTORE_PYTHON` to a working locked Python 3.12 environment if the local `.venv` launcher is unavailable. Generated JSONL, manifest, experiment contract, accounting, report and PNG visualizations remain under ignored `reports/generated/perception-geometry/`.

Bottom-center is an image-space ground-contact proxy, not a measured physical footpoint. Physical localization accuracy, floor planarity, physical synchronization, compatible box ground truth and local-to-publisher identity correspondence remain not evaluated. Ground truth is not an inference input.

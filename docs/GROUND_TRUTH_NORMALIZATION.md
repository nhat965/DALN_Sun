# Ground Truth normalization — P1-02

Status: verified on the approved Perceive Site03 Scenario007 assets. The adapter does not create labels, interpolate gaps, mutate publisher data, or calculate benchmark metrics.

## Publisher evidence

Source repository: `https://github.com/prcvlabs/multiview`, pinned revision `7e334db96ca7ab685628365a2eaa2d5e8117eac3`.

| Claim | File / symbol at pinned revision | Evidence-based interpretation | Limitation |
|---|---|---|---|
| Point tuple order | `multiview/multiview_cpp/src/perceive/cost-functions/tracklets/track-point.cpp`, JSON read/write; `track-point.hpp`, `TrackPoint` | Tuple fields are grid `x`, grid `y`, frame `t`, gaze direction, p3d index, then optional pose. Four to six fields are accepted by publisher code. | A grid point is not a per-camera bounding box or independently surveyed footpoint. |
| Track time scope | `multiview/multiview_cpp/src/perceive/cost-functions/tracklets/track.cpp`, `Track::is_valid`; `track.hpp` | Valid publisher paths use consecutive frame indices; path range is right-exclusive at the end. | Annotation completeness outside each published path is not inferred. |
| Grid/world conversion | `multiview/multiview_cpp/src/perceive/cost-functions/floor-histogram.hpp`, `project_to_histogram_f`, `unproject_hist_xy` | `world_xy = grid_xy * hist_sz + top_left`; no half-cell offset is applied. | Histogram bounds are not asserted to be semantic walkable-store bounds. |
| Result metadata | `multiview/multiview_cpp/src/perceive/cost-functions/fowlkes/fowlkes-result.cpp`; `multiview/multiview_cpp/src/perceive/pipeline/tracker/tracker-results.hpp` | Width, height, frames, start-frame, tracks, top-left, histogram size and frame duration define the published result scope. | Publisher frame duration is dataset-derived timing, not an independently verified physical clock. |
| Evaluation tuple usage | `bin/tracker_metrics.py` | Tuple indices 0/1 are the floor-grid trajectory, index 2 is frame and index 3 is gaze. | The script does not supply compatible image-space detection labels. |

## Verified inventory

- Raw file: `testcases/007_site03_sparse_tracks/ground-truth.json` (ignored raw dataset root).
- Size: 99,710 bytes.
- SHA-256: `a7bb188d6841c54c62b9673f761e1fcbc060b6f62b361a61fbe372fca03df0fc`.
- Publisher annotations: 910; normalized: 910; rejected: 0.
- Anonymous publisher tracks: 2 (`1`, `2`). Track 1 covers frames 0–409; track 2 covers 0–499.
- Distinct annotated frames: 500, range 0–499. A frame without a particular track is not interpreted as proof of an empty store.
- Source grid: 90×130, 0.1 m, origin `[-6,-3]`; observed grid X 7–68 and Y 13–107.
- Normalized publisher-plane bounds: X −5.3–0.8 m and Y −1.7–7.7 m, with computational z=0.
- Raw hash is checked before and after normalization. No normalized artifact is written by default.

## Contract and evaluation boundary

`ground-truth-trajectory-1.0.0.schema.json` is an additive contract registered in the existing `packages/contracts` validator. Records use `data_mode=GROUND_TRUTH`, retain publisher track ID only as `publisher_track_id`, retain the source tuple/hash/revision, and contain both source grid and normalized publisher-plane representations. The publisher identifier is never promoted to a predicted global ID.

Frame association with P1-01 is an explicit `PUBLISHER_SOURCE_FRAME_INDEX_EVALUATION_JOIN`. It is metadata/evaluation linkage only; physical synchronization remains `UNVERIFIED`. Ground Truth is rejected from the join if its data mode or dataset scope is incompatible, and it is not supplied to detector/tracker inference.

| Metric family | Available evidence | Missing evidence | Readiness |
|---|---|---|---|
| Image-space detection | None | Per-camera bounding boxes and compatible classes | NOT READY |
| Local image-space tracking | None | Per-camera track observations | NOT READY |
| Global association | Anonymous publisher floor-track IDs | Compatible predictions and a frozen association protocol | CONTRACT READY; NOT EVALUATED |
| World-space trajectory | Grid tracks normalized to publisher-plane metres | Compatible predictions | CONTRACT READY; NOT EVALUATED |
| Physical localization | Publisher computational grid | Independent surveyed correspondences | NOT EVALUATED |

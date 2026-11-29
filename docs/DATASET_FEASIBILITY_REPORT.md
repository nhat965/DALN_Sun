# Dataset Feasibility Report

Status date: 2026-11-27 (Asia/Bangkok). Phase: 0. Statements marked **verified locally** were checked from downloaded files; statements marked **publisher-stated** come from the linked official source and were not independently reproduced.

## Decision summary

| Dataset | Multi-camera + calibration + global spatial GT | Same-site retail CAD | Access/license status | Decision |
|---|---|---|---|---|
| Perceive Multiview Retail Tracking | Yes for selected scenarios; locally verified for scenario 007 | No for selected site03; STL listing is site08 only | Public, CC BY-NC 4.0 | **GO** for tracking/spatial research; **NO-GO** for an exact CAD twin of site03 |
| MMPTRACK | Publisher states synchronized frames, pinhole intrinsics/extrinsics, 2D boxes with IDs, world footpoints | Not documented | Signed terms and email approval; research only | **Conditional GO** after access approval; **NO-GO now** |
| WILDTRACK | Publisher states seven synchronized calibrated views and common ground-grid annotations | No | Public download; official page does not state an explicit dataset license | **GO** for multiview detection baseline after legal clarification; **NO-GO** for retail twin |
| MultiviewX | Six synchronized calibrated synthetic views and ground annotations | Synthetic scene, no retail CAD documented | OneDrive download; repository has no visible dataset license file | **Conditional GO** for synthetic baseline; **NO-GO** for real retail claims |
| MOT17 | Single-camera sequences and MOT annotations | No | Official archive, 5.5 GB full data; licensing must be checked per sequence/use | **GO** only for single-camera tracker baseline; **NO-GO** for multi-camera spatial evaluation |

## Perceive Multiview Retail Tracking

Official sources:

- Dataset card and usage: https://huggingface.co/datasets/prcvlabs/multiview-retail-tracking
- Repository tree: https://huggingface.co/datasets/prcvlabs/multiview-retail-tracking/tree/main
- Matching codebase: https://github.com/prcvlabs/multiview

License: dataset card declares **CC BY-NC 4.0** and restricts use to non-commercial research and education. The associated code is Apache 2.0. Faces and signage are privacy processed by the publisher. The dataset card warns that blurring materially reduces pose/tracking recall, so results are suitable for development and relative comparisons but not directly comparable to the unblurred originals.

Publisher-stated repository scope: 82 testcase directories, 527 MP4s, 126,719 frames, 8,442 seconds, 45 scenarios with floor-track ground truth, plus unlabeled footage. The current Hugging Face tree page displays **4.64 GB**, while the card's labeled/calibration subtotal states **2.36 GB**. The difference is consistent with later unlabeled additions but is not reconciled by a publisher-provided per-release total; both numbers are retained rather than collapsed into a false single value.

### Locally downloaded sample

`007_site03_sparse_tracks` was selected because it is small enough for Phase 0 and contains multiple cameras plus ground truth.

```text
datasets/raw/perceive/
├── calibration/
│   ├── binocular/C0001020_v1.json ... C0001056_v2.json
│   └── scenes/site03_scene03.json
└── testcases/007_site03_sparse_tracks/
    ├── C0001020_v1.mp4 ... C0001056_v2.mp4
    ├── manifest.json
    ├── ground-truth.json
    ├── expected-output.text
    └── hash.md5
```

Downloaded size: 68,061,647 bytes of MP4 plus approximately 153 KB of JSON/text calibration and annotations. The six video SHA-256 values match the publisher's Git-LFS object hashes.

### Required-component verification matrix

| Requirement | Finding |
|---|---|
| 1. Multiple videos from the same store | **Verified locally.** Six videos all reference `site03_scene03`. |
| 2. Timestamp/timebase alignment | **Verified locally at metadata/packet level.** Shared publisher-declared anonymized epoch, stream timebase `1/15360`, 15 FPS, 500 packets and stream-reported frames each, equal 33.333333 s coverage. **Physical synchronization remains unverified** without independent clock/trigger evidence. |
| 3. Camera intrinsics | **Verified locally and against publisher source.** Each stereo calibration contains two `polynomial<8>` models; P0-08 verifies exact coefficient semantics, domain, projection/unprojection, and all twelve parameter structures. |
| 4. Camera extrinsics | **Verified locally.** Stereo relative rotation/translation and per-camera scene pose are present. |
| 5. Lens distortion | **Verified locally.** This is a generic polynomial fisheye model, not an OpenCV pinhole assumption. |
| 6. Camera position/orientation | **Verified locally.** Six world translations and quaternions exist in the scene file. |
| 7. CAD/STL or store design | **Not available for site03.** `cad-model-key` is empty. Public STL listing contains site08 assets only. |
| 8. Floor coordinate system | **Verified locally.** `z=0`, metre-scale poses, extent `[-6,-3]` to `[3,10]`, 0.1 m ground-truth grid. Formal publisher axis semantics still need code-level confirmation. |
| 9. Ground-truth trajectory | **Verified locally.** Two floor-grid tracks, 500-frame timebase. |
| 10. Global ID/evaluable multi-camera tracking | **Partially verified.** Track IDs are global floor tracks. No per-camera 2D boxes are present in this sample, limiting standard cross-camera IDF1/HOTA conversion. |
| 11. Site/camera/video/CAD relationship | **Verified for video/calibration/GT; negative for CAD.** Camera IDs agree across all three. No same-site CAD exists. |
| 12. Access/size/license | **Verified.** Public without login, sample ~68.2 MB, dataset CC BY-NC 4.0. |

### Direct geometric check

The original audit used camera-local `+Z` as an explicit working convention, rotated each axis by the stored quaternion, and intersected world plane `z=0`; all six rays landed inside the scene extent. P0-08 subsequently confirmed `+Z` and active `xyzw` from publisher code. The result still measures only pose/ground coherence, not reprojection or physical localization accuracy; those require independent labeled image/world correspondences.

The MP4 containers were parsed independently by the lightweight box reader and FFprobe. P0-06 inspected selected-stream and packet timestamps for all six assets but did not decode frames by design. Frame content and privacy blurring therefore remain publisher-stated rather than independently confirmed by eye. See `VIDEO_INSPECTION.md`.

### Limitations and response

- No same-site CAD: use a plain verified coordinate grid for the first 2D vertical slice. Do not attach site08 STL. Obtain a same-site layout from the publisher, reconstruct site03 with explicitly labeled uncertainty, or switch to an approved dataset/collection with a layout.
- No 2D bounding-box GT in scenario 007: use its floor tracks for spatial trajectory evaluation; acquire MMPTRACK/WILDTRACK or derive an auditable annotation subset for detector/tracker evaluation.
- Privacy blur degrades detection: report results as blurred-release results and avoid comparison with publisher numbers on originals.
- Original timestamps are anonymized. The publisher declares a common scenario/frame timebase, and P0-06 found equal stream-local metadata and packet coverage, but no verified wall-clock or physical synchronization is claimed.

Decision: **GO** for a Phase 1 data adapter, fisheye calibration parser, ground-plane map, synchronized playback, and floor-track analytics. **NO-GO** for claiming a faithful site03 CAD/3D digital twin.

P0-08 update: exact official Git-blob identity was established for the Site03 scene and six binocular calibration assets at PRCV Labs commit `7e334db96ca7ab685628365a2eaa2d5e8117eac3`. Publisher code verifies left→sensor0, right→sensor1, 896×672 working pixels→2592×1944 native pixels by `81/28` origin scaling, active `xyzw`, and eye→world scene poses. Geometry is ready with warnings; physical synchronization, same-site CAD, independent physical accuracy, and the six legacy manifest revision fields remain unresolved.

### Full site08 audit

The complete paginated inventory at dataset revision `6cf0e1066653f7efe1d0aae5c49860b19ef9a6e5` changes the earlier shallow first-page observation: site08 does have calibration assets. It has thirteen scene JSONs, three revisions of stereo calibration for camera 48, four ArUco result files, and six STL variants. The strongest internally linked spatial configuration is `site08_scene01_v3`, which references `site08_model_v4.few-triangles.stl`, applies identity rotation/translation and scale `0.001`, and lists four versioned cameras including `C000000048_v1`.

Direct STL inspection found an ASCII, edge-watertight triangle mesh with 10,892 triangles and file-coordinate bounds `8016 × 9400 × 2999`. The scene scale establishes corresponding bounds of approximately `8.016 × 9.400 × 2.999 m`. A top-down wireframe shows a rectangular office-like enclosure and several internal geometric objects. STL has no semantic labels, so walls, furniture, shelves, entrances, and walkable aisles cannot be classified reliably from this asset alone. The publisher metadata calls site08 an office used for ArUco calibration tests, not a retail store.

The public video evidence does not close the linkage:

- No labeled testcase belongs to site08.
- `site08_u01_s01` and `site08_u01_s02` each contain only the unversioned camera `C0000048`.
- Both metadata files explicitly state `calibrated: false`, `scene_key: null`, and `ground_truth: false`.
- Three incompatible calibration revisions exist (`C0000048_v1`, `_v2`, `_v3`); the clips provide no revision selector.
- An ArUco result mentions files named `C0000047.mp4` and `C0000048.mp4`, but it does not identify either published segment and cannot override their explicit uncalibrated metadata.
- `site08_scene02_v1.json` embeds `scene-key: site08_scene01_v3`, a publisher-side naming inconsistency that a strict adapter must surface.

Site08 decision: **GO** only for a separate CAD/calibration explorer with provenance and alignment status shown as unavailable. **NO-GO** for synchronized multi-camera tracking, ground-truth evaluation, or overlaying the two public video segments on the CAD.

## MMPTRACK

Official dataset page: https://iccv2021-mmp.github.io/subpage/dataset.html
Official paper: https://openaccess.thecvf.com/content/WACV2023/html/Han_MMPTRACK_Large-Scale_Densely_Annotated_Multi-Camera_Multiple_People_Tracking_Benchmark_WACV_2023_paper.html

Publisher-stated contents: 15 FPS synchronized 640×320 frames; pinhole intrinsics/extrinsics; bounding boxes keyed by cross-camera person ID; world-footpoint CSV; five simulated indoor environments including retail. The paper reports 23 cameras and 9.6 hours across five environments. Access requires signing terms and emailing the maintainers; no data was downloaded in this phase. CAD/layout assets are not documented on the official page.

Decision: **Conditional GO** when access is granted and the actual package/license are inspected. It is the strongest candidate for global-ID evaluation but currently fails the immediate-access and same-site-CAD gates.

## WILDTRACK

Official page: https://www.epfl.ch/labs/cvlab/data/data-wildtrack/

Publisher-stated contents: seven overlapping static GoPro views, synchronized and jointly calibrated; 1920×1080; undistorted extracted frames; pinhole intrinsics/extrinsics; common ground-grid positions; 400 annotated frames at 2 FPS with roughly 20 people per frame. It is outdoors at ETH Zurich, not retail, and provides no CAD. The official page provides download links but no explicit dataset license text, so redistribution/commercial terms remain unverified.

Decision: **GO after license clarification** for calibration and multiview-detection baselines; **NO-GO** for retail digital-twin fidelity.

## MultiviewX

Official repository: https://github.com/hou-yz/MultiviewX

Publisher-stated contents: synthetic Unity scene, six overlapping synchronized 1920×1080 cameras on a 25 m × 16 m area, calibration and ground annotations following WILDTRACK structure. The repository links a OneDrive download but does not show a dataset license file in its root. No sample was downloaded.

Decision: **Conditional GO** as synthetic pretraining/geometry test data after license clarification; it must always be labeled synthetic and cannot validate real retail behavior.

## MOTChallenge / MOT17

Official archive: https://motchallenge.net/data/MOT17/

The archive lists a 5.5 GB download and 9.7 MB labels. MOT17 is a single-camera MOT benchmark with heterogeneous scenes and no shared store coordinate system, calibration, or layout. It remains useful for ByteTrack/BoT-SORT engineering and metrics, but it cannot answer the multi-camera research question by itself. Data was not downloaded.

Decision: **GO** only as a single-camera tracking baseline; **NO-GO** for cross-camera association and digital twin evaluation.

## Feasibility conclusion

No verified source currently satisfies every MVP condition, chiefly because a same-site CAD/layout is missing from the strongest immediately accessible Perceive sample. The defensible next step is a constrained vertical slice on Perceive site03 using its verified ground coordinate extent and explicitly labeling the view as a coordinate floor map, not a CAD twin. In parallel, request MMPTRACK access and ask PRCV Labs whether a site03 layout or a scenario for site08 with ground truth can be released.

# Experiment Plan

## Main hypothesis

Spatial-temporal association across calibrated cameras reduces duplicate counts and global-ID errors and improves reconstructed customer journeys compared with independent per-camera tracking.

## Controlled experiments

1. YOLO versus RT-DETR where compute permits: precision, recall, mAP50, mAP50-95, latency, FPS.
2. ByteTrack versus BoT-SORT: HOTA, IDF1, MOTA, ID switches, fragmentation.
3. Independent cameras versus spatial-temporal association versus permitted fused association.
4. Coordinate projection: reprojection error and ground localization error when suitable correspondences exist.
5. Behavior clustering: silhouette, Davies–Bouldin, stability, and feature-level interpretation.
6. Next-zone prediction: most-frequent, Markov, then sequence models only with sufficient data; accuracy, macro F1, top-k accuracy, log loss.
7. Scale test by number of cameras: throughput, latency, memory, association quality.

Splits are by session or site, never by randomly mixing frames from one session. Each run records dataset revision, manifest hash, split, seed, model/config/code revision, environment, timing, and artifacts. No metric is reported until an executable evaluation produces it.

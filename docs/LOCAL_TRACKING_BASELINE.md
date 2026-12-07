# P1-05 ByteTrack local tracking baseline

Status: executed on 2026-12-01. P1-05 integrates exactly one local tracker, ByteTrack, independently per camera/sensor. It does not implement Re-ID, cross-camera association, global identity, geometry, or accuracy metrics.

## Approval and implementation

The source is FoundationVision/ByteTrack revision `d1bf0191adff59bc8fcfeaa0b33d3d1642552a99`, MIT license, paper arXiv:2110.06864. The adapter is an explicitly labeled tracking-only NumPy port of `byte_tracker.py`, `basetrack.py`, `kalman_filter.py`, and the IoU/score-assignment parts of `matching.py`. It preserves the constant-velocity XYAH Kalman state, score-fused high-confidence association, low-confidence second association, unconfirmed-track handling, reactivation, frame-rate-scaled lost buffer, and duplicate removal. It replaces PyTorch, SciPy, LAP, and cython-bbox with bounded NumPy and a deterministic Hungarian implementation. No YOLOX training stack or tracker detector is installed.

Configuration: detector candidate threshold 0.10, NMS 0.45; tracker low/high/new-track thresholds 0.10/0.25/0.35; first/second/unconfirmed match thresholds 0.80/0.50/0.70; nominal frame rate 15; track buffer 30 (15-frame effective lost buffer at 15 FPS); maximum 300 detections per frame. The accepted P1-04 threshold 0.30 is unchanged; P1-05 uses an explicit tracking-oriented detector configuration with the same model, weights, preprocessing, coordinate system, and NMS.

## Frame, identity, and replay semantics

Only contiguous zero-based source-frame ranges with stride 1 are accepted by the MVP adapter. Empty processed frames advance the tracker; missing or failed frames remain explicit and are not treated as empty detections. Gaps and out-of-order frames fail closed. Processing time never replaces capture/container time.

Each camera/sensor owns a separate tracker instance. A local identity is scoped by dataset, session, camera, sensor, tracker run, and local numeric ID. Identical numbers across cameras have no identity relationship. Motion-predicted LOST/TERMINATED records have no detection reference and no fabricated confidence. The saved continuous detection JSONL plus frame-accounting JSONL can be replayed without video decoding or detector execution.

## Executed real-data evidence

Smoke: `C0001056_v2/sensor0`, frames 0–9, stride 1; 10/10 processed, 20 detections, one scoped local track, 10 track records, zero failure.

Accepted baseline input: `C0001055_v4/sensor0` and `C0001056_v2/sensor0`, frames 0–99, stride 1. The existing YOLOX-Tiny model produced 360 detections across 200 processed frames, including four successfully processed empty frames and zero missing/failed frames. The replay produced 197 local-track records, seven camera/sensor-scoped tracks, seven initialization events, five lost events, one reactivation, and three terminations. These are descriptive execution statistics, not unique-customer or accuracy measurements.

The verified replay artifact is `reports/generated/local-tracking/p1-05-baseline-replay-accepted/local-tracks.jsonl`: 412,336 bytes, 197 records, SHA-256 `efeaf9dcdef308ae795db9eb42ceeaf8aecd7765fcd1630e4f06c18d63d2a56c`. Generated data, images, videos, weights, and reports remain ignored.

## Performance and diagnostics

The continuous detector run used two FFprobe invocations and two sequential streaming FFmpeg decoders for 200 requested/decoded/processed frames; no sampling discard occurred. Metadata probe was 2.986 s, decode/stereo 5.473 s, preprocessing 0.689 s, inference 4.241 s, postprocessing 0.198 s, worker end-to-end 14.263 s, and 14.02 images/s end-to-end. Model-only inference was 47.16 images/s. Python peak working set was 107,343,872 bytes; child FFmpeg memory was excluded.

Tracker replay update time was 0.0331 s (6,043 frames/s for tracker-only bookkeeping), visualization 1.072 s, and total replay orchestration 1.626 s. These machine-specific numbers do not establish real-time multi-camera operation.

Independent FFmpeg reference extraction at frames 0/100/200/300/400 reproduced severe striping/color corruption at frame 0 of both `C0001029_v2` and `C0001053_v5`; later sampled frames were normal. Publisher video hashes, `yuv420p`, 1792×672 dimensions, and 3,612,672-byte RGB24 frame size matched. Classification is `SOURCE_IMAGE_ANOMALY_CONFIRMED` for the affected initial frame, not a general channel-order or stereo-boundary failure. Those cameras were excluded from the accepted tracking subset and remain available for later bounded investigation.

## Reproduction

```powershell
$env:SMARTSTORE_USE_PROJECT_TOOLS = '1'
npm run test:tracker
node scripts/track_persons.mjs smoke --run-name p1-05-smoke
node scripts/track_persons.mjs baseline --run-name p1-05-baseline
```

Scenario 007 lacks compatible per-camera local-track boxes. MOTA, IDF1, HOTA, ID switches, fragmentation accuracy, and tracking accuracy therefore remain `NOT_EVALUATED`.

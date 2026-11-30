# Metadata-aligned multi-camera frame iterator — P1-01

Status: verified on Perceive Site03 Scenario007. This component supplies bounded streaming frame groups; it is not a detector, tracker, synchronizer or persisted frame store.

## Reuse and trust boundary

Node reuses the P0-07 manifest authorization, canonical containment, video SHA-256 verification, P0-06 inspection and project tool discovery. Python reuses `probe_frames`, `RawVideoDecoder` and `extract_stereo_regions`; it does not implement a second decoder. The worker independently validates the authorized decoding contract. Raw videos and decoded frame dumps remain outside Git, and pixels exist only while a consumer handles a group.

## Semantics

- Selection is a bounded zero-based `[start,end)` range plus positive stride, optional known camera IDs and `sensor0`/`sensor1` selection. Requests above 10,000 groups fail closed.
- Camera and sensor observations are ordered lexically and deterministically.
- Alignment method is `SOURCE_FRAME_INDEX_METADATA_ALIGNMENT`. Same frame index, PTS, timebase or nominal FPS does not prove a shared physical instant; every group and frame retains physical synchronization `UNVERIFIED`.
- A present frame carries camera/sensor/video identity, actual source frame index, sampling policy, 896×672 sensor-region coordinate space for the real dataset, rational timestamp ticks/timebase and timestamp source.
- Missing timestamps remain explicit. Duplicate timestamps set `AMBIGUOUS`. Early EOF and missing timing metadata emit `MISSING` observations; no nearest frame is duplicated and no camera is silently dropped.
- Decoder/corruption failures propagate. A `finally` boundary closes every opened decoder after completion, failure or consumer cancellation.
- JSON reports strip pixel arrays and keep only deterministic SHA-256 sample evidence. Downstream CV consumers can use the transient NumPy pixels directly.

## Real evidence

The accepted bounded run requested source frames 0–2 from all six videos and both stereo sensors. FFprobe found 500 decoded-frame metadata records for each camera. The iterator emitted 3 groups and 36 available observations, with 0 missing and 0 ambiguous observations; PTS were 0, 1024 and 2048 at timebase 1/15360. Wall time was 12.208 s on Ryzen 5 6600H (12 logical CPUs), 16.3 GB RAM, project FFmpeg/FFprobe 9.1 and CPython 3.12. This measures metadata probing plus a three-frame bounded decode and is not a full-pipeline or real-time claim.

Synthetic tests separately execute unequal lengths, early EOF, duplicate/missing timestamps, invalid selection/range, sampling, deterministic identity/order, decoder error propagation and cleanup. Real data did not exhibit these negative states in the sampled groups.

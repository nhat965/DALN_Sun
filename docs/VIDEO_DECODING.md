# Video Decoding, Frame Timeline, and Stereo Extraction

Status date: 2026-11-29. P0-07 fully decodes all six approved Site03 videos, verifies frame-level presentation timing, and extracts geometric stereo regions without assigning publisher sensor identity or claiming physical camera synchronization.

## Architecture and trust boundary

`packages/video_decoding/index.mjs` is the trusted orchestrator. It loads the manifest, establishes the runtime-authorized dataset root through the P0-04 resolver, resolves canonical asset paths, verifies every publisher video SHA-256, reuses the P0-06 inspection result, discovers the project Python and matching FFmpeg/FFprobe pair, and creates a narrow JSON contract. It invokes Python directly with an argument array and sends the contract over stdin; no shell string or untrusted absolute-path JSON file is used.

`packages/video_decoding/core.py` is the pixel worker. It accepts no manifest, rechecks that every canonical video path remains inside the canonical authorized root, then uses:

- FFprobe `show_frames` on the explicitly selected `v:N` stream for decoded-frame PTS, best-effort timestamp, duration, dimensions, pixel format, and timebase;
- FFmpeg on the same asset and stream with `-noautorotate`, passthrough frame timing, and raw `RGB24` output;
- a one-frame iterator that closes or terminates FFmpeg on success, failure, timeout, or early consumer stop; and
- NumPy zero-copy views for the two side-by-side regions.

The Python boundary is defense in depth, not a race-free filesystem capability. Node resolution, Python revalidation, and the decoder's later file open are not one atomic OS operation, so the documented TOCTOU risk remains.

The backend uses existing locked dependencies: CPython 3.12.10, NumPy 2.5.5, and OpenCV 5.1.0. PyAV and PyTorch were not added. OpenCV is used for explicit RGB/BGR conversion and generated preview encoding, not as the timestamp source or primary video decoder.

## Pixel-to-timestamp association

FFprobe and FFmpeg are separate processes, so their outputs are not blindly zipped. A run is accepted only when both use the same canonical asset and selected stream, decoded-frame metadata is in monotonic presentation order, every frame has the expected dimensions, FFmpeg emits fixed-size RGB buffers, and the final FFprobe decoded count equals the FFmpeg emitted count. A mismatch, missing effective timestamp, non-monotonic/duplicate timestamp, short buffer, early termination, timeout, or non-zero decoder exit fails that camera and prevents full-dataset PASS.

PTS is the presentation timestamp when available. FFprobe best-effort timestamp is used only when PTS is absent and receives distinct provenance. DTS is never used as presentation time. Integer ticks and rational timebase remain in each frame record; floating-point seconds are derived display fields.

Each generated JSONL record contains dataset/site/session, camera/stream/asset, source stream index, decoded and presentation index, PTS or best-effort ticks, rational timebase, presentation and stream-relative time, optional duration, timestamp provenance, synchronization status, dimensions, explicit RGB24 format, and decode status. Session-relative time remains `null` because physical synchronization is unverified.

## Stereo extraction and pixel coordinates

The extractor consumes declared `side-by-side` layout metadata and verifies the decoded dimensions before cropping. For the real Site03 videos it produces:

- encoded frame: 1792×672;
- `left_region`: half-open rectangle `[0,896) × [0,672)`;
- `right_region`: half-open rectangle `[896,1792) × [0,672)`; and
- each region: 896×672 RGB uint8.

Pixel indices are zero-based. For the right crop, `x_region = x_encoded - 896`, `y_region = y_encoded`; the inverse adds the crop origin. Unit tests cover both boundaries and round trips. The generic implementation computes the half-width from verified even encoded width; it does not hard-code 896 for other datasets.

P0-07 extraction itself remains a pure geometric split and performs no rotate, mirror, resize, undistort, rectify, disparity, depth, detector, or tracker operation. P0-08 independently verifies from publisher source that the left output is `sensor0`, the right output is `sensor1`, and working coordinates map to native 2592×1944 coordinates by origin scaling `81/28`. The decoder still emits unmodified region pixels; calibration is an explicit downstream operation.

## Streaming, resources, and artifacts

Processing is sequential with one worker and batch size 1. Only one 1792×672 RGB frame plus two crop views is live in the worker. Pixel payloads are never accumulated or written by default. Frame metadata is optionally streamed to ignored JSONL.

The report command writes beginning, middle, and end samples for all six cameras: encoded PNG, both region PNGs, and a labeled panel. The contact sheet uses the six middle panels and was visually reviewed on 2026-11-29: all six views decoded, the publisher privacy blur remained present, the two halves retained orientation, and no obvious crop boundary or color-channel swap was visible. This review supplements but does not replace the executed synthetic color-pattern tests.

Generated and ignored paths:

- `reports/generated/site03-scenario007-video-decoding.json`
- `reports/generated/site03-scenario007-video-decoding.md`
- `reports/generated/video-decoding-artifacts/site03-scenario007-frame-timeline.jsonl`
- `reports/generated/video-decoding-artifacts/site03-scenario007-contact-sheet.png`
- `reports/generated/video-decoding-artifacts/samples/`

## Executed Site03 result

The final artifact run used CPU software decoding on Windows 10 build 22631, AMD Ryzen 5 6600H (12 logical CPUs), and 16,312,721,408 bytes reported system RAM. FFmpeg/FFprobe were Gyan 9.1 essentials, enabled through `SMARTSTORE_USE_PROJECT_TOOLS=1`; a clean clone must install trusted tools or configure explicit paths and does not depend on ignored `.tools`.

| Camera | P0-06 packets | FFprobe decoded | FFmpeg emitted | First PTS | Last PTS | Coverage (s) | Median interval (s) | Regions | Run time (s) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `C0001020_v1` | 500 | 500 | 500 | 0 | 510976 | 33.333333 | 0.066666667 | 1000 | 18.004 |
| `C0001025_v1` | 500 | 500 | 500 | 0 | 510976 | 33.333333 | 0.066666667 | 1000 | 17.761 |
| `C0001029_v2` | 500 | 500 | 500 | 0 | 510976 | 33.333333 | 0.066666667 | 1000 | 17.914 |
| `C0001053_v5` | 500 | 500 | 500 | 0 | 510976 | 33.333333 | 0.066666667 | 1000 | 16.786 |
| `C0001055_v4` | 500 | 500 | 500 | 0 | 510976 | 33.333333 | 0.066666667 | 1000 | 18.212 |
| `C0001056_v2` | 500 | 500 | 500 | 0 | 510976 | 33.333333 | 0.066666667 | 1000 | 16.328 |

Across the dataset, FFprobe reported 3,000 decoded frames, FFmpeg emitted 3,000 complete RGB frames, and the extractor yielded 6,000 regions. There were no missing effective timestamps, duplicate or non-monotonic presentation timestamps, dimension changes, short pixel buffers, decoder errors, or early terminations.

The artifact-producing run took 105.309 seconds: 28.488 frames/s and 56.975 regions/s end-to-end. The six-stream aggregate real-time input rate is 90 frames/s, so this sequential CPU/report run is about 0.317× aggregate real time even though its throughput exceeds one 15 FPS source. Python `tracemalloc` peak was 23,219,726 bytes. Native-library and child FFmpeg peak memory were not measured and are not included; no GPU decode was requested or claimed. Output PNG/JSONL writing is included in this measurement.

Executed compatibility evidence covers the six real H.264 CFR streams, synthetic lossless FFV1 CFR media, and a synthetic H.264 CFR fixture with B-frame packet reordering. The B-frame fixture verifies that decoded FFprobe PTS order and FFmpeg pixel presentation order remain aligned. Arbitrary codecs, VFR media, malformed streams beyond the current truncation fixture, hardware decoders, and alternative decoder combinations remain outside the verified scope.

## Multi-camera and warning status

Decoded-frame timing strengthens stream-local metadata alignment, but physical synchronization remains `UNVERIFIED`. No camera offset, physically verified global timeline, or same-index physical-time claim was created. The anonymized 1970 epoch is not treated as real UTC evidence.

Six legacy missing-duration warnings now have separate decoded-frame coverage evidence in generated reports, but the legacy manifest is unchanged and this evidence is not relabeled publisher-declared duration. Six unknown calibration-revision warnings and nine missing publisher-checksum warnings for non-video assets remain unchanged. The validator still correctly reports 21 warnings.

## Reproduction

```powershell
$env:SMARTSTORE_USE_PROJECT_TOOLS = '1' # only for an explicitly provisioned ignored local tool pair
npm run env:doctor -- --scope all
npm run test:decoding
npm run decode:videos
npm run test:dataset
```

For a clean clone, configure `SMARTSTORE_FFMPEG_DIR`, `SMARTSTORE_FFMPEG_PATH`/`SMARTSTORE_FFPROBE_PATH`, or system `PATH` instead. The approved raw assets and CV Python profile remain required for full decoding.

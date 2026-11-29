# Video Inspection and Timebase Analysis

Status date: 2026-11-29. P0-06 inspects containers, selected video streams, and packet timestamps. P0-07 now supplies separate decoded-frame evidence; neither stage establishes physical camera synchronization.

## Architecture

`packages/video_inspection/index.mjs` is the reusable inspection module. `scripts/inspect_mp4.mjs` keeps the original lightweight MP4 box parser as an independent container cross-check and exposes the FFprobe-backed manifest workflow as its CLI.

The workflow is:

1. Load a manifest and require an explicit authorized dataset root.
2. Resolve publisher manifest, calibration, and video paths through the P0-04 secure resolver. Lexical traversal and canonical link/junction escapes fail before FFprobe starts.
3. Discover FFprobe through the existing environment infrastructure: explicit path, configured directory, `PATH`, or explicitly enabled ignored project tools.
4. Invoke the executable directly with an argument array, a selected `v:N` stream ordinal, and a per-asset timeout. No shell command is constructed.
5. Parse structured JSON, retain metadata provenance, summarize packets, compare durations/rates, and discard raw packet rows from the generated report.
6. Emit ignored JSON and Markdown reports. Core evidence is retained in tracked documentation and tests.

The generic module has no Site03 camera list or fixed camera count. The CLI's no-argument defaults preserve the existing Site03 Phase 0 command; other manifests use `--manifest`, `--dataset-root`, and optional stream/output arguments.

Failures are structured. Missing/unusable FFprobe, invalid selection/timebase/JSON/container, timeout, unsafe or missing paths, and missing streams have distinct codes. Per-camera failures produce a `PARTIAL` or `FAIL` report with a non-zero CLI exit; a failed camera is never omitted while the dataset is reported as complete.

```powershell
$env:SMARTSTORE_FFMPEG_DIR = 'C:\trusted\ffmpeg\bin'
npm run inspect:videos

node scripts/inspect_mp4.mjs `
  --manifest 'path\to\manifest.json' `
  --dataset-root 'D:\authorized\dataset' `
  --stream 0 `
  --timeout-ms 30000 `
  --output-json 'reports\generated\inspection.json' `
  --output-md 'reports\generated\inspection.md'
```

## Provenance vocabulary

- **Publisher-declared:** values read from the raw publisher source manifest or calibration JSON.
- **Manifest-declared:** values in the tracked project manifest.
- **Container-reported:** FFprobe `format` fields.
- **Stream-reported:** FFprobe selected-stream fields.
- **Packet-observed:** values and statistics derived from FFprobe packet rows.
- **Derived:** comparisons such as a manifest CFR duration or interval statistics. Matching values across categories do not become independent verification merely because they are equal.

Missing values remain `null`. In particular, missing durations, timestamps, frame counts, rotation, or color fields are never replaced by zero.

## Timestamp and duration semantics

Source timestamps remain integer ticks paired with a positive rational timebase. Floating-point seconds are presentation values; exact tick/timebase values remain in the JSON contract. A tick in `1/15360` is not interchangeable with a tick in another stream timebase.

Three levels are distinct:

- **Stream-local time:** PTS/DTS and start time within the selected stream.
- **Session-relative time:** an offset supported by publisher/session evidence.
- **Verified synchronized time:** a common physical time supported by independent clock, trigger, or equivalent evidence.

Subtracting each stream's first timestamp can create comparable local origins but cannot promote stream-local time to verified synchronized time. Absolute UTC is unavailable here: the publisher's 1970 timestamp is explicitly anonymized.

Packet order is decode order. PTS is sorted into presentation order before interval statistics are computed; DTS ordering is evaluated in packet/decode order. A PTS decrease in decode order together with monotonic DTS is B-frame reordering evidence, not automatically an error.

The report separates:

- presentation span: last PTS minus first PTS;
- packet coverage: presentation span plus the last packet duration;
- stream duration;
- container duration;
- manifest-derived CFR duration; and
- decoded duration, which P0-07 records separately from this packet report.

The comparison tolerance is one selected-stream timebase tick. Suspected discontinuities are positive presentation intervals greater than `1.5 ×` the median packet PTS interval. This is an inspection flag, not proof of dropped frames.

Packet timing is classified as CFR-like, VFR-like, or insufficient packet evidence. It is never labeled frame-level CFR/VFR without decoded-frame evidence. Packet count and stream `nb_frames` are not decoded frame counts even when all three later happen to agree.

## Timeline contract for later decoding

The minimum future record contains dataset, site, session, camera, stream, source asset, selected stream index, integer source timestamp, rational timebase, presentation timestamp, stream-relative time, optional session time, optional frame index, synchronization status, timestamp provenance, and validation status.

P0-06 creates no frame records, no global synchronized iterator, and no master timeline. Session time and frame index stay unknown until evidence or full decoding establishes them.

## Executed Site03 scenario007 evidence

The final real run used FFprobe 9.1 essentials after the matching FFmpeg/FFprobe pair passed a Unicode-path synthetic encode/probe/decode smoke test. It inspected all six `real_privacy_processed` MP4 assets. Each selected stream reported H.264 High (`profile` value 100 in this FFprobe build), `yuv420p`, 1792×672, one video stream, timebase `1/15360`, `r_frame_rate=15/1`, `avg_frame_rate=15/1`, `nb_frames=500`, start `0`, and stream/container duration `33.333333 s`. Each file had 500 video packets.

For every camera, packet presentation intervals were exactly 1024 ticks (`0.0666666667 s`): minimum, maximum, mean, and median were equal and standard deviation was zero. Presentation span was `33.2666666667 s`; adding the last packet duration produced `33.3333333333 s` coverage. There were no missing PTS, DTS, or packet durations; no duplicate PTS/DTS; no negative PTS; no DTS decreases/resets; and no suspected discontinuities. Packet flags and keyframe counts are summarized in the generated JSON. Each stream had two negative initial DTS values, consistent with decode preroll. PTS decreases in decode order were observed because of B-frame reordering:

| Camera | PTS decreases in decode order | Negative DTS | Suspected discontinuities |
|---|---:|---:|---:|
| `C0001020_v1` | 234 | 2 | 0 |
| `C0001025_v1` | 246 | 2 | 0 |
| `C0001029_v2` | 229 | 2 | 0 |
| `C0001053_v5` | 235 | 2 | 0 |
| `C0001055_v4` | 220 | 2 | 0 |
| `C0001056_v2` | 220 | 2 | 0 |

These are packet-level observations. P0-07 subsequently verified 500 decoded frames per camera, the same `1/15360` timebase, PTS `0…510976`, 1024-tick intervals, and 33.333333 s decoded coverage. See `VIDEO_DECODING.md`; the evidence categories remain separate.

## Multi-camera conclusion

All six streams have equal reported timebase, start time, average and nominal frame rate, packet count, packet coverage, and publisher-declared anonymized timestamp. This is **metadata-level alignment** and CFR-like packet timing. Physical synchronization remains **UNVERIFIED** because no independent hardware clock, trigger, audio/visual event, or equivalent publisher evidence was available. No camera offset was invented and ground-truth trajectories were not used to manufacture synchronization evidence.

## Stereo metadata

The tracked manifest declares side-by-side stereo. An encoded width of 1792 is divisible into two 896×672 regions. Each publisher calibration has `sensor0` and `sensor1` references and declares native format 2592×1944. These facts do not establish which encoded half maps to which sensor, nor the crop/resize transform from native calibration pixels to encoded pixels.

P0-06 performs no stereo extraction. P0-07 performs only the verified geometric left/right split; it still performs no undistortion, rectification, disparity, depth, or calibration transform.

## Dataset warning impact

- Six missing-duration warnings first gained container-, stream-, and packet-reported evidence here. P0-07 adds decoded-frame coverage evidence in another generated report. The legacy manifest remains unchanged.
- Six unknown calibration revisions remain unchanged.
- Nine source/calibration assets without publisher checksums remain unchanged. Locally computed hashes are not relabeled as publisher checksums.

## Generated artifacts and limitations

The ignored artifacts are:

- `reports/generated/site03-scenario007-video-inspection.json`
- `reports/generated/site03-scenario007-video-inspection.md`

The JSON records the tested Git commit, FFprobe version/discovery source, arguments, provenance, per-camera metadata, packet statistics, comparisons, warning evidence, synchronization status, timeline contract, limitations, and runtime. Raw packet rows are intentionally not committed.

P0-07 completed full decoding, stereo-region extraction, frame-level timing checks, and ignored privacy-safe visual evidence. Physical synchronization, sensor ordering, and native-to-encoded calibration mapping remain later evidence gates.

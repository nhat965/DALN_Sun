# SmartStore · Overnight R1–R7 checkpoint

Run `20261205-scene074` extends the accepted baseline `24d31a75ef0f161bf663225106939554e2b27cb3`. It uses three independent data scopes. Scene074 is synthetic retail test footage, Site03 is real privacy-processed retail research, and UCI Online Retail II is an online transaction corpus. BD-02/03 simulations retain their own scopes. [R0 decisions](ALGORITHM_DECISION_RECORD.md) · [Morning handoff](../reports/generated/autonomous-overnight/20261205-scene074/MORNING_REPORT.md)

## Research decisions and fitness

| Research question | Method and input | Evidence and status |
|---|---|---|
| Can the restricted Scene074 subset supply aligned RGB, calibration and positive labels? | Eight immutable CC BY 4.0 assets, 571,547,070 bytes. Decode [0,300) from cameras 0683–0685, compare actual PTS and camera matrices, stream the nine-column publisher GT. | `PASS_WITH_WARNINGS`. 900 frames, H.264 1920×1080 at 30 FPS, timebase 1/15360. Publisher-relative zero-based indices are suitable for the image-plane diagnostic. Labels supply 2,651 pilot boxes, including 543 extending beyond image bounds. Physical synchronization remains unverified. |
| Can fixed models run reproducibly on this source? | CPU FP32 YOLOX-Tiny and camera-local ByteTrack. [0,30), 3 cameras, no training or new weights. Decode independently inside the bounded worker from pinned videos, FFmpeg and PTS. | `PASS_WITH_WARNINGS`. 90 frames, 311 detections and 210 track observations. Source images and GT remain separate. The scene is from a released test split. |
| What do the retained detections match on supplied annotations? | Fixed population excludes six camera-frames without supplied labels. Pooled score ranking and one-to-one IoU matching reuse the existing metrics implementation. Primary clips GT boxes, sensitivity keeps raw GT. | 84 eligible images, 268 GT boxes, 290 eligible detections. AP50 73.27%, clipped AP50:95 53.43%, raw AP50:95 53.28%. At IoU 0.5, precision 67.59%, recall 73.13%, TP 196, FP 94, FN 72. Reported exploratory results apply to supplied boxes. |
| Can existing trajectory processing reproduce its accepted results? | Replay 3,000 frames of sealed Scene041 predictions through ByteTrack without GT. Re-run Site03 P2-03 twice on saved artifacts and P1-09 readiness once. | Scene041 reports byte-identical and contain 174 observed camera-local IDs, 236 contiguous observed runs, 62 same-ID gaps. Site03 digest matches accepted `e70ad156…e13da`, with zero accepted cross-camera links, two ambiguous candidates, 188 valid singleton positions and nine missing trajectory points. |
| Is calibrated retail behavior ready to evaluate? | Inspect Scene074 positive GT co-visibility and projection consistency. Use Site03’s accepted camera-specific heatmap in the viewer. | 234 shared annotated object-frames for 0683–0684 on [0,300), zero observed for the other two pairs. The scene provides no map. The homography/GT diagnostic compares vendor-derived points with vendor image-box bottoms and cannot measure independent accuracy. Coordinate axes, scale and origin remain unresolved for metric deployment. |
| Can a public commerce corpus exercise missing-data policy? | UCI dataset 502, DOI `10.24432/C5CG6D`, CC BY 4.0. Stream `Year 2009-2010` for calendar Q1. Positive quantity and GBP price on normal invoices only. Count cancellation lines separately and discard customer identifiers. | 99,283 qualifying lines, 2,106 cancellations and 1,301,707 units. Fifteen dates without rows stay null. £2,039,618.37 is rounded display value for the selected qualifying lines. Retain exact decimal source sum in evidence. No forecast or link to camera activity. |

The organizer documents zero-based frame indices for Track 1 and visibility-based labeling rules. These rules do not establish completeness for any individual frame in the released subset. The scores here do not measure official 3D HOTA, global ID continuity, ID switches, retailer performance or independent physical projection accuracy. Test annotations were excluded from tuning, thresholds and candidate selection. [AI City protocol](https://www.aicitychallenge.org/2024-data-and-evaluation/) · [Label rules](https://www.aicitychallenge.org/2024-faqs/) · [Pinned NVIDIA dataset](https://huggingface.co/datasets/nvidia/PhysicalAI-SmartSpaces/tree/d38193be60906679124732a4be9a6516821e2bed) · [UCI dataset](https://archive.ics.uci.edu/dataset/502/online+retail)

## Reproduction

Run from the canonical Windows checkout. The recorded qualification and score pin the original bytes. Preserve the session directory and use fresh output names for repeats.

```powershell
$s = 'reports/generated/autonomous-overnight/20261205-scene074'
$m = Get-Content -Raw -Encoding UTF8 "$s/DATASET_MANIFEST.json" | ConvertFrom-Json
& .tools/python-embed/python.exe -B scripts/qualify_scene074.py --root $m.root --manifest "$s/DATASET_MANIFEST.json" --ffmpeg .tools/ffmpeg/bin/ffmpeg.exe --ffprobe .tools/ffmpeg/bin/ffprobe.exe --frames 300
& .tools/python-embed/python.exe -B scripts/run_scene074_smoke.py --root $m.root --manifest "$s/DATASET_MANIFEST.json" --qualification "$s/scene074-qualified.json" --ffmpeg .tools/ffmpeg/bin/ffmpeg.exe --output "$s/scene074-smoke-verify"
& .tools/python-embed/python.exe -B scripts/score_scene074_smoke.py --run-name morning-check
& .tools/python-embed/python.exe -B scripts/replay_scene041_local_tracks.py --run-name morning-check
& .tools/python-embed/python.exe -B scripts/evaluate_uci_online_retail_ii.py datasets/raw/uci-online-retail-ii/online-retail-ii.zip --sha256 572e36277c2390fbfde10664750731e0a86f55e33470d91919085f0408e67bfb
```

Only the smoke command runs inference. Use it in a separate execution context from `SMARTSTORE_FORBID_MODEL_INFERENCE=1`. Chrome replay accepts 0.5×, 1× and 2×. Source PTS and shared frame identity are unchanged at every speed. `node packages/retail_dashboard/server.mjs --spatial` opens the existing Site03 2D/2.5D viewer at `http://127.0.0.1:18767/twin/`. [Runtime evidence](../reports/generated/autonomous-overnight/20261205-scene074/morning-summary.json)

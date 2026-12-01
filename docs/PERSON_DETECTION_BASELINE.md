# P1-04 person-detection baseline

Status: executed on 2026-12-01. The implementation integrates exactly one detector: YOLOX-Tiny, release `0.1.1rc0`, through OpenCV DNN on CPU.

## Approval and provenance

| Item | Approved evidence | Limitation |
|---|---|---|
| Source | Official [Megvii YOLOX repository](https://github.com/Megvii-BaseDetection/YOLOX), adapter semantics pinned to `6ddff4824372906469a7fae2dc3206c7aa4bbaee` | No external repository clone is used at runtime |
| Release | Official GitHub release `0.1.1rc0`, revision `e1052df71842031413f6030723c3607b839c80ce` | The release is old but compatible with the fixed ONNX adapter |
| Code license | Repository root `LICENSE`, Apache-2.0 | This evidence is recorded separately from checkpoint terms |
| Weight source | Official `yolox_tiny.onnx` release asset, 20,219,662 bytes | No runtime download and no redistribution by this repository |
| Weight integrity | Local SHA-256 `427cc366d34e27ff7a03e2899b5e3671425c262ea2291f88bb942bc1cc70b0f7` | The publisher supplied no checksum; this is explicitly a locally computed digest, not publisher verification |
| Checkpoint terms | Official project release asset; no separate checkpoint license statement was found | Approval is limited to local non-commercial research with no redistribution |
| Loader | OpenCV `readNetFromONNX` from an authorized byte buffer | No pickle, remote code, training framework, auto-download or implicit fallback |

The machine-readable approval is `configs/models/yolox-tiny-0.1.1rc0.json`. The ONNX file stays under ignored `models/yolox/0.1.1rc0/`. Runtime authorization requires the exact path, size, digest, format, loader policy and fixed configuration.

## Adapter and coordinates

The secure Node boundary authorizes the model and Site03 assets, builds the existing P0-07 decoding contract, invokes the existing P1-01 iterator, validates every P1-03 record and atomically writes a bounded JSONL artifact. The narrow Python worker performs only pixel inference and visualization.

Input is one 896×672 `SENSOR_REGION_DISTORTED_PIXELS` RGB image, never the 1792×672 stereo composite. Preprocessing explicitly converts RGB→BGR, resizes to fit 416×416 with scale `min(416/H,416/W)`, anchors content at the top-left, pads right/bottom with 114, converts to CHW float32 and keeps the official 0–255 range. Postprocessing decodes the three YOLOX strides, computes objectness × COCO person-class confidence, filters at 0.30, applies continuous half-open NMS at 0.45, inverts the letterbox scale and clips with recorded provenance. Output is floating-point xyxy in the original distorted sensor space. No rectification, footpoint, ray-plane mapping, tracker or identity field is added.

Fixed execution is CPU, FP32, batch 1, one warm-up image, 416×416 input, person class 0, NMS 0.45 and at most 300 detections per image. The request boundary limits a run to 1,000 observations and the worker output buffer to 64 MiB.

P1-05 adds a separate explicit tracking-input threshold of 0.10 so ByteTrack can receive its low-confidence candidates. It does not change or overwrite the accepted P1-04 threshold of 0.30, model, weights, preprocessing, NMS, device, precision, or coordinate semantics.

## Reproduction

The approved model must already exist locally; inference never downloads it. With a valid CV environment and authorized raw dataset:

```powershell
$env:SMARTSTORE_USE_PROJECT_TOOLS = '1' # only for the ignored approved FFmpeg toolchain
npm run test:detector
npm run detect:persons:smoke
npm run detect:persons:baseline
```

The baseline command deterministically requests frames `0,100,200,300,400`, `sensor0`, across all six Site03 cameras. Outputs are written below `reports/generated/person-detection/` and remain ignored. Each run contains `predictions.jsonl`, a verified Prediction Artifact Manifest 1.0.0, an Experiment Contract 1.0.0, `run-report.json`, per-camera visualizations and a contact sheet.

## Executed result

The accepted fixed run is `reports/generated/person-detection/p1-04-baseline-accepted/`. It requested and processed 30/30 observations with zero failures, produced 8 person detections and 22 empty frames, and validated every record as `PREDICTED`. Its source snapshot records starting Git revision `814731d2afbc1cd38fb13b987b7f0de00d1bfdcb`, staged working tree `DIRTY`, and complete staged-diff SHA-256 `4f599692368fa4d4b26d243a150274c6eac1105375919e0b3599b904e8eeedbd`. The 8-record JSONL is 19,402 bytes with SHA-256 `e2f075028df1177fa67ddbe7dd57cf5a468aca01d993baa9c7d7bbc681925593`. Confidence ranged from 0.355671 to 0.710650 (mean 0.524433, median 0.515678). Confidence is not accuracy.

On Ryzen 5 6600H CPU, Python 3.12.10 and OpenCV 5.1.0, model load was 0.1153 s, one-image warm-up 0.0446 s, metadata probing 9.7254 s, decoding/stereo extraction 93.7211 s, preprocessing 0.1332 s, inference 0.7777 s, postprocessing 0.0443 s and artifact writing 0.0037 s. Mean/median inference were 25.92/26.08 ms per image; model-only inference throughput was 38.57 images/s. End-to-end worker time was 104.86 s (0.286 images/s), dominated by iterator decode-to-frame seeking. Peak Python-process working set was 149,278,720 bytes; child FFmpeg memory was excluded. These values are machine-specific correctness evidence, not a real-time multi-camera claim.

Visual inspection found plausible person boxes on representative C0001025, C0001055 and C0001056 frames. C0001029 and C0001053 showed severe source-frame striping/color artifacts that are also present in the prior P0-07 decode artifacts; they are retained as qualitative input-quality evidence, not silently corrected or scored.

## Scientific limits

Scenario 007 has no compatible per-camera 2D bounding-box ground truth. AP, mAP, precision, recall and detection accuracy therefore remain `NOT_EVALUATED`. Publisher world tracks are not projected into fake image boxes and never enter inference. Empty frames are valid results; inference failures are separate structured failures. Physical camera synchronization remains unverified, and the run does not count unique customers.

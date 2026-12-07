# P1-07 Appearance Re-ID Baseline

## Approved scope

P1-07 extracts anonymous session-scoped appearance evidence from original detection-supported person crops. It does not associate identities, create Global IDs, perform face recognition, infer demographics, or link visits.

The sole baseline is official TorchReID OSNet x0.25 at revision `f8cd150fdf77e8d9e1ed143b7f308c2c609ded50`, using the official Market1501 checkpoint linked by the model zoo. Code is MIT. No separate checkpoint distribution statement was found, so approval is limited to local non-commercial research with no redistribution; code and checkpoint terms are not conflated.

## Model governance and runtime

- Official source file SHA-256: `887a1365a26787fcce3e5c2f69262439e7ebf47f4e454bfc2a6387b52cd56e0f`.
- Official checkpoint: 2,462,783 bytes; local SHA-256 `c0ff09177a21417a19bc73bbf5af4eb5d2b097c2074ed35e67819ee6cd93612c`.
- The pinned upstream loader uses unrestricted `torch.load` and is not used.
- Conversion uses PyTorch 2.7.1 CPU, `weights_only=True`, tensor-only `OrderedDict`, exact 567-key strict load, and ONNX opset 17.
- Runtime ONNX: 891,544 bytes; SHA-256 `afec46de284d0f11f4c3e74082f75499bd59f914cc6f4aebd5dd2cf1a1a8f503`.
- PyTorch/OpenCV reference comparison: max absolute error `4.0531e-6`, cosine `0.99999994`.
- Production inference reuses OpenCV DNN CPU FP32; PyTorch is conversion-only and model artifacts remain ignored.

## Crop and preprocessing contract

Only linked `OBSERVED` local-track records are eligible. Motion-predicted records remain accounting-only. The crop source is the original canonical detection bbox in `SENSOR_REGION_DISTORTED_PIXELS`. Integer conversion is `floor(xmin,ymin), ceil(xmax,ymax)` followed by explicit image clipping; empty crops fail closed.

The authorized iterator decodes each accepted camera range sequentially and supplies exact RGB sensor0 frames. Crops resize bilinearly to 256×128, scale uint8 to float32 `[0,1]`, apply RGB ImageNet mean `[0.485,0.456,0.406]` and std `[0.229,0.224,0.225]`, then use NCHW batch-one inference. The 512-D feature must be finite, non-zero and is L2-normalized.

## Actual evidence

The final run consumed 197 tracks: 189 detection-supported observations produced 189 valid crops and embeddings; eight motion-predicted records were ineligible; failures were zero. It decoded 200 sensor frames once and did not rerun YOLOX or ByteTrack. The P1-06 spatial-invalid observation remained appearance-eligible, proving spatial and appearance validity are independent.

Same-local-track and different-local-track cosine distributions plus a tracklet-mean heatmap are descriptive only. Local IDs are not verified person identities, cross-camera similarities are not matches, and no association threshold is selected. Rank-1, Rank-5, mAP and cross-camera identity accuracy remain `NOT_EVALUATED`.

The final verified CPU FP32 batch-one run measured 0.6627 s of model inference for 189 embeddings (285.20 embeddings/s model-only) and 14.3384 s end to end (13.18 embeddings/s). The 7.8142 s frame-iterator measurement includes video decoding and feature-loop orchestration, so it is deliberately labeled `video_decode_and_iteration_seconds`, not decode-only time. Memory was not measured.

Acceptance evidence is 19/19 P1-07 tests and 302/302 full regression/`phase0:verify`, with zero failures, skips or blocked checks. Dataset readiness remains `READY WITH WARNINGS` because of 21 pre-existing metadata, calibration-revision and checksum warnings; these warnings are not hidden or converted into P1-07 passes.

## Reproduce

Place the approved checkpoint and converted ONNX at the ignored paths declared in `configs/models/osnet-x0-25-market1501.json`, then run:

```powershell
npm run extract:appearance:smoke
npm run extract:appearance:baseline
npm run test:appearance-reid
```

Generated records, embeddings, accounting, reports and inspection PNGs remain under ignored `reports/generated/appearance-reid/`. Raw person crops are never persisted.

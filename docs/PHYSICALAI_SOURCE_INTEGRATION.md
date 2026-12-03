# NVIDIA PhysicalAI source integration — Stage C

This integration is isolated from Perceive. It does not execute a model or a scientific metric. P2-01 remains incomplete. The approved source is synthetic NVIDIA `MTMC_Tracking_2024/val/scene_041`, revision `d38193be60906679124732a4be9a6516821e2bed`, all ten cameras, source frames `[0,300)`, stride one, CC BY 4.0.

## Architecture and authority

`datasets/manifests/physicalai-smartspaces-scene041.json` uses the unchanged Dataset Manifest1.0.0. Its explicit `extensions.physicalai` records the source timeline, selection, unresolved semantics and blocked capabilities. No unknown world unit, axis, origin or distortion is replaced with an invented value.

`configs/sources/physicalai-scene041-1.0.0.json` pins the exact21 source paths, sizes and publisher SHA-256 values. The source package checks this policy's byte hash and a canonical manifest metadata hash. Changing source, selection, binding or semantics requires a reviewed policy/profile change. This deliberately narrow profile is not a generic arbitrary-dataset bypass.

The official structural, semantic and physical pipeline is reused. The `physicalai-scene041` full profile additionally checks the exact raw-tree allowlist, camera/sensor bindings, acquired calibration representation and actual FFprobe stream metadata. Generic manifest validity alone does not authorize processing: `authorizeSource()` requires the full source profile and returns a frozen authorization handle that cannot be forged by a plain object.

Node remains the filesystem/orchestration authority. `packages/physicalai_source` contains a JSON-only Python worker and bounded pixel/GT cores. The old Perceive stereo iterator, polynomial calibration and grid GT normalizer retain their existing behavior.

## Source frames and prediction boundary

The mono iterator yields camera-major, source-frame-major observations containing one full1920×1080 RGB frame at a time. It uses actual decoded PTS from bounded FFprobe output; timestamps are not derived from nominal FPS. Source PTS, rational1/15360 timebase and source camera identity remain intact. The existing `RawVideoDecoder` handles process timeout/cleanup; no stereo split is called. Exhausted or failed decode is explicit and cannot become an empty detection frame. Missing/malformed/nonmonotonic timestamps fail closed.

Frame requests contain only source scope, authorization root, policy hash and existing tool paths. No GT file path, publisher ID, GT box, world position or correspondence is sent to that worker branch. `predictionFrameFromContext()` whitelists source-only fields and rejects GT/unknown fields. `validateSourcePrediction()` additionally requires the exact NVIDIA source/session, `PREDICTED` mode, Prediction Record1.2.0 and a supported image-space record type. World/geometry output is not enabled by the new image coordinate space.

Prediction Record/Artifact Manifest1.2.0 and Common Definitions1.1.0 add `MONO_ENCODED_PIXELS`, which makes no distortion or rectification claim. Schema1.0.0/1.1.0 and Common1.0.0 remain unchanged; old consumers continue to reject the new representation. No source-specific GT record is disguised as a prediction.

## Evaluation-only GT contracts

Three independently versioned contracts are registered with the existing Ajv authority:

- `physicalai-gt-observation-1.0.0`: original publisher camera/object/frame, canonical camera/sensor, camera-scoped GT identity, source line and original nine lexical fields, raw XYWH, arithmetic extents, raw world values and actual source timestamp.
- `physicalai-annotation-availability-1.0.0`: observation counts and explicit unresolved annotation availability for all3,000 camera-frames.
- `physicalai-source-artifact-1.0.0`: bounded, completed GT/availability JSONL integrity.

The normalizer scans the entire source file with a4096-byte line bound and a2-million-row resource cap. Exact duplicate keys are checked using a temporary SQLite index with an8MiB page cache. Only the approved pilot is normalized. The source-specific oversized-input exception applies solely to the exact69,702,246-byte `ground_truth.txt` at the pinned root with the pinned SHA-256. Caller-provided size limits or arbitrary oversized files are rejected. The existing evaluation harness64MiB limit is unchanged; normalized artifacts also remain below64MiB.

Output preserves raw values and source lexical fields. Arithmetic `x+w,y+h` extents do not assert endpoint inclusivity or clip a box. Availability records with annotation rows retain unresolved completeness. Frames without rows retain unresolved absence; they do not become verified negatives, and their predictions must not automatically become false positives. All300 source frames are retained. There is no GT offset, interpolation or altered pilot.

`VERIFIED_NEGATIVE` is expressible for future protocol evolution but is rejected by the current source's semantic validator because no supporting completeness protocol is approved. Invalid/unavailable annotations are a separate status. The compatibility gate always leaves scientific scoring disabled in Stage C.

## Calibration and runtime binding

The integration preserves each raw projection3×4, homography3×3 and publisher reprojection error. Shape, finite values, nonsingularity and `H=P[:,[0,1,3]]` are checked. Publisher error remains publisher metadata. No separate K/R/t, distortion, physical floor or metres are invented. World localization, geometry association and global-world scoring require an explicit capability call that currently throws a blocked status.

`configs/runtime/physicalai-scene041-30fps-1.0.0.json` changes only the source-resolved ByteTrack nominal frame rate to30. Track buffer30 and all score/matching thresholds stay unchanged. The actual existing ByteTrack class is instantiated without observations to confirm `max_time_lost=30`; synthetic tests verify its strict `frame_id-track.end_frame > max_time_lost` expiry. The threshold represents1second; first expiry follows31 absent updates (31/30seconds). The binding report records frozen configuration, source-binding, tracker implementation and resolved configuration hashes. Scaling is applied once. This is not numerical equivalence to the15FPS Perceive baseline.

P1-08 rational timestamps and per-update Kalman semantics are preserved. World-unit-dependent gates cannot be reused on unknown units. Existing replay `frame/15` fallback and15Hz playback remain Perceive-specific; no NVIDIA replay is enabled. A later approved replay must consume this source timeline and1920×1080 mono coordinate space rather than inheriting the old constants. No replay redesign is included here.

## Commands and review boundary

Use the existing portable Python/FFmpeg toolchain via `SMARTSTORE_PYTHON` and `SMARTSTORE_USE_PROJECT_TOOLS=1`.

```powershell
node scripts/validate_manifest_schema.mjs --scope full --profile physicalai-scene041 --dataset-root datasets/raw/physicalai-smartspaces/d38193be60906679124732a4be9a6516821e2bed/MTMC_Tracking_2024/val/scene_041 --json datasets/manifests/physicalai-smartspaces-scene041.json
npm run test:physicalai
npm run integrate:physicalai -- --run-name <new-name>
```

Integration output follows `NEW_RUN_REQUIRED_NO_SILENT_OVERWRITE` under ignored `reports/generated/physicalai-integration`. It checks3,000 actual RGB observations without persisting RGB, validates every normalized record and artifact, and independently repeats normalization to compare deterministic digests. Generated counts must be reconciled against Stage B observations; they are not hardcoded into the normalizer.

The original Stage C request forbade model inference. Stage C-R subsequently authorized only the existing Perceive detector/Re-ID regression files, including official full-suite execution; these pass, and Stage C is now PASS_WITH_WARNINGS with 515/515 full regression. The explicit opt-in `SMARTSTORE_FORBID_MODEL_INFERENCE=1` still blocks the catalogued files and returns nonzero. Remove that flag only within an execution environment covered by the explicit two-file authorization; no persistent environment change is required. NVIDIA inference and all scientific scoring remain unauthorized.

The Stage C-R GT correction checks the exact byte ceiling and SHA-256 of the stream actually consumed, not only the pathname before/after. GT timeline probes and the final raw check reuse existing asset authorization. Strict worker requests and the FRAMES branch exclude GT inputs, but workers share the current user's filesystem permissions: this is application data-flow separation, not OS-level confinement. Keep the local raw tree immutable while external FFmpeg processes run.

Stage D requires subsequent approval of the proposed scoring/annotation/boundary protocols and any model execution. See `PHYSICALAI_PROPOSED_EVALUATION_PROTOCOL.md`. Scientific evaluation stays `NOT_EVALUATED`.

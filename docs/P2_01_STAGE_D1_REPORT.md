# P2-01 Stage D-1 — báo cáo A–S

## A. Verdict

**PASS_WITH_WARNINGS**. Protocol/adapter/evaluator và các gate bắt buộc đã thực thi kiểm chứng. Scientific evaluation **NOT_EVALUATED**, P2-01 **PARTIALLY IMPLEMENTED**. Không NVIDIA constructor/warmup/inference/smoke/scoring, training/tuning, dependency/acquisition, commit hoặc push.

## B. Checkout và D-0

master/HEAD7d17ca488a8728345ace500ae3f42ba252bce0a6, parentb4cad5e259f3cecad46177d81c47189b7d58f5d2, initial tree/index sạch, ahead18/behind0 theo local origin/master. Đối chiếu mọi entry D-0:30, C-F:21, C-R:164; SHA trong before.json và upstream-preservation-final.json. Proposal6545462c… và resolved proposalbe6e0baa… giữ nguyên. Không có external signed hash anchor.

## C. Approved protocol và delta

Protocol SHA256 `3635ad77a82e8cc6c75772f28b39449c1788a0aaea38e68cd71394c5f43625c7`. Producer SHA256 `512fbce36d92ade67b1aad472bb603c3ed4318c28a3435da1fc1cbfcfea3c04d`. Primary clippedGT; secondary rawGT, **cùng canonical postprocessing predictions/scores/population**, không dùng prediction unclipped_values để scoring hoặc chọn score tốt hơn. D-0 bất biến. Scope10×300 mono1920×1080,3000 inference/2980 scoring/20 exclusions,18611 suppliedGT vẫn cố định. Xem PHYSICALAI_DETECTION_PROTOCOL.md.

## D. Kiến trúc/contracts

Module hẹp physicalai_detection: authority, producer, metrics, evaluator, JSON worker và Node orchestration/CLI. NumPy+SQLite chuẩn có sẵn, không framework mới. EvaluationResult1.1/Common1.1; coverage/run/fixture1.0. Historical 21 schema files, trong đó15 pre-Stage-C schemas, byte-identical. Source contracts/frame/GT normalization/30FPS và world gates cũ giữ nguyên.

## E. Producer

Tái dùng nguyên numerical YOLOX Tiny20,219,662bytes/SHA427cc366…, CPU/FP32/batch1,416×416,RGB→BGR/top-left bilinear/pad114,confidence.10/NMS.45/cap300. Default Perceive.30 không đổi. GT-free request/context allowlist, actual source PTS binding. Tests dùng RGB tổng hợp/stub, serialized dataset/site/session/video/record namespace riêng; actual model loader bị gate trước constructor.

## F. Coverage/integrity

Processed detections, processed-empty, failed và unprocessed phân biệt rõ. COMPLETE đòi đúng toàn selection; test3000empty coverage pass,2999fail. Kiểm hash/size/consumed bytes/count/ID digest/scope/PTS/duplicates/shards/cap.10-frame shards≤3000records/16KiB mỗi record/64MiB mỗi artifact, không arbitrary exemption. Partial/interrupt không complete primary result. SQLite cache8MiB, rank index; không giữ mọi prediction dictionaries hoặc cross-frame IoU matrices.

## G. Metrics

TP/FP/FN, P=TP/D,R=TP/G,F1=2TP/(D+G),undefined có reason và không zero-fill. AP101 monotone envelope,101 recall levels; AP50:95 đủ10 integer-percent thresholds50..95. No TN/accuracy, extra NMS, evaluator truncation hay threshold tuning.

## H. Box policies

GT arithmeticXYWH→XYXY; B clamp[0,1920]×[0,1080]; A rawGT; both canonical predictions. Continuous half-open, float64, không round/+1/epsilon. Invalid/fully-outside/nonfinite fail. RawGT bất biến; transform ID/raw/derived/area/partial/source-line/object-ID đi vào audit digest, tái tạo từ sealed inputs.

## I. Matching/aggregation

Greedy trong source/session/camera/frame; confidence giảm, camera/frame/UTF8 byteID tăng; GTtie numericID/source-line. Reset mỗi IoU; duplicate boxes vẫn riêng, duplicateIDs fail. Per-camera, pooled global ranking và macro defined-only có counts/denominators/reasons. Primary GT area/density/partial coverage và unmatched predicted-area/boundary diagnostics riêng; không formal subsetAP.

## J. Synthetic expectations

T01–T17 và adversarial/property/adapter/artifact/GT/interruption tests đã chạy. IoU.50⇒AP50=1/AP50:95=.1; TP/FP/TP⇒253/303; cam1GTperfect+cam9GTmiss⇒pooledAP11/101,macroAP.5. T11 recorded preclip không thay secondary. Không sửa expected để khớp evaluator, không dùng NVIDIA predictions. Test matrix ở PHYSICALAI_DETECTION_TEST_MATRIX.md.

## K. Determinism

Hai process replay cùng saved inputs và một process đảo shard cùng semanticSHA `1c57c19b157b1ba60d6567e5de7ca9cdf0f120ccfef1cf88d1dbfe070432dc36`. Physical bundle byte hash đổi khi đảo shard, semantic content giữ nguyên. Exact digest fields và encoding có trong machine protocol/docs; timestamps/runIDs/paths/durations không thuộc digest. Đây không chứng minh model inference determinism.

## L. Security/GT

Runtime roles/allowlists, frozen hashes, source/fixture isolation, path/link/size guards và consumed-byte integrity fail closed. GT chỉ ở evaluator; noGT/publisherIDs/world/availability vào producer. Actual gate cần token+environment riêng, chưa được cấp D-1. Node Ajv và Python kiểm lại trước metric; JSON duplicate keys bị từ chối. Trusted same-account filesystem tree cần bất biến: không OS sandbox hay race-free kernel capability.

## M. Fresh verification

| Check | Actual result |
|---|---|
| D1 evaluator/adapter/contracts/security |88/88,0fail/skip/block (Node6+Python76+security6)|
| Existing contracts |19/19|
| Global security |98/98|
| PhysicalAI source |58/58|
| phase0:verify/full |603/603,0fail/skip/block,exit0,188.682s|
| Manifest,Doctor,Ruff,syntax,pipcheck,offline npm audit,diff |PASS|

Doctor13PASS,0required failures; optional PyTorch/CUDA chưa cấu hình. Syntax8PythonAST/6Node checks. Full suite gồm nguyên hai Perceive model files; fresh outputs được inventory, OSNet189 embeddings maximum difference `0.0` so accepted baseline. YOLOX/OSNet không đổi selection, weights hay assertions. Development bootstrap/import/fixture-enum issues được sửa trước fresh acceptance; không thay mathematical expectations.

## N. Preservation

Before/after seals, upstream P1-08/P1-09/P1-10/P2-03/04/05 và StageB/R1/R2/C/CR/CF/D0 pass. Raw21 assets byte-identical,3weights byte-identical; all prior schemas unchanged. 251 prior tracked files untouched;8 intentional existing edits gồm additive validator/runner/marker/npm script và append-only4docs. Lockfiles/dependency definitions không đổi; old newline bytes giữ nguyên. Perceive accepted invariants và frozen config unchanged.

## O. Resources

Conservative all-generated-reports+PhysicalAIraw `3603928685`bytes, dưới12,000,000,000; freeD `54485508096`bytes tại đo. Bao gồm historical reports nên upper bound bảo thủ. Không persist full RGB hoặc download. Process-tree peakRSS chưa đo; không claim runtime performance từ buffer bound hoặc regression wall time.

## P. Changes/Git

Xem changed-files-final.json, review-all-changes.patch và review-snapshot/. HEAD/index giữ nguyên; ahead18/behind0; không commit/push. Các files mới không ignored; generated evidence ignored. Review diff/source bytes có niêm phong. Không .p2-05-work.

## Q. Evidence

Root `reports/generated/physicalai-detection/p2-01-stage-d1-20261203/`. Main inventory loại chính nó, detached verification và tmp/. Inventory base canonical repo; còn bao gồm changed working files và fresh Perceive output files. Exact inventory SHA/count được công bố ở final chat và inventory-verification.json sau sealing để tránh self-reference. Detached PowerShell kiểm mọi entry và actual inventory hash.

## R. Warnings/D-2

Completeness/endpoint/visible-vs-full-body/ignore semantics, physical synchronization và real-world/official benchmark equivalence vẫn unresolved; annotation-relative limitations được enforce. Không external authentication anchor, OS sandbox, full model reproducibility hay process-tree peak claim. D-2 cần separate authorization, reviewed clean implementation commit, hash/license/environment/resource gates, smoke30functional acceptance rồi mới full3000/prediction seal và scoring authorization. Command specification ở PHYSICALAI_STAGE_D2_EXECUTION.md chưa thực thi; không auto-resume partial hoặc StageE.

## S. Commit readiness

Sẵn sàng review và commit D-1 sau quyết định của người dùng. Không stage/commit/push trong task. Nếu commit sau này, giữ raw newline hashes (core.autocrlf hiệntrue; dùng command-local core.autocrlf=false cho exact approved paths), không sửa global Git config. Dừng ở technical D-1, scientific NOT_EVALUATED/P2-01 PARTIALLY IMPLEMENTED.

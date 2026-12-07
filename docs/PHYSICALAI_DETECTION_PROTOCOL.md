# P2-01 Stage D-1 — protocol detection đã duyệt

Ngày 2026-12-03. Protocol máy đọc được: `configs/evaluation/physicalai-detection-1.0.0.json`; các hash byte đóng băng nằm trong `physicalai-detection-pins-1.0.0.json`. Cấu hình producer riêng ở `configs/detection/physicalai-yolox-tiny-1.0.0.json`. Cấu hình này không chứa nhãn hay đường dẫn GT. D-0 và các bằng chứng cũ giữ nguyên.

Protocol được duyệt để triển khai và kiểm thử kỹ thuật. NVIDIA inference, warmup, smoke và scoring thực tế chưa được phép. Scientific evaluation **NOT_EVALUATED**; P2-01 **PARTIALLY IMPLEMENTED**. Chỉ hai regression Perceive đã được chỉ định tiếp tục dùng weights như trước.

## Phạm vi và giới hạn khoa học

Giữ NVIDIA PhysicalAI-SmartSpaces, MTMC_Tracking_2024, revision `d38193be60906679124732a4be9a6516821e2bed`, val/scene_041, camera_0361–0370, source frames [0,300), stride1, full mono1920×1080, provenance synthetic, CC BY4.0. Inference tương lai đủ3.000 camera-frames. Availability đã xác minh cho2.980 ảnh có annotation;20 ảnh frame0/1 vẫn inference nhưng không scoring. GT18611 supplied boxes, chưa chứng minh completeness. Không suy negative, ignore, crowd hoặc visibility; không claim official NVIDIA/COCO equivalence, exhaustive person accuracy hay khả năng tổng quát ra thế giới thực. Không TN/classification accuracy, world/association/trajectory/HOTA.

Source PTS thực, timebase1/15360, bước512 ticks; camera/sensor/video/frame phải khớp. Physical synchronization UNVERIFIED. Không dùng stereo, frame/15, cross-site hay identity deduplication. Bằng chứng nghiên cứu và các hạn chế truy cập nguồn nằm trong ledger D-0 đã seal; không cài evaluator tham chiếu.

## Approval delta bắt buộc so với D-0

D-0 đề xuất secondary lấy `unclipped_values` của prediction. Approval D-1 thay lựa chọn đó: **cả hai policy dùng cùng canonical prediction boxes sau postprocessing, cùng scores, population, eligibility và matching**. Chỉ GT thay cách xử lý biên. `unclipped_values` chỉ để kiểm tra provenance clipping; không dùng nó để scoring secondary, khôi phục box bị loại, phục hồi NMS hay chọn phương án có score tốt hơn. Đây không phải thí nghiệm fully raw detector boxes.

Primary `B_IMAGE_CLIPPED`: GT rawXYWH→[x,y,x+w,y+h], clamp từng trục vào[0,1920]×[0,1080]. Secondary `A_RAW_GT_SAME_PREDICTIONS`: giữ arithmetic GT extents ngoài ảnh. Continuous half-open area; không round hay +1. Raw/normalized GT bất biến. Mỗi transform gắn rawXYWH/rawXYXY/clippedXYXY, area, partial flag, source-line/object-ID và transform-ID vào digest kiểm toán; saved GT và predictions cho phép tái tạo từng bước. Invalid/nonfinite/degenerate hoặc GT fully outside gây fail toàn run; không sửa hay bỏ lặng lẽ. GT endpoint/full-body/visible semantics của publisher vẫn unresolved.

## Matching và metric

Chỉ person class0/nameperson; score>=.10, producer cap300. Evaluator không cắt thêm, NMS thêm hay tune threshold. IoU float64=intersection/(areaP+areaG−intersection), continuous, chạm cạnh bằng0. So sánh >=threshold, không epsilon. Predictions sắp score giảm, camera ordinal tăng, source frame tăng, record-ID byteUTF8 tăng. Trong ảnh chọn unmatched GT có IoU lớn nhất; tie numeric publisher object-ID rồi source-line. One-to-one greedy, reset từng threshold. Duplicate boxes với ID khác nhau vẫn là observations; duplicate record-ID invalid. Không Hungarian.

TP=matches; FP=D−TP; FN=G−TP. P=TP/D khiD>0; R=TP/G khiG>0; F1=2TP/(D+G) khi tổng>0. Undefined giữ reason/status, không zero-fill. AP101 là mean precision envelope ở j/100,j0..100; recall chưa đạt đóng góp0, không thêm sentinel precision1. G>0,D0 choAP0; G0 choAPundefined. AP50:95 dùng đúng10 integer percentages50,55,…95 chia100. AP công bố giới hạn scorefloor.10/NMS.45/cap300.

Per-camera và pooled counts có denominator; pooled AP dùng global confidence rank của within-image matches. Macro riêng từng metric chỉ dùng camera defined, kèm defined/total/undefined reasons. Không lấy mean cameraAP thay pooledAP. Diagnostics theo primary matching ởIoU.50: GT area<1024,1024–<9216,>=9216; partialGT; density1–4/5–9/10+. Unmatched prediction có predicted-area/boundary counts riêng. Không formal subsetAP/precision hoặc gán unmatched prediction vào GT bin.

## Adapter, completeness và contracts

`packages/physicalai_detection` tái dùng numerical YOLOX và source decoder hiện có. CPU/FP32/batch1,416×416; RGB→BGR, bilinear resize416×234, top-left pad114/bottom182, NCHW float32 0–255; objectness×person score, .10/.45/cap300. Không sửa default.30 hoặc numerics Perceive. Record/Artifact1.2, PREDICTED, SYNTHETIC, MONO_ENCODED_PIXELS. Stub fixtures có dataset/site/session/video/record namespace riêng, evidence_class SYNTHETIC_FIXTURE; không thể xuất thành NVIDIA MODEL_PREDICTION.

Coverage1.0 có đúng một record mỗi selected camera-frame, PTS, trạng thái PROCESSED_DETECTIONS/PROCESSED_EMPTY/FAILED/UNPROCESSED, count và SHA của các record-ID được sắp byteUTF8, mỗi ID theo sau newline. SHA empty là SHA256 của byte rỗng. Missing prediction không tự có nghĩa empty. Run1.0 liên kết selection, scope, frozen hashes, coverage và Artifact1.2 shards. FULL khóa10×300; SMOKE khóa10×3, không scoring. COMPLETE chỉ khi đủ toàn selection, không failed/missing/duplicate/out-of-scope, tất cả count/hash/size khớp. Unexpected files/shards fail. Interrupt giữ partial/FAILED, không complete manifest.

Shard10 source-frames/camera, tối đa3000 records/shard,16KiB/record,64MiB/artifact; empty shard có zero bytes/count và hash empty hợp lệ. Tổng run cap2,5GB; budget12GB tính bảo thủ toàn reports/generated + PhysicalAI raw. Không exception oversizedfile. SQLite temporary index/cache8MiB giữ duplicate/rank/image queries, NumPy buffers22,5MB ở bound900k retained predictions; chỉ tạo IoU matrix trong từng ảnh. GT18611 và prediction cap độc lập, không ép detection count theo GT. Stdout/stderr worker1MiB, request32KiB, strict role/field allowlists. Temp/output mới nằm trong reports/generated; không lưu toàn RGB. Decoder/probe timeout90s/30s cũ giữ nguyên.

EvaluationResult1.1 tham chiếu Common1.1, bổ sung required detection_context với scope/protocol/config/model/manifest/GT/availability/semantic hashes, counts/denominators/exclusions/policy/definedness. Historical schemas giữ nguyên. Scalar undefined không value/unit; summary null+reason. Scientific fixture output có NOT_EVALUATED và namespace riêng, các giá trị EVALUATED bên trong chỉ là kiểm thử toán học.

## Reproducibility và ranh giới bảo mật

Canonical digest là SHA256 của UTF8 JSON, sort object keys, separators(',',':'), ensure_ascii=false, allow_nan=false. Content gồm implementation_version, provenance(scope/evidence class và protocol/producer/source-policy/manifest/model/GT/availability hashes), results(counts, metrics, statuses, AP threshold curves, camera/macro/pooled, exclusions, diagnostics, eligible-image counts, logical-input digest, matching digests, GT-transform digest), scientific status và limitations. Logical images theo camera/frame; GT theo numericID/line; predictions theo confidence/camera/frame/byteID; global rank phát sinh từ chính saved predictions. Physical shard/index byte hash được giữ riêng, ngoài semantic digest. Run names, paths, timestamps, durations không đi vào digest. Đảo thứ tự shard không đổi scientific content. Điều này không chứng minh full inference repeatability.

Node giữ Ajv/stream contract authority và orchestration; Python kiểm tra lại scope, consumed-byte integrity, coverage và frozen hashes trước numerical core. GT chỉ trong evaluator; producer context/source request strict allowlist không nhận boxes/IDs/world/availability. Hai execution gates cần token và environment authorization StageD2; cả hai không được cấp trong D-1. World gates cũ giữ nguyên. Đây là runtime data-flow và filesystem path validation, không phải OS sandbox: trusted same-account tree phải bất biến trong execution. Local seals không phải chữ ký xác thực độc lập.

Kiểm thử: `node scripts/run_test_suites.mjs physicalai-detection`. Suite này được đăng ký trong `all`; security mới thuộc global security. T01–T17 giữ expected tính tay: IoU.50⇒AP50=1/AP50:95=.1; TP/FP/TP⇒253/303; camera1GT perfect + camera9GTmiss⇒pooled11/101/macro.5. T11 còn kiểm chứng recorded preclip prediction không được dùng secondary. Xem báo cáo D-1 để lấy số lượng/chứng cứ thực thi mới nhất.

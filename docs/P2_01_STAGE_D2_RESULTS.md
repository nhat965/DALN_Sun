# P2-01 Stage D-2 · Kết quả phát hiện người trên Scene041

## Phạm vi và phương pháp

FULL-02 xử lý 3.000 camera-frame của NVIDIA PhysicalAI SmartSpaces, Scene041, camera 0361–0370, frame nguồn 0–299. Dữ liệu nguồn có provenance **synthetic**, revision `d38193be60906679124732a4be9a6516821e2bed`. Lượt inference chạy YOLOX-Tiny ONNX trên CPU FP32, batch 1, tại commit `ce44f365bb511c88ee8a030bd574ad911edbd138`. Confidence tối thiểu của producer là 0,10, NMS IoU là 0,45 và giới hạn 300 detection mỗi frame. Tham số giữ theo [protocol D-2](PHYSICALAI_DETECTION_PROTOCOL.md).

FULL-02 có 19.185 detections trên 3.000 frame đã xử lý, 300 shards, 44 frame xử lý thành công với 0 detection và 0 frame lỗi. Đánh giá dùng 2.980 frame có annotation, gồm 298 frame mỗi camera. Hai frame đầu của mỗi camera vắng annotation, tổng cộng 20 frame bị loại khỏi đánh giá cùng 129 detections của chúng. Denominator gồm **18.611 box GT được cung cấp** và **19.056 detection hợp lệ để đánh giá**. Vắng annotation không xác nhận ảnh âm tính.

Precision, recall, TP, FP và FN lấy tại IoU 0,50 và confidence 0,10. AP lấy từ dãy điểm confidence đã được producer giữ lại, với nội suy 101 điểm. AP50:95 là trung bình AP tại các ngưỡng IoU từ 0,50 đến 0,95 theo bước 0,05. Primary dùng GT cắt theo biên ảnh. Sensitivity dùng GT gốc. Cả hai dùng cùng prediction, score, eligibility và matching.

## Kết quả gộp

| Policy | AP50 | AP50:95 | Precision | Recall | TP | FP | FN |
|---|---:|---:|---:|---:|---:|---:|---:|
| Primary · GT cắt biên | 81,79% | 53,63% | 81,07% | 83,00% | 15.448 | 3.608 | 3.163 |
| Sensitivity · GT gốc | 80,98% | 53,51% | 81,06% | 83,00% | 15.447 | 3.609 | 3.164 |

Primary macro trên 10 camera đạt AP50 **82,18%**, AP50:95 **55,46%**, precision **80,03%**, recall **83,64%**. AP gộp sử dụng thứ tự score trên toàn tập. Macro là trung bình số học của metric từng camera.

### Primary theo camera

| Camera | AP50 | AP50:95 | Precision | Recall | TP | FP | FN |
|---|---:|---:|---:|---:|---:|---:|---:|
| 0361 | 91,99% | 71,35% | 75,68% | 93,54% | 1.621 | 521 | 112 |
| 0362 | 76,92% | 47,60% | 58,25% | 81,12% | 1.031 | 739 | 240 |
| 0363 | 87,35% | 61,65% | 81,30% | 88,63% | 974 | 224 | 125 |
| 0364 | 79,81% | 55,15% | 91,39% | 80,54% | 2.843 | 268 | 687 |
| 0365 | 79,08% | 51,50% | 75,31% | 81,23% | 2.593 | 850 | 599 |
| 0366 | 81,46% | 53,07% | 88,24% | 82,84% | 2.235 | 298 | 463 |
| 0367 | 98,80% | 76,63% | 63,26% | 99,23% | 513 | 298 | 4 |
| 0368 | 78,21% | 49,14% | 84,82% | 79,72% | 1.352 | 242 | 344 |
| 0369 | 96,82% | 59,87% | 95,86% | 97,07% | 1.692 | 73 | 51 |
| 0370 | 51,38% | 28,64% | 86,21% | 52,47% | 594 | 95 | 538 |

Các giá trị đầy đủ, gồm sensitivity từng camera, đường cong AP và counts, nằm trong [results.json](../reports/generated/physicalai-detection/p2-01-stage-d2-full-02.scoring-a/results.json).

## Kiểm tra lại và tài nguyên

Hai lượt đánh giá A và B kết thúc với mã 0. Manifest đánh giá đều `COMPLETE`, mỗi lượt xuất 120 scalar records. Hai file `results.json` trùng từng byte, và hai file `scalar-results.jsonl` cũng trùng từng byte. Semantic SHA-256 chung là `29634bd724c2b2b334ad30f8e02fd48f6f1e3ab3f6ed85f96ae314b614f88472`. Cả hai lượt dùng cùng [seal](../reports/generated/physicalai-detection/p2-01-stage-d2-full-02.seal-evidence/seal.json) và manifest prediction `c2e335fb75343fcb6c1c29f236cfce2699d0a5fe2af476f1d196ec5d5e892e47`. [Evidence hai lượt](../reports/generated/physicalai-detection/p2-01-stage-d2-full-02.scoring-evidence/scoring-summary.json)

| Giai đoạn | Wall time | Tài nguyên quan sát được |
|---|---:|---|
| FULL-02 produce | 1.747,58 s | Python worker CPU 1.633,83 s, peak RSS 111.378.432 B, logical run bytes tại PREPARED 50.387.131 B |
| SEAL | 6,54 s | Xác thực bundle đã publish |
| SCORING A | 21,52 s | Output 120 scalars |
| SCORING B | 26,44 s | Output 120 scalars |

Preflight SCORING ghi tổng logical bytes 4.012.712.417 B, dung lượng trống 50.252.455.936 B, dự trữ 16.777.216 B. CPU và RSS riêng của SCORING không được thu thập. [Resource preflight](../reports/generated/physicalai-detection/p2-01-stage-d2-full-02.scoring-evidence/resource-preflight.json) · [Producer resources](../reports/generated/physicalai-detection/p2-01-stage-d2-full-02.operator-evidence/producer-resources.jsonl)

## Giới hạn của kết quả

Đây là đánh giá detection theo annotation có sẵn. Completeness, visibility và ignore semantics chưa được xác minh. FP biểu thị detection không ghép được với box đã cung cấp, vì vậy chưa thể diễn giải mọi FP là cảnh báo sai trên nền đã xác nhận. Kết quả chỉ áp dụng cho lát cắt Scene041 với population và protocol nêu trên. Tracking, ReID, world localization và đồng bộ vật lý chưa được đánh giá trong thí nghiệm này. Hai lượt SCORING kiểm chứng tính lặp lại của evaluator trên prediction đã lưu. Tính lặp lại của toàn bộ inference chưa được xác lập.

## Trình bày khi bảo vệ

1. Mở demo cục bộ bằng `node packages/replay2d/physicalai.mjs --defense`, rồi truy cập `http://127.0.0.1:18766/`. Workspace cần bundle, video nguồn và kết quả SCORING đã lưu. [Hướng dẫn bảo vệ](PHYSICALAI_DEFENSE.md)
2. Chọn camera, tua tới frame 299 và đối chiếu source PTS. Khung video vẽ box theo tọa độ mono 1920×1080 sau khi xác nhận PTS. Thử lớp GT và lớp so sánh, hoặc dùng Box-only khi không phát được video.
3. Dùng bảng kết quả để giải thích 3.000 frame đã inference, 2.980 frame có annotation và 20 frame bị loại. So sánh pooled với camera đang chọn. Phân biệt hai policy GT và giới hạn của TP, FP, FN.
4. Khi được hỏi về tái lập, mở [SCORING summary](../reports/generated/physicalai-detection/p2-01-stage-d2-full-02.scoring-evidence/scoring-summary.json) và chỉ vào digest chung của hai lượt.

Chạy với `--experiment` để mở chế độ prediction box-only ban đầu. Bỏ cả hai cờ để trình bày fixture tổng hợp với provenance và trạng thái đánh giá riêng.

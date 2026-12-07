# Giao thức chẩn đoán độ tin cậy RetailAction RA-04

`ra04-reliability-diagnostics-1.0`. Tài liệu `synthetic`, prediction và annotation RetailAction `real`. So sánh trên cohort validation đã pin cùng revision, cùng sample ID, coverage PROCESSED ở cả hai kênh. Giữ metric gốc RA-02 và chẩn đoán RA-03. Không đổi threshold lịch sử hoặc dùng test.

## Đối chiếu contact trên cùng sự kiện

Ghép prediction với annotation riêng từng model, dùng comparator RA-02 cùng lớp, confidence-first và tIoU ≥0,50 trên `u` nguồn. Lấy giao của cặp (sample_id, annotation event_id) được ghép. Trong mỗi rank chỉ so khi hai prediction và annotation đều có point khả dụng. Báo n, tỷ lệ trên toàn bộ annotation, tỷ lệ trong common temporal match, mean/median/p25/p75/p90/p95 và phân bố sai số từng cặp candidate trừ baseline. Sai số tính theo khoảng cách Euclid ảnh chuẩn hóa. Không gán bằng 0 cho rank thiếu hoặc nhóm chưa có match. Cùng phân nhóm Take/Put/Touch và khoảng `u` [0,0.125), [0.125,0.375), [0.375,1]; không dùng frame hoặc giây nguồn.

Kết quả có điều kiện ngay cả trên giao hai tập vì chỉ chứa event cả hai model định vị được. Coverage riêng và cùng tập được báo cạnh lỗi. Rank là vị trí góc nhìn trong clip. Hai dự đoán single-view có thể bất đồng do model riêng, thông tin góc nhìn khác nhau hoặc cả hai. Phép đo không xác minh đồng bộ hay độ chính xác vật lý.

## Tái lập audit

Từ canonical root dùng Python portable và output mới. Lệnh audit xác minh cả ba seal, checkpoint SHA, bundle SHA, scope, file index và giải mã các mẫu review đã chọn. Lệnh review tạo năm panel motion magnitude 12×12 theo các khoảng giữa frame mã hóa đã chọn; không gửi ảnh nguồn ra dịch vụ ngoài.

```powershell
$python = '.tools/python-embed/python.exe'
$out = 'reports/generated/ra-04-retailaction/repro-audit'
New-Item -ItemType Directory -Path $out
& $python -B -m packages.retailaction_reliability_evaluation.audit --canonical . --data-root D:/RetailAction --output $out
& $python -B -m packages.retailaction_reliability_evaluation.review --canonical . --data-root D:/RetailAction --review-manifest "$out/ERROR_REVIEW_MANIFEST.json" --out $out
```

Lần staging ban đầu kiểm tra ảnh sai phân từ khung gốc lưu local; không phân phối những file gốc đó. Phép tái lập tạo riêng ô 12×12, không lưu clip. Phân tích dự đoán đã xuất chỉ dùng chẩn đoán validation, không làm đầu vào inference hoặc chọn dữ liệu fitting.

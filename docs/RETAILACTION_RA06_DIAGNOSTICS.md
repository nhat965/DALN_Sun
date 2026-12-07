# RA-06 — Chẩn đoán thành phần RetailAction

Asset class: `synthetic` (tài liệu); kết quả thực thi từ RetailAction là `real`, fixture tổng hợp có nhãn riêng. Canonical repository `D:\Đồ án liên ngành`; baseline `9d644a5e71ca58d81fa0d59e89e1c3b3ce017d26`, nhánh `codex/ra06-retailaction`.

Gate L không mở tích hợp model mới. D1 tiny đều24/24 nhưng Touch development chỉ0–2/6; D2 không đạt sensitivity .75, D3 IoU dưới baseline, D4 contact chỉ tốt hơn trong điều kiện GT interval. Không có metric end-to-end RA06, promotion hoặc preset mới. RA02 giữ mặc định; RA03/04/05 vẫn opt-in. Không dùng original validation cho diagnostic, test đóng.

Audit xác nhận Touch targets đến matching/loss và gradient; nhãn Take0/Put1/Touch2/null3 nhất quán. Query được gán Touch chủ yếu chọn null ở RA05; hạ proposal threshold không phục hồi query đã bị bỏ bởi argmax null. Đây là triệu chứng đã xác minh, chưa xác định nguyên nhân gốc duy nhất. Fitting có50 Touch, train-development6, giới hạn mạnh khả năng suy rộng. Sampling8 mất2/50, sampling16 giữ50/50 theo hai ánh xạ nội bộ có điều kiện; không xác minh timebase vật lý.

GPU chạy trọn64 clip fitting và resume exact trong qualification. Sáu worker có448 optimizer updates tổng cộng; không có full-matrix GPU. MobileNetV4 có exact source/license/hash, loader target riêng; các feature đóng băng dùng publisher224 crop từ original pixels. D1–D4 dùng head CPU đã đăng ký, không suy kết quả oracle là prediction. Cache, video, checkpoint và toàn bộ báo cáo lớn nằm ngoài Git.

Chạy test nhỏ trước, rồi suite canonical khi GPU đã đóng:

```powershell
Set-Location -LiteralPath 'D:\Đồ án liên ngành'
npm run test:retailaction:diagnostics
node scripts/run_test_suites.mjs all --json
```

Receipt thực tế, 15 gates,21 câu trả lời, uncertainty, nguồn pretrained, runbook ACL và lệnh replay nằm tại `reports/generated/ra-06-retailaction/RA06_EXECUTIVE_REPORT.md`, `TEST_RESULTS.json`, `QA_REPORT.md`, `REPRODUCE.md`, `USER_ACTION_REQUIRED.md`. Không coi full suite đạt nếu còn45 lỗi quyền lịch sử. Bước tiếp theo là protocol fitting-only kiểm tra foreground/null và generalization rare class, với spatial maps giữ thông tin contact; cần registry mới trước bất kỳ training mới nào. No push.

Kiểm thử cuối thực tế: RA0618/18 fixtures PASS (2,42s), decoding14/14 PASS, product RA05 contract3/3 PASS. Full canonical cấu hình đúng tool đạt558/603,45FAIL,0skip (152,645s). Lần đầu555/603 được giữ riêng: ba lỗi phụ do thiếu ffmpeg_path trong shell, đã retry bằng portable tool paths của dự án; không đổi source/guard/ACL. Ruff E9,F PASS; broader style/import15 findings được công bố. Năm historical seals và toàn bộ1938 entries rehash lần cuối đều khớp.

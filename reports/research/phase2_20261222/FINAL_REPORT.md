# SmartStore Phase 2 · Kết quả ngày 22/12/2026

**Giữ Core 1.0. Không có Challenger nào qua cổng chất lượng.** Phát hiện quan trọng nhất là trong 7 đoạn C06 nối trên T50 Retail 1, cả 7 cùng người theo phép ghép sàn nhưng 6 đã chứa nhóm có phiếu hộp trái nhau trước khi gán ID. Sửa mã sau Fusion không loại được mâu thuẫn này. Vì thế chưa dùng ID để kết luận thời gian dừng tại kệ hoặc bố trí nhân sự.

Nhận từ `012d90c` trên nhánh `research/smartstore-20261222`. Đã chạy sáu vòng thuật toán C01–06, ba lượt kiểm nguồn A01–03, kiểm độ nhạy S01, kiểm tỷ lệ D01b và tích hợp E01–03. Mã và kiểm thử ở `319e2eb`. Các thay đổi người dùng giữ riêng. Không có model, trọng số, calibration hoặc ngưỡng vận hành mới.

## So sánh trên Retail 1

Giao thức Spatial IDF1 dùng ghép sàn 0,5 m. Đổi liền và đổi sau trống là hai bộ đếm riêng. Nhầm và thiếu theo mã khởi đầu của 163 cửa sổ 10 giây, tổng 24.450 mốc có tham chiếu. Số liệu này không phải IDF1 chuẩn, HOTA hoặc số detection thất bại.

| Cấu hình | Spatial IDF1 | IDTP | Đổi liền / sau trống | Nhầm | Thiếu | Kết luận |
|---|---:|---:|---:|---:|---:|---|
| Core 1.0 | — | — | — | — | — | Không có kết quả Retail 1 cùng điều kiện |
| G04 Duel | 52,5854% | 14.858 | 553 / 65 | 327 | 2.145 | Đối chứng |
| ID5 gap | 56,8107% | 16.051 | 541 / 64 | 223 | 2.250 | 104 mốc nhầm thành thiếu |
| T50 | 56,9063% | 16.051 | 407 / 64 | 223 | 2.294 | Giảm thêm 134 đổi trên một đường |
| T50 + C05 two | **56,9205%** | **16.055** | **387 / 64** | 223 | 2.291 | Điểm pha 0 cao nhất, làm xấu Retail 0 |
| T50 + C06 both | 56,9170% | 16.054 | 393 / 64 | 223 | 2.294 | 9/150 pha vi phạm, còn lẫn nguồn |
| T50 + C06 buffer | 56,9134% | 16.053 | 401 / 64 | 223 | 2.293 | Thêm nhầm ở một pha |

C05 two giảm 20 lần đổi trên 5/7 quỹ đạo so với T50, tăng 0,0142 điểm phần trăm Spatial IDF1. Retail 0 mất 3 IDTP và tăng 3 mốc thiếu. Retail 3 hồi cứu trên Duel tăng hai đổi sau trống. C06 both tránh ca sai ở Retail 0 nhưng trên Retail 1, P01 lấy lại 4 mốc đúng trong khi P06 và P07 mất tổng cộng 4. T50 và C06 both cùng 3.684 FP, 3.800 FN, MAE 0,1790 m và P95 0,4030 m theo tham chiếu sàn. C06 không thay điểm. Đánh giá từng ID qua cả phiên vẫn có 23 mã ghép nhiều người.

[Core](BASELINE_REPORT.md) tái lập trên Retail 0 với 65,3256% Spatial IDF1, 94 đổi liền, 26 sau trống. G04 dùng đầu vào khác. Không xếp hạng Core bằng điểm Retail 1. Retail 3 đã dùng trước đây. Chưa có validation và test độc lập đủ chuẩn. Không dùng Retail 5 hoặc 6.

## Từ nguồn đến bản đồ

- Retail 1 có 1.140 nhóm lẫn trước lọc, 1.079 qua lọc và 233/553 lần đổi có nhóm lẫn ở ít nhất một đầu. Chưa chứng minh quan hệ nhân quả cho tất cả. C03 motion giảm 4 nhóm lẫn, không giảm đổi. C06 không sửa được lẫn tại 369, 370, 412, 594, 3283, 3304 và 3364.
- 3.985 lần rơi điểm C3 do miền sàn. Không tự dịch thời gian hoặc ép tọa độ. Cần đo thêm đồng bộ vật lý và kiểm tra sai số chân tại biên ảnh.
- ShopMap có công cụ đo tỷ lệ với hai tập mốc tách rời. Mô phỏng khôi phục được 1,5 và phát hiện đoạn giữ lại sai 0,2 m. Site03 giữ MAP_ONLY, 39,50% diện tích danh định chưa biết. Không có ước lượng cải thiện độ chính xác vật lý 2D hay 3D. Chưa kiểm thử khách thực trên bản đồ ShopMap cùng cửa hàng.
- 826 bài tracking, 80 bài ShopMap Python và 38 bài Node đạt. Kiểm tra lại niêm phong, gán nguồn, số khớp và 83 cấu hình có kết quả. Lệnh tiếp quản trả mã 0. Bài kiểm thử đạt chưa cấp quyền đổi mô hình.

## Bằng chứng và bước tiếp

[Truy vết nguyên nhân](ROOT_CAUSE_ANALYSIS.md) · [Hình so sánh, bản đồ và quỹ đạo](Visualizations/README.md) · [Hiệu chuẩn](SHOPMAP_CALIBRATION_GUIDE.md) · [Đầu cuối và lệnh chạy](END_TO_END_VALIDATION.md)

[Thử tách cơ chế](ABLATION_STUDY.md) · [Tổng quát hóa](GENERALIZATION_REPORT.md) · [Pareto và thời gian](PARETO_ANALYSIS.md) · [Tài liệu gốc](RESEARCH_LOG.md) · [Nhật ký](EXPERIMENT_LOG.md) · [Các ca bị loại](FAILED_EXPERIMENTS.md)

[Theo cấu hình](EXPERIMENT_RESULTS.csv) · [Theo quỹ đạo](PER_TRAJECTORY_RESULTS.csv) · [Theo camera](PER_CAMERA_RESULTS.csv) · [Trạng thái](AUTONOMOUS_STATE.json) · [Bước tiếp](NEXT_STEPS.md). Ưu tiên gán nhãn đối chiếu các mốc xung đột, xác minh phiên độc lập và lấy số đo tại cửa hàng trước khi tinh chỉnh tiếp.

# Đánh đổi giữa ID, liên tục và chi phí

Trên Retail 1, lấy T50 làm đầu vào chung. S01 đo thời gian nối cả phiên 4.089 khung đã nạp, luân phiên thứ tự, bỏ lần khởi động đầu, 20 lần mỗi nhánh. C06 bao gồm tìm ứng viên C05. Không gồm đọc video, detection, dựng T50, I/O hay thời gian chờ camera. Số liệu P50 và P95 dưới đây tính theo **mili giây mỗi phiên**, không suy ra FPS trực tiếp.

| Nhánh | Spatial IDF1 | Đổi | Nhầm | Thiếu | Đúng | P50 / P95 | Pha tăng thiếu / tăng nhầm / giảm đúng |
|---|---:|---:|---:|---:|---:|---:|---:|
| T50 | 56,9063% | 407 | 223 | 2.294 | 21.019 | Không có bước nối | — |
| C05 two | 56,9205% | 387 | 223 | 2.291 | 21.021 | 134,2 / 137,8 | 5 / 3 / 7 |
| C06 both | 56,9170% | 393 | 223 | 2.294 | 21.019 | 169,3 / 180,3 | 8 / 2 / 7 |
| C06 buffer | 56,9134% | 401 | 223 | 2.293 | 21.020 | 176,3 / 181,4 | 8 / 1 / 8 |

Tại pha 0, nếu chỉ xét đổi, nhầm, thiếu, Spatial IDF1 và chi phí nối, C05 two trội hai biến thể C06 trên Retail 1. Biên Pareto trong bốn cấu hình gồm T50 không tốn thêm bước nối và C05 two. Khi thêm tác hại trên Retail 0, C05 mất 3 IDTP và 145/150 pha tăng thiếu. Hai nhánh C06 giữ nguyên Retail 0. Không có ứng viên an toàn theo tất cả tiêu chí.

RSS đỉnh tiến trình S01 xấp xỉ 518,3 MiB, gồm cả mô hình và phần kiểm định. Không thể quy đỉnh này cho riêng một nhánh. Tất cả thử nghiệm dùng CPU. VRAM theo nhánh chưa đo. Không đưa dữ liệu RAM thiếu phân giải vào phép so ưu thế. C01b, C02, C03 chạy từ các mức cache khác nhau nên bảng không so thời gian giữa ba lô đó.

## Kiểm tra độ nhạy

S01 lấy 150 vị trí bắt đầu cửa sổ, giữ độ dài 150 khung. Những cửa sổ này chồng lấn. Đây là kiểm tra độ nhạy, không phải 150 mẫu độc lập. Trên T50 Retail 1, C06 both giảm số mốc thiếu ở 118 pha và tăng ở 8 pha. Trong 9 pha có ít nhất một vi phạm. Không chọn lại pha đẹp. Hiệu ứng lớn nhất −156 thiếu trong một pha có thể xuất phát từ thay mã ngay lúc bám.

Khi bỏ C1…C6 lần lượt khỏi bằng chứng nối và giữ quỹ đạo đầu vào, C06 both còn 5, 5, 4, 7, 3, 5 đề xuất so với 7 khi đủ góc. Đây là độ nhạy của bước nối. Chưa mô phỏng tắt camera từ detector, chưa đo chất lượng nếu thay đổi bố trí cửa hàng.

[Chi tiết S01](../../../.cache/phase2-20261222-1797905055088/v2/S01.json) · [Thử nghiệm tách cơ chế](ABLATION_STUDY.md) · [Đóng góp từng quỹ đạo](PER_TRAJECTORY_RESULTS.csv).

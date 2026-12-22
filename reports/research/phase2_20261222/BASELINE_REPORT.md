# Xác nhận đối chứng

Kế thừa [đối chứng ban đầu](../overnight_20261222/BASELINE_REPORT.md). A00 chạy lại `scripts.replay_research_control` trước khi thay thuật toán, mã 0. [Tệp kết quả](../../../.cache/phase2-20261222-1797905055088/v2/A00/baseline.json) có SHA-256 `689f5bfc84c2baf073e94e2b0f87464f67897fefccbc628d8e23c64d9195f670` giống B00, B01 và B02. Nguồn Core trên Retail 0 dùng YOLOX Tiny. Nhánh C dùng YOLOv9 với ByteTrack giữ hộp phát hiện gốc. Không suy tác dụng riêng của thuật toán gán từ hai nguồn này.

| Cùng cửa sổ Retail 0 | Spatial IDF1 | Đổi liền / sau trống | Nhầm / thiếu | Bám trọn trên 56 lượt |
|---|---:|---:|---:|---:|
| Core 1.0, nguồn A | 65,3256% | 94 / 26 | 42 / 971 | 18 |
| G04 Duel, nguồn C | 85,1770% | 33 / 8 | 8 / 156 | 30 |
| ID5 gap, nguồn C | 85,1869% | 33 / 8 | 8 / 156 | 30 |
| T50, nguồn C | 85,1869% | 33 / 8 | 8 / 156 | 30 |
| T50 + C05 two | 85,1519% | 31 / 8 | 8 / 159 | 30 |
| T50 + C06 both | 85,1869% | 33 / 8 | 8 / 156 | 30 |

A01 tái lập đầu vào 3 phiên, dấu băm tệp truy vết v2 `52db851d5d2ed1e44c4e75c727345082c489564c63436c2ef875d245d2cdbf07`. A02 đọc T50 và ID5 gap từ lô đêm trước sau khi xác minh dấu niêm phong. Retail 3 chưa có T50 cùng giao thức, giữ riêng Duel hồi cứu. Chỉ tiêu 10 giây lấy tất cả 150 mốc sau khi bám được tại mốc bắt đầu. `missing` là thiếu mã gốc, `unpaired` là có mã nhưng không khớp người, `other` là khớp người khác. `known_*` loại mốc không có tham chiếu. Không tính HOTA, MOTA hay IDF1 chuẩn từ phép ghép sàn này.

[Điểm từng cấu hình](EXPERIMENT_RESULTS.csv) · [Kết quả trên Retail 1](FINAL_REPORT.md).

# Vấn đề và quyết định không phát hành

| Mã, mức | Hiện tượng và bằng chứng | Vị trí, nguyên nhân | Xử lý, trước → sau | Nghiệm thu và trạng thái |
|---|---|---|---|---|
| P2-A01, P1 | SHA gzip thay dù cùng nội dung | phase2_trace.output_trace, mtime | Khóa mtime, tên và LF → 10 cặp tệp trùng | Hai lần phát lại A01, đã đạt |
| P2-A02, P1 | Mẫu số bao gồm khung thiếu nhãn | phase2_metrics.eligible_windows | Retail 3 từ 28.200 → 28.059, tách 141 | QA xác nhận, giữ trường cũ để hồi quy |
| P2-A03, P1 | Thiếu phụ thuộc D16 trong cấu hình | phase2_metrics.dependencies | Ghim thêm và xác minh 8 module | QA kiểm 8/8, đã đạt |
| P2-G01, P1 | Dừng với KeyError id | phase2_regroup.replay thiếu prior | Gọi temporal, paired lại → SHA Duel trùng ba phiên | Đã sửa C01b |
| P2-G02, P1 | Lẫn nguồn trước gán | market_fusion.group ghép theo khoảng cách | C01b 1.079 → 1.025 nhóm lẫn nhưng 25 đổi mới. C02 còn ba đổi mới. C03 motion còn 1.075 | Cần giảm lẫn không mất khớp hoặc tăng đổi. Còn mở |
| P2-G03, P1 | Hoán đổi hai đường không can thiệp | interval_exchange.interval cần hai mã cùng hiện diện | C04 không có ca đủ điều kiện trên năm đầu vào | Không giảm đổi, loại |
| P2-G04, P1 | Mã trẻ lấy đoạn của mã cũ | gap_consensus.recover chỉ kiểm nguồn chung | C05 two mất ba IDTP Retail 0. phase2_owner.apply C06 giữ nguyên Retail 0 | Đã chặn ca 879–883, còn 9 pha vi phạm Retail 1. Loại phát hành |
| P2-G05, P1 | Đoạn nhất quán sàn nhưng lẫn hộp | phase2_origins.evaluate, nhóm đã lẫn ở A01 | 6/7 còn mâu thuẫn với cả C03 motion | Cần xác nhận nguồn từng đoạn và phiên độc lập. Còn mở |
| P2-D01, P1 | Nhầm giao khả thi thành bất nhất | survey_check.check, nghiệm tự do ngoài khoảng | Chặn nghiệm trong giao → OUTSIDE_TOLERANCE thay vì INCONSISTENT_SCALE | Phản ví dụ và kiểm thử đạt |
| P2-D02, P1 | Thiếu mốc thực địa | D01b, Site03 chưa có thước đo | MAP_ONLY → MAP_ONLY | Chờ mốc độc lập và xác nhận đồng bộ |

Các nhánh bị loại chỉ có trong công cụ phát lại ngoại tuyến. Không có thay đổi cần gỡ khỏi Core, không xóa log, dữ liệu hay cấu hình gốc. [Thử nghiệm](EXPERIMENT_LOG.md) · [Hồ sơ lỗi phiên trước](../overnight_20261222/FAILED_EXPERIMENTS.md).

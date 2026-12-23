# Bước tiếp theo sau kiểm chứng ngoài miền

**Giữ nguyên** [Core 1.0](BEST_MODEL.md) và các giao thức đã khóa. WILDTRACK, CITIC và các video đã chấm chỉ còn vai trò kiểm hồi quy và chẩn đoán. Mỗi thay đổi thuật toán sau đây cần một thí nghiệm riêng, chưa có số đo cải thiện.

| Ưu tiên | Bằng chứng | Việc kiểm trên dữ liệu phát triển | Điều kiện dừng |
|---|---|---|---|
| 1. Thành viên nhóm | [D1, D10](ABLATION_STUDY.md), chỉ đổi cách gom đã tăng 439 lần đổi liền và tái tạo lỗi tách một đầu | Giữ nguồn, tâm và bộ quản lý. Dùng bằng chứng quá khứ của từng tracklet trong chi phí chọn nhóm, không ép ghép. Tách cặp chung nguồn với cặp giao cắt. Kiểm cả nguồn chưa có phiếu | Dừng nếu tỷ lệ lẫn người, cặp sai, mốc mất hoặc sai đếm tăng theo điều kiện đã khóa |
| 2. Nhịp lấy mẫu | Bước 0,5 giây không thể có ba phiếu trong một giây trước. [D11](WILD_HANDOVER.csv) thấy giảm cả khi còn tracklet lẫn khi đổi tập góc | Dùng phiên phát triển có đồng hồ kiểm chứng và nhãn tần số cao. Giữ cùng thời gian vật lý. Chạy hai nhánh lấy thưa trước tracker và sau tracker. Chấm cả hai trên giao mốc gốc. Tách bước đổi local và bước gán toàn cục | Không thay FPS danh định của một video để tạo giả thí nghiệm. Không dịch camera theo điểm ID |
| 3. Phục hồi | [D34](../../../.cache/core2-20261222-0313/D34-report.json) trên Retail 1 cho thấy tiến bộ liền mốc chưa chuyển thành lợi ích rõ sau khoảng trống | Chỉ thử nối hai đoạn khi có nhiều bằng chứng phù hợp. Đếm riêng nối đúng, sai, bỏ nối và không đủ chứng cứ. Thử bỏ từng nguồn. So sánh online và offline riêng | Dừng nếu giảm số mã nhờ gộp khách khác nhau, dùng tương lai khi chấm online hoặc đánh đổi thời gian trễ quá mức |
| 4. Xác nhận | Hai quỹ đạo CITIC, 4 MP4 chưa gán nhãn chuẩn, một tệp bổ sung CAVIAR trùng nguồn | Dùng phiên chưa mở có quyền phù hợp, giữ cùng recording và mọi camera trong một tập. Khóa nhãn, đồng hồ, hiệu chuẩn, ánh xạ cửa hàng trước dự đoán. Gán nhãn cục bộ có kiểm tra chéo cho đoạn đông, giao cắt, khuất và đoạn bình thường | Không công bố tổng quát hóa nếu thiếu phiên độc lập hoặc mẫu chỉ chứa ca bất đồng |

## Điều kiện dùng cho bán lẻ

Đối chiếu số lượt, thời gian dừng và độ liên tục từng vùng với tham chiếu cùng kỳ. Kiểm trường hợp một khách đi qua hai kệ bị tách thành nhiều mã và hai người cùng hàng chờ bị gộp. Chỉ kiểm giao dịch bằng dữ liệu POS đã đối chiếu. Không suy diễn danh tính thật, nhóm nhân khẩu học hay quan hệ giữa các lượt ghé. Không chuyển hình học Retail sang Site03. Làm theo [quy trình hiệu chuẩn](SHOPMAP_CALIBRATION_GUIDE.md) trước khi chấm khoảng cách thực địa.

## Phục hồi

Đọc [trạng thái](AUTONOMOUS_STATE.json), [nhật ký](EXPERIMENT_LOG.md), [lỗi](FAILED_EXPERIMENTS.md) và [giao thức gốc](PROTOCOL.md). Dùng trình kiểm Python chuẩn để đối chiếu báo cáo đã lưu. Nếu cần phát lại nguồn phải xác minh đủ phụ thuộc cục bộ, dùng tên đích mới và giữ nguyên các dấu băm tham chiếu. Các ngưỡng phê duyệt cũ tiếp tục có hiệu lực. Giữ riêng việc đề cử phiên bản nghiên cứu và quyết định phát hành của chủ dự án.

## Thứ tự ưu tiên sau D28

1. Kiểm trên **dữ liệu phát triển** khả năng ước lượng vị trí tiếp sàn khi bị che, cắt mép và người đứng sát nhau. So sai số từng trục với nhãn độc lập, đủ cả mẫu khó. D25 và D27 xác định điểm can thiệp có giá trị, chưa xác minh phương pháp tự động.
2. Trên cùng tập nguồn, thử tách quyết định nhóm và quyết định giữ ID. Đếm đồng thời điểm dư đã khớp, nhóm lẫn, IDTP, FN và số cửa sổ trọn 10 giây. Kiểm thời điểm ByteTrack hết hạn và đối thủ cùng tranh mã. Từ chối ghép khi không đủ chứng cứ.
3. Giữ kết quả chuyển miền hiện tại ở vai trò hồi cứu. Cần phiên ghi khác, cùng hệ trục đã kiểm, nhãn độc lập trước khi đề cử. Chưa dùng số lượng mã thay số khách, thời gian dừng ở kệ hoặc số giao dịch.

[Chạy trình kiểm từ các bảng đã lưu](EXPERIMENT_LOG.md) trước khi mở thí nghiệm tiếp.

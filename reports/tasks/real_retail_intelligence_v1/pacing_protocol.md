# Phân bổ lượt kiểm tra trong ngày

Đây là nghiên cứu bổ sung sau khi đã xem kết quả chính thức. Không mở lại eval để thử chính sách mới, không thay đổi ngưỡng, mô hình hoặc giao diện của lần đánh giá đó.

## Câu hỏi

Với tối đa 10 đề xuất trong ngày, có thể phát hiện thêm đợt hết hàng có **ít nhất một ô giờ trọn vẹn ở giữa** mà số lượt báo sai mỗi cửa hàng mỗi ngày không tăng hay không? Chênh lệch hai hoặc ba chỉ số giờ đủ điều kiện. Nhãn giờ không cho biết thời gian can thiệp thật.

## Thiết kế ấn định trước lần chạy bổ sung

- Chỉ dùng train. Giữ các cặp và siêu tham số trong [thiết kế gốc](../../../configs/research/freshretailnet-risk-1.json). Chỉ lấy LightGBM có lịch sử, kỳ ba giờ. Mỗi lần fit kết thúc trước tuần tính ngưỡng.
- Mốc 56 và 63 tính từ ngày 28/03 (ngày 0). Với mỗi mốc d, dùng các ngày [7, d−7) để fit, [d−7, d) để chọn ngưỡng F1 theo quy tắc cũ và đo phân bố điểm, [d, d+7) để đo kết quả. Mọi đặc trưng vẫn theo giờ kết thúc ô. Hai tuần này kết thúc trước mốc 70 của thí nghiệm chính.
- Giữ đủ danh mục 69 cửa hàng theo điều kiện đã khóa. So sánh trên cùng dự báo, ngưỡng và cách lọc trùng. Xét 13 mốc giờ từ 06 đến 18, trong mỗi mốc xét điểm giảm dần và SKU tăng dần khi bằng điểm. Chỉ chặn trùng nếu đề xuất thực sự được cấp lượt. Chuyển lượt chưa dùng sang giờ sau, không chuyển sang ngày khác.
- **Đối chứng** cấp đủ 10 lượt ngay từ đầu ngày. **Chia đều** cấp lũy kế ceil(10 × số mốc đã tới / 13). **Theo lịch sử** cấp lũy kế ceil(10 × tỷ trọng điểm theo giờ đã tới). Trọng số giờ là tổng điểm vượt hoặc bằng ngưỡng theo cửa hàng trong tuần trước, cộng 1 cho từng giờ để làm trơn. Không nhìn trước điểm trong ngày.
- Báo cáo cả ba chính sách. So sánh cặp theo cửa hàng, lấy lại toàn bộ lịch sử của mỗi cửa hàng, 1.000 mẫu bootstrap với seed 23017, khoảng phân vị 95%. Tính chênh lệch số đợt được báo có ô giờ ở giữa và số báo sai, cùng đơn vị mỗi cửa hàng mỗi ngày. Đánh dấu cải thiện nếu cận dưới chỉ số đầu lớn hơn 0 và cận trên chỉ số sau không lớn hơn 0. Không dùng nghiên cứu này để tuyên bố kết quả xác nhận độc lập hoặc triển khai tại cửa hàng.

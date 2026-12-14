# Danh mục phương pháp
| Bài toán | Đối chứng | Ứng viên và phép thử phân biệt | Trạng thái |
|---|---|---|---|
| Phát hiện | YOLOX-Tiny 416 | RT-DETR, RTMDet, D-FINE, NanoDet và cắt lát cần cùng nhãn hộp và chi phí trên góc cao | RESEARCH |
| Theo dõi cục bộ | ByteTrack 0,45/0,85 | SORT và OC-SORT khi có GT che khuất theo phiên, đo IDF1 và phân mảnh | KEEP đối chứng |
| Đếm liên camera | max theo góc | M2 Map và Track, cận chênh lệch trên nhãn thiếu | REJECT vận hành |
| BEV | Điểm đáy hộp | MVDet và MVDeTr cần hiệu chuẩn, nhãn sàn, quyền và VRAM | DEFER |
| Sàn cố định | Homography có giới hạn vùng | Chiếu lại mốc độc lập bằng OpenCV, phân vị sai số theo góc | RESEARCH |
| Hành trình | Điểm trong đa giác, tổng thời gian quan sát | KDE để xem, không dùng độ sáng thay tổng thời gian | IMPROVE |
| Quầy | Kịch bản cố định | Mô phỏng sự kiện rời rạc, so p95 chờ và giờ công cùng dòng đến | DEFER |
| Hàng hóa | Dự báo mùa vụ đơn giản | ETS hoặc Croston khi có lịch sử, WAPE và MASE cuốn chiếu | DEFER |

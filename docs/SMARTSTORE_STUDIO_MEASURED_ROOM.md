# Mẫu triển khai và nghiệm thu phòng đo

Điền phiếu cho từng cửa hàng và camera. Dùng thiết bị cố định, video đã có quyền sử dụng và ảnh rút từ đúng video hoặc một ảnh cùng chế độ pixel. Lưu bản phiếu ban đầu trước khi chạy suy luận.

## Hồ sơ cửa hàng

| Trường | Giá trị |
| --- | --- |
| Mã và tên cửa hàng | |
| Người đo, ngày đo, dụng cụ và độ phân giải phép đo | |
| Mốc gốc vật lý của (0, 0) | |
| Hướng +X, +Y và ảnh chỉ hướng | |
| Ranh giới sàn theo thứ tự đỉnh XY (m) | |
| Chiều cao tường, vách và ngưỡng cửa | |
| Phạm vi không quan sát hoặc độ dốc đáng kể | |
| Ngưỡng chấp nhận pixel và mét do người nghiệm thu chọn trước khi chạy | |

Mỗi đồ nội thất nên có một ID, loại, tọa độ tâm hoặc dãy đỉnh, dài, rộng, cao, góc và nguồn đo. Lưu sai số dụng cụ và đoạn bị che. Đối chiếu một khoảng cách chéo trước khi vẽ. Giữ mặt bằng cũ và ghi revision mới khi đổi kích thước.

## Hồ sơ camera

| Trường | Giá trị |
| --- | --- |
| Mã cửa hàng và mã camera | |
| Mã ảnh tham chiếu, hash, kích thước và số khung nguồn | |
| Mã video, hash, kích thước, FPS và timebase | |
| Hướng nhìn và vị trí cố định, loại camera, crop, xoay và méo ảnh | |
| Intrinsics / distortion / pose nếu có, phương pháp và quy ước | |
| Mốc cố định dùng kiểm thay đổi vị trí camera | |
| Khu vực quan sát, che khuất, ảnh chói hoặc phần sàn cao thấp | |
| Nguồn và điều khoản sử dụng media | |

Đặt mốc nhỏ trên mặt sàn và đo XY trong hệ cửa hàng. Chọn đủ hai chiều, cả gần và xa, cả trái và phải. Tránh dùng đồ vật có thể bị dời hoặc mốc cao hơn sàn. Dành riêng mốc đối chiếu cho người kiểm để xác nhận độc lập.

| Mốc | Nhóm | Ảnh u (px) | Ảnh v (px) | Sàn X (m) | Sàn Y (m) | Cách đo, sai số, hình mốc |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| C01 | Tính | | | | | |
| C02 | Tính | | | | | |
| C03 | Tính | | | | | |
| C04 | Tính | | | | | |
| C05 | Tính | | | | | |
| C06 | Tính | | | | | |
| V01 | Đối chiếu | | | | | |
| V02 | Đối chiếu | | | | | |

## Kiểm camera và bản đồ

1. Chốt trước ngưỡng pixel, sai số vị trí mặt sàn (m) và cách tính trên mẫu chấp nhận. Lưu ảnh, mốc với nhóm và phạm vi đủ quan sát.
2. Nhập mốc trong Studio, xem residual cả hai nhóm và chồng mép sàn lên ảnh gốc. Ghi kết quả chính xác theo từng mốc đối chiếu. Đánh giá vùng ngoài đa giác mốc và vật cản riêng.
3. Ghi clip test mới có người đi qua các mốc đo độc lập. Gắn nhãn khung/PTS và vị trí tiếp đất từ camera, thêm mốc XY được đo qua vạch sàn hoặc phương pháp độc lập. Gắn nhãn trước khi xem dự đoán.
4. Chạy Studio trên đoạn đã chuẩn bị, xác nhận box và PTS đúng khung, đối chiếu footpoint trong ảnh và XY với mốc độc lập. Ghi các đoạn che chân, ngoài vùng hỗ trợ hoặc thiếu khung thành hàng không đánh giá được.
5. So sánh XY trên hai chế độ và cộng thử một chuỗi khoảng thời gian hợp lệ để đối chiếu heatmap. Đổi video, kiểm rằng phép chiếu được gỡ đến khi xác nhận lại.
6. Lưu cấu hình, ảnh kiểm, số đo, hash, phiên bản app và phán quyết. Kiểm lại liên kết khi dùng camera khác, thay đổi góc nhìn, hoặc thay đổi xử lý pixel.

| Khung | PTS | Thời gian (s) | Footpoint u,v | XY đo (m) | XY Studio (m) | Sai số (m) | Lý do loại hoặc ghi chú |
| ---: | ---: | ---: | --- | --- | --- | ---: | --- |
| | | | | | | | |

Tổng hợp số mẫu đủ điều kiện, MAE theo khoảng cách Euclid, median, p95, số mẫu bị loại theo nguyên nhân và kết quả theo ngưỡng đã chốt. Bằng chứng QA của Studio sử dụng các cấu hình thử nghiệm và video replay ngoại tuyến. Phiếu thực địa này dành cho nghiệm thu riêng tại phòng đo.

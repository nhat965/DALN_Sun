# D01–D03 · Miền chiếu, sai số và đồng hồ

**Không mở toàn bộ bộ lọc C6 và không dịch C4.** Gần như toàn bộ trường hợp C3 mất tọa độ không có phiếu đối chiếu. Cơ hội kiểm tra phục hồi rõ hơn nằm ở các nhóm còn tọa độ nhưng logit hỗ trợ âm. Phân biệt nguồn bị loại, khách không có khớp sàn và ID bị mất sau ghép.

## Retail 1

| Góc | Quan sát | Ngoài miền | Logit âm | Đưa vào Duel | N có phiếu và vị trí | MAE trước hiệu chỉnh | MAE điểm nguồn | P95 nguồn | MAE tâm |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| C1 | 16.017 | 52 | 822 | 15.143 | 10.522 | 0,454 | 0,251 | 0,622 | 0,196 |
| C2 | 15.031 | 67 | 1.391 | 13.573 | 11.409 | 0,384 | 0,259 | 0,666 | 0,230 |
| C3 | 16.217 | 3.985 | 2.544 | 9.688 | 7.009 | 0,576 | 0,298 | 0,729 | 0,243 |
| C4 | 12.022 | 26 | 1.460 | 10.536 | 9.349 | 0,378 | 0,259 | 0,614 | 0,197 |
| C5 | 17.069 | 49 | 1.292 | 15.728 | 10.830 | 0,448 | 0,219 | 0,542 | 0,188 |
| C6 | 18.646 | 0 | 10.492 | 8.154 | 6.164 | 0,487 | 0,327 | 1,018 | 0,245 |

Tọa độ theo mét danh định của dữ liệu tái dựng. Sai số so vị trí của phiếu hộp hai chiều D16, **không cắt theo ngưỡng 0,5 m**. Mỗi quan sát có phiếu đóng góp một lần, kể cả khi logit âm. Tâm một nhóm nhiều góc có thể được đối chiếu nhiều lần theo các nguồn của chính nó. Các cột không đánh giá riêng lỗi thiết bị. Đã phân tầng 4 × 3 vùng theo đáy giữa hộp. Phiếu có thể thiên lệch khi nhiều người gần nhau hoặc bị khuất.

### C3

Tất cả 3.985 tia vẫn giao mặt phẳng. 3.923 điểm có X âm ở miền kiểm đầu tiên, 62 ngoài biên hiệu chuẩn Retail ở bước tiếp theo. 3.834 hộp chạm mép trên. Bốn mốc có phiếu đều còn góc khác qua lọc, cả bốn sai số chân trên 0,5 m, một mốc không có khớp sàn. Không ép về biên. Ba đoạn nhiều lần ngoài miền nhất chiếm 1.220, 993 và 442 quan sát, không có phiếu. Cần dữ liệu hiển thị và mốc sàn đã xác minh để phân biệt vật thể ngoài vùng với hộp sai.

Trong 2.544 điểm logit âm ở C3, 453 có phiếu, 360 có phiếu góc khác và 330 có góc khác qua lọc. 111 điểm trong 0,5 m của tham chiếu còn thiếu khớp sàn. Đây là **ứng viên chẩn đoán**, không phải số người hay số khớp chắc chắn khôi phục được. MAE chân ban đầu của 453 điểm là 0,510 m, sau quy tắc thay điểm đầu hoặc chân là 1,064 m, sau mạng hiệu chỉnh còn 0,704 m. Đang có lý do để so sánh hai giả thuyết vị trí trong vùng che. Không dùng kết quả tham chiếu chọn trực tiếp giả thuyết lúc chạy.

### C6

10.038/10.492 trường hợp logit âm là nhóm một nguồn. 9.228 đã dùng chân suy từ đầu, 5.923 có điểm detector dưới 0,45. Ba đoạn chiếm 2.861, 2.160 và 1.122 mốc, không có phiếu nghiêm ngặt. Đoạn lớn nhất trải qua cả phiên, khoảng phân vị 5–95% của đáy giữa chỉ 4,84 × 3,92 pixel. Một vật thể tĩnh hoặc một người ít di chuyển đều có thể tạo mẫu này. Chưa kết luận là dương tính giả.

623/10.492 điểm có phiếu. 611 có góc khác bỏ phiếu, 601 còn góc khác sau lọc, 601 có khớp sàn. Hai tập 601 không mặc nhiên trùng. 482/623 điểm xa hơn 0,5 m, chỉ 7 trong số 22 mốc không có khớp sàn cách tham chiếu tối đa 0,5 m. MAE các điểm có phiếu bị loại là 0,854 m so với 0,268 m ở nguồn giữ lại. Hồi cứu Retail 3, C6 chỉ bị lọc 570/12.111 và có 81 mốc gần tham chiếu chưa khớp. Không dùng hệ số tin cậy cố định theo tên camera hay cửa hàng.

## Hình học và đồng bộ

Tái dựng tia theo `d = R K⁻¹ [u,v,1]ᵀ`, giao sàn `C + (h−Cz)d/dz`. R xoay từ camera về thế giới, trừ min UVW và chuyển mm sang m. Sàn dữ liệu là min W 100 mm. Nhãn topdown dùng thứ tự U từ y, V từ x theo helper đã khóa. So với hàm cũ trên tất cả nguồn, vòng giao sàn và chiếu lại sai dưới 10⁻⁷ pixel. Đây là kiểm tra số học. Chưa có điểm đo độc lập để kết luận đúng pose, méo ống kính hay độ cao thực. Không áp thêm khử méo khi không có bộ hệ số và quy ước raster xác nhận.

Dịch **tham chiếu trong chẩn đoán** từ −5 đến +5 khung, dùng cùng các phiếu còn đủ cả 11 mốc và dịch chuyển ít nhất 0,25 m giữa hai đầu. Trên Retail 1, MAE trung bình nhỏ nhất ở +1, 0, +1, 0, −2, +1 tương ứng C1…C6, với 999, 848, 790, 1.083, 1.009, 714 mẫu. C4 lần lượt 0,316/0,255/0,301 m ở −5/0/+5. Không đủ tách bias hình học và đồng bộ vật lý. Không sửa clock. Cần sự kiện đồng bộ độc lập nhìn thấy cùng lúc và kiểm ở nhiều thời điểm.

## Kiểm chuẩn sai số

Kiểm vi phân giải tích bằng sai phân trung tâm. Mô hình hỗn hợp ước lượng bằng bình phương tối thiểu không âm trên Retail 0 với các biến `tr(JJᵀ), 2, 2×chạm biên, 2×thay đầu` để dự đoán bình phương phần dư. Đo chuẩn hóa `eᵀΣ⁻¹e/2` và tỷ lệ trong ellipse `eᵀΣ⁻¹e ≤ 4`. Theo Gaussian hai chiều mục tiêu lần lượt là 1 và 86,47%. Đây là kiểm chéo trên phiên đã thấy. Mô hình fit bằng nhãn chỉ nằm trong bộ chẩn đoán.

| Góc | NEES/2 đồng nhất | Chỉ pixel | Hỗn hợp | Độ phủ 2σ hỗn hợp |
|---|---:|---:|---:|---:|
| C1 | 1,187 | 7,751 | 0,789 | 90,9% |
| C2 | 1,323 | 12,941 | 1,011 | 85,6% |
| C3 | 1,935 | 8,851 | 1,371 | 88,9% |
| C4 | 1,244 | 5,780 | 1,383 | 79,7% |
| C5 | 1,059 | 1,795 | 0,933 | 91,7% |
| C6 | 2,135 | 5,326 | 2,263 | 75,0% |

C3, C4 và C6 trượt NEES. C5 cũng vượt biên độ phủ 5 điểm phần trăm. **Không có mô hình nào đạt trên mọi camera**. Dùng thang kỹ thuật độc lập trong đồ thị, ghi rõ đây là trọng số. Không dùng độ tin cậy chưa kiểm chuẩn để xác định khách vào một vùng kệ.

D03 tách phiếu ở mọi góc khỏi phiếu còn sau lọc theo phản biện R03. Các số liệu khác khớp D01/D02. [Mã](../../../scripts/core2/diagnostics.py) · [D03 và các bảng vùng](../../../.cache/core2-20261222-0313/D03/seal.json) · [Giao thức](PROTOCOL.md).

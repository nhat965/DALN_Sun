# Ba nghiên cứu trọng tâm · 14/12/2026
Đã đọc chọn lọc toàn văn và đối chiếu DOI qua Crossref. Chưa tái lập huấn luyện hoặc kiểm tra checkpoint. Xem [BibTeX](PAPER_LIBRARY.bib). Các số sau do tác giả báo cáo.

## Hou, Zheng và Gould · MVDet
[PDF v2](https://arxiv.org/pdf/2007.07247v2), mục 3–4, bảng 1–3 và kết luận. SHA-256 868e056aa16ae3e3be5bf402c9bf1d62f4546d8283bbe4e582002b8691b0dd3d. [Mã](https://github.com/hou-yz/MVDet/tree/8b4792f899a3b8522b0cdcf2d8a06797838969ec) thiếu giấy phép rõ ràng.

Khi một góc bị che, ghép sau khi rút gọn ảnh thành hộp có thể mất ngữ cảnh. ResNet18 trích đặc trưng mỗi ảnh. Với điểm sàn (X,Y,0), ánh xạ ảnh tỉ lệ K × (r₁X + r₂Y + t). Lấy mẫu đặc trưng, ghép kênh rồi tích chập giãn 1/2/4 để dự đoán bản đồ vị trí. Học hồi quy bản đồ sàn có giám sát phụ theo góc. Chưa đối chiếu hệ số loss với mã.

Wildtrack thật 7 góc và MultiviewX tổng hợp 6 góc có 400 khung mỗi tập, 2 Hz, chia 90/10 theo thời gian cùng cảnh. Ngưỡng khớp 0,5 m. Bảng 3, tr.11, MODA khi chiếu kết quả, bỏ tích chập rộng và dùng đầy đủ đạt 68,2 / 76,9 / 88,2 trên Wildtrack và 73,2 / 77,2 / 83,9 trên MultiviewX. Precision Wildtrack tăng 84,5 lên 94,7 trong khi recall tăng 93,5 lên 93,6. Chưa tách riêng lỗi trùng. Hai RTX 2080 Ti, 10 epoch, batch 1.

Kế thừa ý tưởng kiểm tra hỗ trợ không gian giữa các góc. M2 thiếu thang mét và căn thời gian đã xác nhận. Thử trên điểm chiếu sẽ không tái tạo mô hình đặc trưng. Không suy ra độ bền ID hay hiệu quả ở cửa hàng mới.

## Zhang và cộng sự · ByteTrack
[PDF v3](https://arxiv.org/pdf/2110.06864v3), thuật toán 1, mục 4.1–2, bảng 1–2 và phụ lục A. SHA-256 772e647095359c8f0db537b04dd41c48e77c17edf83a6d17f7e22dadac0261ad. [Mã MIT](https://github.com/FoundationVision/ByteTrack/tree/d1bf0191adff59bc8fcfeaa0b33d3d1642552a99). Quyền trọng số xét riêng.

Kalman dự đoán hộp. Ghép điểm cao trước rồi dùng chi phí 1−IoU cho hộp yếu với vệt còn lại. Chỉ hộp mạnh mở vệt, giữ trạng thái mất đến 30 khung trong cấu hình tham khảo. Đầu ra là vệt hoạt động. Bước liên kết không có loss huấn luyện riêng. Detector YOLOX-X dùng 8 V100 khoảng 12 giờ, đo FP16 một GPU batch 1. Chưa xác minh đủ hỗn hợp dữ liệu huấn luyện cho từng checkpoint.

Validation MOT17 dùng nửa sau chuỗi train. Bảng 2, SORT sang BYTE tăng MOTA 74,6 lên 76,6 và IDF1 76,9 lên 79,3, giảm đổi ID 291 xuống 159, FPS 30,1 xuống 29,6. BDD100K lại tăng đổi ID từ 10.067 lên 27.902 dù mMOTA tăng 30,9 lên 39,4. MOT17 cho hộp toàn thân vượt ảnh còn MOT20 cắt biên. Vì vậy cần tách quy ước nhãn, lỗi che khuất và chi phí. Giữ đối chứng NumPy hiện tại. Chỉ so sánh lượt ghép yếu trên phiên mới có GT liên kết và lượt qua vạch, tránh lặp thí nghiệm cũ.

## Luiten và cộng sự · HOTA
[PDF v2](https://arxiv.org/pdf/2009.07736v2), tr.7–11, 23–25. SHA-256 6a02694d57f02c98cfe69e8b6501e62397b04685972c7a5382bbdee5ca5043ba. Đây là phép đánh giá từ quỹ đạo dự đoán và tham chiếu, không có loss, checkpoint hoặc huấn luyện.

Với 19 ngưỡng từ 0,05 đến 0,95, DetA = TP/(TP+FP+FN), AssA là trung bình trên TP của TPA/(TPA+FPA+FNA) theo cặp ID toàn chuỗi. HOTA lấy trung bình căn bậc hai của tích hai thành phần ở từng ngưỡng. Hình 4 phân tích tính đơn điệu so với F1, MODA và biến thể bỏ FP/FN. Hình 16 trên MOT17 cho R² với DetA/AssA lần lượt 0,96/0,46 với MOTA, 0,58/0,97 với IDF1 và 0,67/0,94 với HOTA. Hình 18 có 230 người, 2.075 so sánh, 36 đoạn 6 giây. Tỷ lệ đồng thuận 61,6% so MOTA và 72% so IDF1 giới hạn ở trường hợp hai chỉ số bất đồng mạnh, loại phiếu hòa.

[Mã TrackEval](https://github.com/JonathonLuiten/TrackEval/blob/12c8791b303e0a0b50f753af204249e622d0281a/trackeval/metrics/hota.py#L45-L130) dùng hai lượt và ma trận liên kết ID, ghép Hungarian một lần mỗi khung rồi lọc từng ngưỡng, khác thứ tự ưu tiên công thức 15. Cần khóa phiên bản, chính sách bỏ qua và kiểm tra trường hợp đổi ID tổng hợp. M2 chỉ có nhãn sàn thưa nên chưa dùng HOTA chuẩn hộp ảnh. Chưa đo chi phí trên máy này.

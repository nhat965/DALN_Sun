# Cơ sở khoa học và quyết định kiến trúc

Các mã TL dẫn tới [nhật ký nguồn](RESEARCH_LOG.md) có liên kết gốc, phiên bản và quyền tích hợp. Ký hiệu O là can thiệp bằng tham chiếu, K hoặc G là nhánh dự đoán, D là chẩn đoán sau khóa. Các kết quả công bố dưới đây thuộc bộ dữ liệu của tác giả. Chỉ các [bảng đo ở dự án](EXPERIMENT_RESULTS.csv) mới dùng để quyết định tại SmartStore.

## Những phát hiện làm thay đổi ưu tiên

1. Dữ liệu nhiều người sát nhau có thể tạo hai điểm chiếu gần nhưng hai phiếu hộp khác nhau suốt hàng chục khung. Khoảng cách ngắn không đủ làm quan hệ danh tính. Dùng phân hoạch ràng buộc toàn cặp, kiểm nguồn chống nhập nhầm và cho phép giữ giả thuyết chưa rõ.
2. Một đoạn mất mã dài làm mất nhiều IDTP dù chỉ có một lần chuyển. Ngược lại, gán sai ổn định có thể hạ số lần đổi. Cần tối ưu cả trên toàn đường và tại các cửa sổ theo dõi. Phải báo mốc nhầm, thiếu, không khớp và tác động theo người.
3. Hiệu chỉnh vị trí có thể hạ sai số điểm nhưng phá cấu trúc nhóm đã học. Thực nghiệm nhân tố riêng cho điểm cạnh, support và tâm có giá trị hơn việc chỉ chạy toàn hệ thống sau khi thay cả ba.
4. Site03 thiếu kích thước kiểm độc lập. Xem hình học như bằng chứng có độ bất định, không loại bằng quy tắc tường hay kệ chưa chứng thực. Chưa thể định vị một khách Retail trên bản đồ Site03.

## Bằng chứng từ các công trình

| Phương pháp | Phép đo do tác giả công bố | Ý nghĩa đối với thiết kế |
|---|---|---|
| ByteTrack TL09, BoT-SORT TL16 | MOT17 test, MOTA / IDF1 / HOTA tương ứng 80,3 / 77,3 / 63,1 và 80,5 / 80,2 / 65,0 | Bộ bám và thiết lập detector có thể khác. Giữ ByteTrack đang có làm mốc, tách kiểm hộp thấp điểm và dự đoán. |
| OC-SORT TL26, Deep OC-SORT TL42 | OC-SORT báo hơn 700 FPS trên CPU với detection có sẵn. Deep OC-SORT báo MOT17 HOTA 64,9, MOTA 79,4, IDF1 80,6. | Đối chiếu tái kích hoạt bằng quan sát, không suy tốc độ camera từ tốc độ khi đã có hộp. |
| Kim và cs. TL50 | MOT 2015, MHT 29,2 MOTA, 476 IDS. MHT-DAM 32,4 MOTA, 435 IDS, 0,7 Hz. | Đo số giả thuyết giữ lại, mức trễ và rủi ro nhiễm lịch sử. Không đưa thư viện ngoại hình vào lượt này. |
| LMGP TL01 | WILDTRACK, IDF1 98,2, MOTA 97,1 và 12 IDS. Bỏ cạnh xa còn 96,4 IDF1 và 41 IDS theo bảng loại thành phần. | So trực tiếp phép thêm cạnh xa trên cùng đồ thị và dữ liệu tại máy. |
| ReST TL02 | WILDTRACK bảng 1, IDF1 85,7, MOTA 81,6 | Tách liên kết đồng thời với liên kết thời gian. Không xếp hạng trực tiếp với LMGP khi chưa khớp đối tượng chấm và giao thức. |
| Lif_T TL32 | MOT17, 60,5 MOTA và 65,6 IDF1 ở bảng trang 9 | Phân biệt ràng buộc đường không giao đỉnh với điểm ưu tiên giữa hai đoạn ở xa. |
| MVTrajecter TL22 | GMVD, mỗi mô hình dùng detector riêng, IDF1 77,2 và MOTA 78,1 ở bảng 1 | Lịch sử chuyển động nhiều mốc có ích khi bàn giao, phải khóa detector cho phép so sánh ở đây. |
| Phủ xác suất TL40 | MODA cho WILDTRACK 93,6 và MultiviewX 97,3 ở bảng 1 | Đây là phát hiện đa góc. Không suy được liên tục danh tính. |
| WILDTRACK TL41 | DeepOcclusion và KSP ở bảng 2, IDF1 73,2 và MOTA 69,6 | Chỉ xét như tập ngoài khi đủ quyền và xác minh lịch sử dùng. Đồng hồ nhãn 2 Hz khác Retail. |
| SegFormer TL20 | ADE20K, mức mIoU 51,8% của cấu hình lớn trong bài | Nhãn kệ và lối đi tại Site03 cần đối chiếu vùng thủ công. |
| VGGT TL15 | Bảng 1 dùng 10 ảnh ngẫu nhiên, AUC@30 85,3 / 88,2 trên RealEstate10K / CO3Dv2, khoảng 0,2 s trên H100. Thêm BA đạt 93,5 / 91,8 và khoảng 1,8 s. | Sai số pose tương đối khác sai số chiều dài theo mét. Chưa thay số đo bằng thời lượng trên GPU khác. |

Không lấy các mức này làm chỉ tiêu nghiệm thu số học trên tập Retail. TL04 mô tả dữ liệu nhiều camera và cách tạo tham chiếu. TL08 và TL27 làm rõ vai trò liên kết danh tính tách khỏi phát hiện. Tham chiếu sàn của phép chấm này không đủ xác nhận HOTA chuẩn cho detector hoặc tracker đơn camera. Không xuất IDF1 chuẩn cho bài toán ghép sàn 0,5 m.

## Lựa chọn cho tracking

Các chi phí là cấp độ thuật toán dự kiến. n là số quan sát trong khung, b là số khối đoạn, e là số cạnh hợp lệ, d là chiều đặc trưng, w là độ dài cửa sổ. Đo thời gian thực tế trong CSV với phạm vi từng nhánh. Không suy ra năng lực phục vụ từ độ phức tạp lý thuyết.

| Thiết kế và cơ sở toán | Điều kiện, rủi ro khi chuyển cửa hàng | Chi phí, quyền, khả năng và kiểm chứng |
|---|---|---|
| Ghép hai lượt ByteTrack TL09 và lọc Kalman | Dự báo tuyến tính rồi ghép IoU hộp mạnh, xét tiếp hộp yếu với quỹ đạo còn lại. Hữu ích khi chân bị khuất. Hộp yếu trên người lân cận có thể làm đổi chủ. | Tiền xử lý theo số hộp, gán đặc O(n³) thời gian và O(n²) bộ nhớ. CPU sau detector, MIT cho kho tham khảo. Kiểm D25–D27 và E01R với hộp chỉ dự đoán bị loại. |
| OC-SORT, BoT-SORT, Deep OC-SORT TL16, TL26, TL42 | Dựa vào chuyển động theo quan sát và tái cập nhật khi thấy lại, hoặc bù chuyển động camera. Camera cố định không tự cần bù chuyển động. Nhiều người cắt nhau làm hướng kém tin cậy. | Bộ nhớ O(nw) cộng ma trận gán, ngoại hình cần thêm suy luận. Kho tham khảo MIT. Kiểm từng góc bằng dữ liệu có hộp, so tái kích hoạt, số nối sai và độ trễ trước thay local. |
| DeepSORT TL34, OSNet, FastReID, StrongSORT TL28 | Khoảng cách cosine và thư viện mẫu tốt có thể nối sau che khuất dài. Chỉ cập nhật khi danh tính rõ, không tự đồng nhất áo giống nhau. | O(n²d) so khớp và chi phí backbone. Cần quyền dữ liệu, kiểm nguồn trọng số và ngân sách GPU. OSNet MIT, FastReID Apache 2.0, StrongSORT GPL-3.0 ở các bản đã nêu. Chưa bật trên người thật. Kiểm bằng trường hợp mơ hồ mô phỏng, cấm liên kết xuyên phiên. |
| Gán tuyến tính và gán Kalman | Một hàng một cột, cột riêng cho không ghép. Chi phí động học hợp lý khi chuyển động ngắn. Gán hai phía riêng cho từng cặp camera có thể tạo chu kỳ mâu thuẫn. | SciPy BSD-3-Clause, CPU. O(n³) khi đặc. Kiểm nguồn cùng camera, giao cắt, điểm hòa, một đối một và dữ liệu trống. K01R là đối chứng nhân quả. |
| Phân hoạch ràng buộc, multicut, ILP TL01, TL11 | Chọn cạnh theo tổng lợi ích, bắt buộc tương thích toàn bộ cặp trong nhóm. Nếu AC bị cấm thì AB và BC không đồng thời được giữ. Điểm sai vẫn có thể tạo clique lẫn. | Liệt kê clique và phân hoạch có thể tăng theo hàm mũ trong thành phần dày. Phân rã, giới hạn bộ giải, báo lần quay về an toàn. G01, K03, K04 và O11 kiểm TP/FP theo cặp, nguồn và nhóm. Không nhập mã LMGP chưa rõ quyền. |
| Min-cost flow và đường không chung đỉnh TL03, TL29, TL32 | Chi phí nối, dừng và khởi tạo trên đồ thị thời gian. Bản không cạnh xa rút về ghép hai phía nếu giữ mọi khối. Điểm cộng dồn có thể ưu tiên quá nhiều cầu yếu. | Bộ nhớ O(b+e) dạng thưa. Luồng thường đa thức, quan hệ xa hoặc điều kiện đồng thời có thể cần phân nhánh. O05–08 và O12–13 chấm cận. K07 và K19 thử phiên bản tự viết CPU. |
| MHT và JPDA TL48–50 | MHT giữ nhánh cạnh tranh, JPDA lấy biên theo các phép gán hợp lệ. Cần mô hình clutter, xác suất phát hiện và sai số đáng tin cậy. Lấy trung bình qua hai người sát nhau có thể làm hai vệt hội tụ. | Số giả thuyết tăng tổ hợp. Cần giới hạn cửa sổ, ghi độ trễ, không gọi nhánh chờ cả phiên là online. K19R kiểm loại cạnh khi còn nghiệm ngang điểm. Chưa cài đầy đủ MHT hay JPDA. |
| Đồ thị nhân tử, Bayesian, Mahalanobis | Phần dư nhân nghịch đảo hiệp phương sai, truyền sai số qua Jacobian. Lệch hiệu chuẩn chung làm các nguồn tương quan. Mô hình hiện chưa qua kiểm thích ứng NEES. | Tính điểm 2D hằng số mỗi cặp, tối ưu đồ thị tùy độ thưa. Kiểm độ phủ ellipse, phân vị, ngoại lệ và sai số theo camera. Hạn chế ở điểm phụ khi chưa kiểm chuẩn. |
| Học cạnh, GNN, attention TL02, TL12, TL21–24, TL35 | Gửi thông điệp giữa nguồn và thời điểm. Cần nhãn phân hoạch và nhiều recording độc lập. Cạnh gần nhau sau chiếu có thể thuộc hai người. | O(ed) cho khối truyền thông điệp đơn giản, attention đặc O(n²d) chưa tính backbone. K03 và K20 kiểm mô hình tuyến tính trước. ReST MIT, GMT Apache 2.0 theo API. Hoãn học sâu với VRAM 4 GB và thiếu validation. |
| Xếp hạng và hiệu chuẩn TL31, TL43–44, TL51–52 | Logistic theo cạnh, có cơ chế từ chối. Điểm trung bình đúng toàn tập vẫn có thể sai nặng ở các cặp vừa được chọn. | O(ed) sau trích đặc trưng, học CPU. K06, K18, K20. Phải báo xác suất có phiếu, ECE, Brier, log loss, thay đổi thực ở quỹ đạo và tập sau chọn. |
| Hợp nhất mặt bằng TL25, TL37, TL40 | Chiếu tia xuống nhiều độ cao hoặc hợp nhất trên BEV. Cần hiệu chuẩn và trục đúng từng cửa hàng. Tường, kệ và hộp cắt mép gây ngoại lệ. | Tài nguyên tỷ lệ số ô nhân số góc và tầng cao. Kiểm D01–D17, P01–P02, K16R–K17R. Chưa dùng học khối đặc nhiều chiều, kiểm phép chiếu và tâm robust trước. |
| Mô hình chuyển camera và tối ưu ngoại tuyến TL22, TL32, TL33 | Cạnh chuyển tiếp dùng vùng quan sát và thời gian đi khả thi. Cần thời gian đồng bộ độc lập, bản đồ có tỷ lệ và đường đi thực. | Đồ thị thưa trên đoạn, chi phí theo cửa sổ và số ứng viên. Không nhập topology của Retail vào Site03. Kiểm theo phiên, camera lỗi và vùng phủ trước học chuyển tiếp. |

## Quyết định cho 15–20 ảnh ShopMap

| Hướng | Đại lượng được suy ra và giả định | Rủi ro, tài nguyên và kiểm nghiệm |
|---|---|---|
| SfM, MVS, COLMAP và PyCOLMAP TL10 | Ghép đặc trưng, ước lượng ma trận cơ bản hoặc thiết yếu với RANSAC, tam giác hóa, tối ưu sai số chiếu lại nhiều góc. MVS chỉ đáng tin khi có đủ thị sai. | Với N ảnh, tối đa N(N−1)/2 cặp trước rút gọn. BA dùng cấu trúc thưa, bước dựng dày phụ thuộc số pixel và giả thuyết độ sâu. Kệ lặp, mặt bóng và khách di chuyển dễ cho điểm giả. Đo tỷ lệ đăng ký và sai số trên cặp giữ riêng. BSD cho kho được ghim, cần kiểm phụ thuộc. |
| DUSt3R, MASt3R, VGGT TL14–15 | Điểm ảnh thành pointmap, ghép hình học hoặc hồi quy pose đa góc. Chú ý toàn cục có thể tăng theo bình phương số token. Thiếu chiều dài chuẩn còn tự do tỷ lệ. | GPU 4 GB hạn chế đồng thời ảnh độ phân giải cao. Dùng lại đầu ra VGGT-Height hiện có qua adapter. DUSt3R và MASt3R CC BY-NC-SA 4.0, VGGT có điều khoản riêng. Chưa dùng mô hình mới để suy diễn. So pose, sai số vòng, sai số mốc thật và vùng chưa phủ trước khi chọn backend. |
| Depth Anything V2 và độ sâu một ảnh | Dùng quan hệ gần xa để phát hiện bất nhất, không tự chọn tỷ lệ thực. Dự đoán đơn ảnh có thể mâu thuẫn qua hai góc. | Theo số ảnh nhân chi phí backbone. Small Apache 2.0, các bản lớn theo điều khoản phi thương mại đã ghi. Đòi kiểm sâu trên điểm độc lập, cùng một đoạn thước ở nhiều hướng. |
| SegFormer, SAM 2 và đám mây điểm ngữ nghĩa TL20 | Mặt nạ phân lớp và tách đối tượng phải được đối chiếu khi chiếu ngược vào 3D. Phiếu lặp từ cùng góc không tăng được độ độc lập. | Chi phí mặt nạ theo độ phân giải, bộ nhớ theo số điểm. Điều khoản NVIDIA cho SegFormer, Apache 2.0 cho kho SAM 2. Không có nhãn độc lập để tính IoU. Tách đồ minh họa khỏi vật cản đã thấy. |
| Open3D, đăng ký đám mây, RANSAC và căn mặt sàn TL13 | Mặt phẳng có pháp tuyến gần trục đứng cần hướng chuẩn. Tinh chỉnh ICP yêu cầu khoảng chồng và khởi tạo tốt. Căn tương tự XY bằng SVD chỉ kiểm một mô hình tỷ lệ chung. | Dò láng giềng qua cây thường O(p log p) với p điểm. Đối chiếu sai số theo khu vực và mốc không tham gia fit. Không ép mọi tường thẳng góc theo giả thiết Manhattan. Kho Open3D MIT. |
| Lưới chiếm chỗ và đề xuất góc mới TL18–19 | Phân biệt bằng chứng thực sự có tia quan sát, vùng thiếu hỗ trợ, vùng nội suy và chưa thấy. Chọn góc theo phần phủ tăng thêm trên vùng có thể tiếp cận. | Bộ nhớ tỷ lệ số ô, công dò theo số góc ứng viên và tia. Kiểm bỏ một góc, độ nhạy ô lưới và lợi ích ảnh mới trên cảnh có đáp án. Không suy vùng đi được chỉ từ lỗ trống của đám mây. |
| NeRF và Gaussian Splatting | Tối ưu hiển thị ảnh từ góc mới. Sai số quang học thấp không bảo đảm đúng tỷ lệ, mặt sàn hoặc kệ. | Thường cần tối ưu theo cảnh và nhiều tài nguyên. Kho Gaussian Splatting tham khảo có hạn chế phi thương mại. Chưa đăng ký huấn luyện. Chỉ cân nhắc hiển thị sau kiểm mốc vật lý và quyền sử dụng. |

Thứ tự ưu tiên thực tế là bảo toàn nguồn, chẩn đoán sai lệch, chấm gán có điều kiện và đo độ liên tục, sau đó mới dùng ràng buộc mặt bằng. Ảnh phù hợp cần độ chồng, điểm tĩnh trải theo cả hai phương và một số vật chuẩn. Mốc 15–20 ảnh là mục tiêu thu nhận, chưa có bảo đảm dựng được mọi cửa hàng. Xem [kiểm bản đồ](SHOPMAP_CORE_2_REPORT.md) và [quy trình thực địa](SHOPMAP_CALIBRATION_GUIDE.md).

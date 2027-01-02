# SmartStore Spatial Intelligence & Physical Digital Twin v1

**Báo cáo ngày 02/01/2027 · RESEARCH_ONLY · Kiểm chứng vật lý chưa thực hiện**

[Chạy ứng dụng và 9 tình huống demo](demo_guide.md) · [Kiến trúc](architecture_decisions.md) · [Bằng chứng kiểm thử](test_evidence.json) · [Bàn giao](teammate_handoff.md)

**Kết luận cho người vận hành.** Có thể chọn kệ trên bản đồ 2D/3D, xem SKU, số dư cửa hàng, bằng chứng, cảnh báo, việc cần kiểm tra và thử phương án khác. Luồng này dùng R12 tổng hợp. Với ảnh thật, có thể xem mặt tủ, đối chiếu góc camera, nhận biết vùng thiếu bằng chứng và xem ước lượng số điểm ảnh. Chưa có cửa hàng vật lý được xác minh từ ảnh đến sổ và quyết định.

**Kết luận về ShopMap.** Đã dựng được cấu trúc thưa ở một số đoạn quay và mô hình tương đối mặt trước một tủ ở Site03 nhờ mốc thủ công. Chưa có bằng chứng cho khả năng tự dựng mặt bằng hoàn chỉnh, đúng tỷ lệ từ 15–20 ảnh bất kỳ. Đoạn kiểm tra riêng ở Tokyo không có cặp khởi tạo đạt điều kiện. Số cửa hàng có bản vẽ đầy đủ đối chiếu độc lập là **0**.

## A. Chạy lại được từ mã công bố

Ở nền #19, ba nhóm kiểm thử ShopMap dừng ngay khi import. Tám tệp còn thiếu có dấu vết trong checkout Windows chưa theo dõi, không xác định được quyền công bố. Đã **viết mới tám tệp tương thích** gồm sáu mô-đun `example`, `index`, `geometry`, `spatial`, `mot`, `viewer`, một CLI và một tệp kiểm thử. Không đưa mã chưa công bố của đồng đội lên nhánh. [Đồ thị phụ thuộc, nguồn và invariant](shopmap_dependency_audit.md).

**VERIFIED** trên checkout sạch Windows ở `7608c57` với hai gốc dữ liệu bên ngoài không khả dụng. Build cho cùng mã băm bundle `bbbd31605c12…`. Chrome giữ lựa chọn kệ thiết yếu khi chuyển 2D → 3D → 2D, mở được mô hình tủ Site03 cả hai chế độ và xem được kết quả video. Ảnh gốc và chỉ mục cục bộ thiếu được báo rõ. GitHub Actions kiểm tra thêm trên Ubuntu. Chưa thử cài đặt trên một máy Windows vật lý thứ hai.

## B. Ảnh thật và chất lượng tái dựng

| Nguồn và phạm vi | Số lượng sử dụng | Có thể kết luận |
|---|---|---|
| Perceive Site03, `007_site03_sparse_tracks`, CC BY-NC 4.0 | 264 ảnh đã chỉnh hình khác nhau theo băm, 163 ảnh mắt chính và 101 ảnh phụ ở 31 chỉ số khung. Bao gồm ảnh phụ chỉ giải mã để kiểm tra. | Sáu góc cố định, kiểm tra được độ nhất quán trên ảnh. Không có bản đo sàn chuẩn. |
| MMPTRACK Retail 0, chỉ nghiên cứu cục bộ theo quyền đã lưu | 42 ảnh từ 6 camera tại 7 mốc. 4 mốc xây dựng và 3 mốc đối chiếu. | Chỉ số hình học tổng hợp. Không đọc nhãn hành trình, không xuất ảnh hoặc gắn SKU. |
| 3 video công khai, 6 đoạn riêng | 120 ảnh chính, 114 khung giữa giải mã làm đối chứng, trong đó 18 vị trí giữa mỗi đoạn làm hạt giống cho phép kiểm ba ảnh. | Bốn đoạn có nghiệm thưa, hai đoạn không đủ điều kiện. Không suy số cửa hàng từ số đoạn. |
| AgriShelf v4, CC BY 4.0 | 2.318 cặp ảnh–nhãn hợp lệ, 2.316 nội dung RGB phân biệt. | Đếm điểm ảnh ở phạm vi nghiên cứu. Không có ROI ngăn đạt điều kiện gắn sổ. |

Số Site03 là hợp không lặp theo camera, khung, mắt và SHA-256 trong [kiểm tra raster](raster_audit.json), [kiểm tra tư thế bổ sung](walk_site03.json) và [mặt tủ](display_review.json). Các thí nghiệm sử dụng lại ảnh không làm tăng số này. Không cộng ảnh đôi, ảnh lặp theo thời gian hoặc nhãn điểm thành số góc độc lập.

**IMPLEMENTED và EXECUTED.** Đầu vào là manifest có SHA-256 hoặc bộ mẫu được kiểm. Trình đọc giới hạn 32 ảnh, 32 MiB và 32 triệu pixel mỗi ảnh, chuẩn hóa chiều EXIF, kiểm ảnh trùng, độ nét, phơi sáng, kết cấu và vùng hợp lệ. Với chuỗi có thứ tự, dùng tối đa 20 ảnh. Tùy nguồn, thử SIFT, ORB, AKAZE, RootSIFT, khớp hai chiều, kiểm tỷ lệ, F/E/H với RANSAC, độ sâu dương, thị sai, PnP, tam giác hóa và tối ưu bó. Dùng `ESTIMATED_INTRINSICS` khi phải ước lượng nội tham. Kết quả gồm chẩn đoán, các camera đăng ký được, điểm thưa và bản xem JSON, SVG, glTF nếu đủ điều kiện. Giao diện có thể đọc cặp tệp và ảnh cục bộ, kiểm pin, thử vùng mặt kệ và ghi chú. Không có bộ phân loại tự nhận dạng mọi tường, quầy, lối đi hay sản phẩm.

### Đếm thêm ảnh tại góc cố định có giúp ích?

Chọn theo thứ tự khung 45, 89, 255, 400 rồi theo manifest camera. Tập chính có 24 ảnh. Nhánh sâu dùng 24 ảnh mắt phụ cùng chỉ số. Mỗi hàng dùng tiền tố đã định trước của cùng dãy. Ô dưới đây thuộc cửa sổ tính toán 11.700 ô, chưa có đường biên cửa hàng được xác minh.

| Ảnh chính | Góc phân biệt | Camera ghép bằng mỗi baseline SIFT, ORB, AKAZE | Ô có thông tin sâu | Ô gần mặt sàn được nhiều góc hỗ trợ | Độ nghiêng mặt khớp |
|---:|---:|---:|---:|---:|---:|
| 5 | 5 | 2 | 7.244 | 9 | 1,061° |
| 10 | 6 | 2 | 8.253 | 11 | 0,984° |
| 15 | 6 | 2 | 8.563 | 27 | 0,922° |
| 20 | 6 | 2 | 8.715 | 47 | 0,795° |
| 24 | 6 | 2 | 8.778 | 67 | 0,852° |

Ở 24 ảnh, sai số chiếu lại trung vị/P95 trên điểm đã khớp của SIFT là 0,156/0,638 px, ORB 0,268/0,894 px, AKAZE 0,351/0,796 px. Cả ba chỉ đăng ký 2/6 góc. Ảnh lặp từ cùng vị trí giúp có thêm độ sâu quan sát được nhưng không tạo thêm khoảng cách giữa camera. [Thí nghiệm tiền tố](reconstruction_results.json) · [Độ phủ](camera_registration_metrics.json) · [Chất lượng hình học](geometry_quality.json).

### Phương pháp thay thế và thất bại

- **Ảnh đơn.** Đa khởi tạo affine RootSIFT trên sáu ảnh khung 45 đăng ký 3/6 với K ước lượng và 4/6 với K đã chỉnh. Ở nhánh thứ hai có 50/92 điểm kiểm tách biệt đạt điều kiện trên các cặp đánh giá được. 45/56 đến từ riêng C2–C4. Toàn bộ tập điểm có 181 vị trí. Không dùng số cặp khớp làm chứng nhận pose. [Kết quả](image_only.json).
- **Stereo.** Cụm lớn nhất nối 5/6 camera, C1 cô lập. Trên mẫu kiểm bổ sung, cây affine có 89/161 so với 16/161 của tham chiếu. Tinh chỉnh trọng số giảm xuống 62/161 dù tối ưu hội tụ. Giữ kết quả trước tinh chỉnh cho đánh giá này. [Đối chiếu cuối](rig_consensus.json) thay thế kết luận từ [chạy ban đầu](rig_registration.json) và [lần tinh chỉnh](rig_refinement.json). Giữ nguyên cả các chẩn đoán cũ.
- **Di chuyển.** Trên 5 đoạn chẩn đoán, khớp lại ảnh còn thiếu bằng PnP trên bản dựng cố định cho 10.165/47.938 phép kiểm tách biệt trong 3 px. Ở Tokyo `endcap` tăng từ 2.993 lên 6.457/9.820, đạt 18 ảnh dựng và 2 ảnh đăng ký thêm. Sai lệch trung vị/P90/P95 trên 7.281 phép kiểm tính được là 0,650/3,211/4,635 px. Các đoạn `shelves`, `chiller`, `ceiling`, `bins` lần lượt có 3.615/6.606, 84/6.553, 9/221, 0/24.738. Đoạn `later-check` giữ riêng cho 0/17.048 do thiếu baseline. Các vị trí không giải được vẫn ở mẫu số. Chưa có sàn được đo ở các đoạn này.
- **Mặt kệ.** Ở C2/C4, mặt phẳng stereo chỉ tăng từ 111 lên 112 điểm hỗ trợ trong 247 cặp. Trên tám mốc ở đầu kệ Tokyo, mặt phẳng có hướng dẫn cải thiện từ 1/8 lên 4/8 trong 3 px. Kiểm tra đường kẻ ở lối đi xiên không cho cùng xu hướng. Chưa chọn một công thức chung cho mọi kệ.

[Video và giấy phép](../../../configs/research/spatial-public-motion-v1.json) · [Baseline](motion_results.json) · [Đối chiếu](motion_diagnostic.json) · [Đoạn giữ riêng](motion_confirmation.json) · [Mẫu 3D](motion_review.json) · [Mặt kệ](shelf_surface.json) · [Khớp vùng](optical_panels.json). Video Tokyo của Arkascha được ghi CC BY 3.0 trên Commons, trạng thái rà soát chuyển nguồn còn chờ xác nhận. Chỉ dùng cục bộ cho nghiên cứu. Hai video khác do Salvadormello30 phát hành theo CC0 và USDA Multimedia, Lance Cheung theo PD-USGov-USDA. Không phân phối bản quay nguồn.

## C. Kết quả đếm trên AgriShelf

Dùng [AgriShelf v4, Jano, Kharbeche và Hamila, 2025](https://doi.org/10.17632/s3vc2552sf.4). Tất cả **2.318 cặp và 21.383 điểm** đã qua phân tích. Có 136 nhãn không đạt, trong đó 85 lặp và 36 thiếu ảnh. Ảnh 128 × 128, 7 nhóm sản phẩm và hai thiết bị. Mỗi ảnh hợp lệ có 1–72 điểm, trung vị 4, P95 là 38. Mỗi điểm biểu diễn tâm đối tượng được chú thích. Tên nhóm từ nguồn không xác lập mã SKU. Không có khung bao, mặt nạ, chuỗi cùng kệ đã xác minh hay nhãn ngăn trống đủ điều kiện.

Từ ảnh gốc, gom trùng chính xác và gần trùng thành 504 thành phần. Loại bốn mẫu thuộc hai nội dung RGB có chú thích hoặc phân loại không nhất quán, còn 2.314 ảnh cho benchmark. Nhãn và ảnh vẽ dấu chỉ dùng để đối chiếu. Đặc trưng dự báo không có nhãn, tên thiết bị hay tên nhóm. Các phép thử độc lập về cách chia tập được báo riêng.

| Cách đánh giá | Phương pháp | MAE điểm/ảnh | RMSE | Sai lệch có dấu | MAPE trên ảnh dương |
|---|---|---:|---:|---:|---:|
| Giữ riêng thiết bị | Trung vị tập học | 28,506 | 29,314 | +19,606 | 974,44% |
| Giữ riêng thiết bị | Ridge từ pixel | 7,113 | 12,486 | −7,020 | 87,66% |
| Giữ riêng thiết bị | Extra Trees từ pixel | 14,891 | 16,415 | +8,701 | 512,89% |
| Giữ riêng từng nhóm hàng | Trung vị tập học | 7,082 | 12,905 | −3,196 | 130,03% |
| Giữ riêng từng nhóm hàng | Ridge từ pixel | 3,587 | 5,422 | −0,802 | 62,65% |
| Giữ riêng từng nhóm hàng | Extra Trees từ pixel | 3,260 | 6,140 | −0,559 | 39,12% |
| Giữ riêng từng nhóm hàng | Extra Trees đa tỷ lệ | 3,082 | 5,608 | −0,591 | 37,80% |

Với từng nhóm hàng giữ riêng, loại cả các ảnh huấn luyện thuộc cùng nhóm gần trùng với ảnh kiểm tra. Mô hình đa tỷ lệ giảm MAE khoảng 4 điểm so với trung vị, khoảng bootstrap 95% cho chênh lệch từ −5,53 tới −3,31 theo nhóm ảnh và cách chia đã cố định. MAE theo thiết bị trong phép thử này là 2,10 trên IntelSense và 8,86 trên Smartphone. Không lấy 3,082 làm sai số kỳ vọng khi đổi cửa hàng hoặc đổi thiết bị. Chưa có căn cứ đánh giá phát hiện kệ trống, AP hay số dư. Không triển khai mô hình vào runtime.

[Kết quả ảnh và đổi thiết bị](shelf_intelligence_results.json) · [Đổi nhóm hàng](shelf_category_transfer.json). Có chi tiết sai số theo nhóm và mật độ, thời gian xử lý, bộ nhớ và kích thước mô hình.

## D. Camera, độ phủ và độ bất định

**MEASURED, MAP_ONLY.** Với Site03, 10.156/11.700 ô nằm trong trường nhìn hình học. 8.778 ô có đánh giá độ sâu, còn 2.922 ô chưa biết. 15.021/16.607 tia có thông tin sâu gặp vật gần hơn vị trí xét trên sàn. Đây là tỷ lệ theo tia và mô hình độ sâu, không phải tỷ lệ diện tích cửa hàng bị che. Khi bỏ một camera, số ô có đánh giá sâu còn 7.190–8.778 và số ô sàn được nhiều góc hỗ trợ còn 8–64.

Giữ các tâm lắp đặt và chỉnh hướng cho kết quả 80/153 so với 27/153 của tham chiếu trên bốn thời điểm khác. Cách có điều chuẩn lên 83/153 nhưng không cải thiện đồng đều độ ổn định lưới. Ở lưới điều kiện riêng, trong 160 ô ứng viên chỉ 46 lặp theo thời gian, 19 ổn định dưới nhiễu hướng ±1°, 13 đạt cả hai. Đối chiếu vùng đánh dấu cho 24 ô được hai góc ủng hộ, 11 ô đụng đồ nội thất, 125 ô chưa kết luận. [Tư thế](conditional_pose.json) · [Lưới](floor_evidence.json) · [Vùng bị loại](floor_screen.json).

**Mô hình tủ ba góc.** 25 đường đánh dấu ở C2, C4, C5 trên khung 400 cho 10 ô mặt trước. Sai lệch pháp tuyến của 50 mẫu khớp có trung vị 0,53 px và P95 là 2,65 px. Kiểm chuyển bảy giao điểm C2 → C4 có trung vị 4,25 px, P95 là 9,53 px và chỉ 2/7 trong 3 px. Các giao điểm có chung cấu trúc với đường khớp. Ba mốc thảm ngoài tập khớp đạt 2/3, trung vị 2,49 px. Cả ba chi tiết trên hộp đều vượt 3 px. Dò biên tự động tăng số phép kiểm theo thời gian trong 3 px từ 244 lên 273 trên 378 ở khung 117 và từ 267 lên 294 ở khung 369, nhưng làm giảm số giao điểm gần đạt. Giữ cả hai kết quả.

Bản 2D/3D dùng chiều rộng tủ làm đơn vị, sàn giả định vuông góc qua mép dưới. Trong lưới riêng của tủ có 292 ô đồng thuận, 1.458 ô chỉ một góc, 260 ô mâu thuẫn, 21.990 ô chưa biết. Dịch các đầu mút đánh dấu tối đa 2 px mỗi trục, 32 lần khớp lại cho P95 dịch điểm chiếu 4,67 px. [Chi tiết](display_review.json). Đánh dấu và đánh giá bởi nhóm triển khai, chưa có khảo sát độc lập. IoU mặt bằng, khoảng cách tới biên thật, sai số tỷ lệ, sai số vị trí theo mét, đồng bộ vật lý đều **UNVERIFIED**.

**Retail 0.** Affine đăng ký được 3/6 camera. Trên cặp chung với 82 điểm kiểm, AKAZE có 73, SIFT 71, affine 65 và ORB 53 đạt điều kiện. Hai cặp thêm của affine không có điểm nào đạt trong 15 điểm kiểm tách biệt. Không suy ra ghép đa camera chính xác khi đồ thị có thêm cạnh. [Báo cáo tổng hợp không chứa ảnh](retail0_projection.json). Không chạy fusion, quỹ đạo liên camera hay thay evaluator cũ.

## E–F. Hai luồng sản phẩm

**Ảnh thật.** Nguồn có quyền → kiểm tra chất lượng và camera → đồ thị, điểm 3D, mặt tủ hoặc kết quả pixel → đối chiếu trong cùng ứng dụng. Site03 và video là `MAP_ONLY`. AgriShelf là `UNBOUND`. Tám kiểm tra liên kết ngoài phạm vi, gồm cả pilot trống, đều không tạo placement. Không gán chung cửa hàng dựa vào SKU trùng tên.

**R12.** Hình học tổng hợp → quan sát ngăn → placement theo hiệu lực → Inventory Ledger → đánh giá bằng chứng → quyết định → cảnh báo → hàng đợi → replay và mô phỏng. Giữ `BOUND_SYNTHETIC` và `SIMULATION_ONLY`. Hai camera mô phỏng, ba kệ và ba SKU. Mỗi camera có sáu mốc khớp và hai mốc kiểm. Sai số gần giới hạn số học của mốc tổng hợp chỉ xác minh chiều phép biến đổi.

| Ngày tháng 12/2026 | Trạng thái và việc quản lý cần làm |
|---|---|
| 02 | Gạo thơm `VN-GAO-01` còn 20 trên sổ và hiện diện trong ba placement. Kệ thiết yếu báo trống, kệ trưng bày còn sản phẩm, kệ đặc sản chưa có quan sát. Kiểm tra đúng ngăn và kho. Cả ba số dư ngăn vẫn `null`. |
| 03–04 | Camera mất kết nối rồi ngăn bị che. Giữ dấu vết cũ, đề nghị khôi phục camera hoặc kiểm tra lại. Không kết luận hết hàng. |
| 05–07 | Ánh xạ hết hiệu lực, sổ cũ, hai nguồn kệ trái ngược, rồi sổ bằng 0 nhưng còn nhìn thấy sản phẩm. Kiểm tra vị trí, cập nhật sổ hoặc kiểm kê độc lập theo từng lý do. |
| 08 và 12 | Tín hiệu và placement đến trễ chỉ thay đổi kết quả khi bật hậu kiểm với mốc 09 hoặc 13. |
| 10 và 13 | Chặn ánh xạ sai phiên bản, giữ mâu thuẫn vị trí và mâu thuẫn số dư. Không tự chọn một nguồn hoặc tạo số dư giả. |

Ghi nhận 15 loại kết quả, gồm cả trường hợp không có vấn đề. Phát lại từ đầu và đọc có chỉ mục cho cùng checksum trong 14/14 ngày. Cuối kỳ có 16 việc còn mở, không tự đóng khi có dữ liệu mới. Đây là hàng đợi mô phỏng, chưa có giao việc hoặc ghi ngược POS. [Liên kết](spatial_binding_results.json) · [Xung đột, hàng đợi và hậu kiểm](spatial_conflict_results.json).

**So sánh bố trí.** Có 10 phương án S0–S9 và hai ca va chạm bổ sung. Trên lưới 120 × 80 bước 0,1 đơn vị mô hình, vùng nhìn S0 là 6.764/9.294 ô trống hình học, S4 dời camera còn 5.777, S5 mất camera còn 3.962. S7 chặn vùng làm hai kệ mất khả năng tiếp cận. S8 chuyển giả định 3 đơn vị từ kho lên kệ, số dư cửa hàng vẫn 20, tồn riêng ngăn vẫn chưa biết. Hình học gốc và sổ giữ nguyên. Kết quả chỉ phản ánh hình học, không chứng nhận an toàn, hành vi hay doanh thu. [So sánh](simulation_results.json).

## G. Hiệu năng, độ ổn định và kiểm thử

**MEASURED** tại `7608c57` trên Windows x64, Ryzen 5 6600H, 12 luồng logic, RAM 16.312.721.408 byte, Node 24.16.0, Chrome 126 headless, WebGL 2 qua SwiftShader. Đây là phép đo trên một máy với bộ đệm hệ điều hành còn nguyên.

| Công đoạn | Cỡ mẫu | Trung vị | P95 |
|---|---:|---:|---:|
| HTTP hình học R12 | 100 | 1,26 ms | 1,89 ms |
| HTTP trạng thái theo ngày | 100 | 1,85 ms | 12,92 ms |
| HTTP phát lại | 100 | 0,43 ms | 0,61 ms |
| HTTP mô phỏng | 30 | 1,62 ms | 34,00 ms |
| Phát lại từ đầu trong tiến trình | 32 | 6,92 ms | 14,07 ms |
| Đọc lại có chỉ mục trong tiến trình | 32 | 0,008 ms | 0,015 ms |
| Chọn kệ 2D | 30 | 26,8 ms | 28,1 ms |
| Chọn kệ 3D | 21 | 29,5 ms | 30,9 ms |
| Khởi tạo lại 3D | 40 | 224,8 ms | 253,0 ms |
| Đổi R12 sang báo cáo Site03 sau lần đầu | 20 | 245,8 ms | 265,1 ms |

- 997 yêu cầu loopback tuần tự trên 17 nhóm, 80 query khác nhau. P95 cao nhất trong các nhóm sau lần đầu là 34,00 ms. Đỉnh RSS Node 273.211.392 byte. P99, thông lượng từng nhóm và số liệu CPU nằm trong [bảng đo](performance_metrics.json). Chưa đo mạng từ xa hay tải nhiều người.
- Lần đầu vào 2D mất 1.033 ms. Lần đầu sang Site03 mất 1.179 ms, vượt mục tiêu định hướng 500 ms. Lượt ấm quay về R12 có P95 là 30,2 ms. Chưa có hai cửa hàng vật lý để đo đổi cửa hàng thực.
- Kéo xoay 3D có 210 khoảng gửi khung, trung bình 58,07 khung/giây, P95 là 16,67 ms, P99 là 33,33 ms. Đây là tốc độ gửi lệnh vẽ trong trình duyệt. Có bốn cảnh báo WebGL. Không đo bộ nhớ GPU hay tốc độ xuất hình màn hình thật.
- Sau 40 lượt gắn lại, số nút DOM và listener giữ ở 1.148 và 307. Heap sau gom rác từ 11,54 lên 12,49 MB. Kết thúc chuỗi chuyển màn hình, 12.388/12.388 buffer WebGL được giải phóng. Chưa có phép đo dài hạn đủ để loại trừ mọi rò rỉ.
- Chạy ngoại tuyến toàn bài stereo ban đầu mất 71,21 giây, cụm affine 151,22 giây, mặt tủ ba góc 17,83 giây. Bộ năm đoạn di chuyển ban đầu mất 274,11 giây. AgriShelf mất 20,19 giây cho kiểm kê và đổi thiết bị, 47,84 giây cho đổi nhóm. Đỉnh RSS bài cụm camera 594.243.584 byte. Không chạy tái dựng nặng trên luồng giao diện.

**Kiểm thử có phạm vi.** ShopMap 7 và các nhóm liên quan 68, Inventory Node 113, Evidence State 85, contracts 19, frontend 90, hình học Python 58, ảnh kệ Python 5, Inventory Python 82 và kiểm tra công cụ phim 2. Bộ kiểm tra 5 manifest có 18 cảnh báo ngữ nghĩa, không có lỗi cấu trúc và chưa đánh giá vật lý. Build thành công với cảnh báo hai chunk 710,41 và 713,03 kB. Kiểm tra giao diện ở các chiều rộng 320, 375, 768 và 1.280 px theo tính năng. Các ví dụ API trong [tài liệu kiến trúc](architecture_decisions.md) đều được gọi trên máy chủ thật. [Lệnh, môi trường và giới hạn](test_evidence.json).

**Các lỗi đã xử lý.** Bảy kiểm thử Python từng thất bại vì ba tệp trong đầu vào HTTP được khóa của Inventory thay đổi. Đã trả đúng byte từ #19, tích hợp trên cùng listener bằng adapter và giữ nguyên 63 kiểm tra. Đã sửa các ca mất hình hoặc nguồn trái ngược gây kết luận sai, kiểm tra pose và raster, chặn dùng lại quyền phát hành quyết định từ bản sao snapshot. Phần ghi màn hình ban đầu thiếu bộ mã hóa tương ứng, sau đó gặp tên `page@…` và VP9. Dùng bản Playwright cục bộ tương thích và mã hóa lại chính bản quay. Đã giải mã toàn phim, đối chiếu 28 đoạn và kiểm tra 23 ảnh. Không chạy lại toàn bộ `--record` sau khi bổ sung bước ghi checksum. Tour không ghi phim đã chạy lại đủ 28 chặng.

## Dung lượng, bàn giao và giới hạn phát hành

[Đo lúc 09:07 UTC](storage_usage.json) theo guard được chỉ định. Tổng 47.854.566.999/50.000.000.000 byte, còn **2.145.433.001 byte**. Thư mục Spatial tăng 326.437.596 byte, gồm 294.913.162 byte video nguồn và 16.361.983 byte demo. Không cộng lại phần này vào tổng. Các thư mục được tính theo định nghĩa của Inventory. Không thay đổi cap, hạn mức độc lập, dữ liệu cũ hay biên nhận niêm phong. Tệp Git, build, môi trường cài đặt và lối tắt nằm ngoài bộ đo dữ liệu.

**Git.** Nhánh `feature/spatial-intelligence-digital-twin-v1`, [Draft PR #20](https://github.com/nhat965/DALN_Sun/pull/20) xếp trên [Draft #19](https://github.com/nhat965/DALN_Sun/pull/19) tại `5dd5dd67e99b3c2b7b5f3d8f8b0625310d9c1af0`. [CI cho bản ứng dụng `7608c57`](https://github.com/nhat965/DALN_Sun/actions/runs/53274652640) thành công. Công cụ quay ở `602064f`. [Kết quả cho đầu nhánh hiện tại](https://github.com/nhat965/DALN_Sun/pull/20/checks) và [danh mục bằng chứng](implementation_manifest.json). Chưa merge.

| Trạng thái | Kết luận |
|---|---|
| IMPLEMENTED, EXECUTED | Nhập ảnh, so khớp và kiểm tra hình học, xem 2D/3D, đối chiếu ảnh và sổ theo hai luồng riêng, preflight và mẫu pilot |
| VERIFIED trong phạm vi thử | Khởi động từ checkout sạch, giữ lựa chọn, replay xác định, kiểm phiên bản, không chia tồn kho và không ghi ngược từ simulation |
| SYNTHETIC_ONLY, SIMULATION_ONLY | Chuỗi R12 từ placement tới việc cần làm, giả định đổi bố trí và lịch giao |
| MAP_ONLY, UNBOUND | Hình học thực nghiệm và ảnh công khai, kể cả các chú thích thủ công |
| BLOCKED_DATA, BLOCKED_EVIDENCE | Liên kết tại cửa hàng thật thiếu quyền, cấu hình, số đo, sổ và quan sát độc lập cùng phạm vi |
| UNVERIFIED, NOT_RUN | Sản phẩm nhận dạng theo SKU thực, xác nhận ngăn trống vật lý, dự báo cho chính cửa hàng đó, định vị theo mét, đồng bộ vật lý, ảnh hưởng vận hành thật, phát hành detector/tracker và fusion |

**Bước tiếp có giá trị nhất** là thử một tuyến chụp được cấp phép, 15–20 ảnh có dịch chuyển ngang và ảnh nối qua các lối. Dành mốc độc lập để đo sai lệch sàn, mặt kệ và tỷ lệ. Đối chiếu một số vị trí với kiểm đếm thủ công trước khi xem xét ghép sổ. Owner phụ trách quyền, registry, đồng hồ, placement và nghiệp vụ. Đồng đội phụ trách góc chụp, camera, hình học và nhãn. [Gói pilot và hướng dẫn](pilot_capture_guide.md) · [Danh sách bàn giao](teammate_handoff.md).

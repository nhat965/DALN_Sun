# Bảo toàn nguồn quan sát

I03 và I04 đã kiểm 9.847 khung của 3 phiên đầu vào A01. Tổng cộng 211.037 quan sát gồm **179.378** đi tới Duel và **31.659** có lý do dừng ở phép chiếu hoặc bước lọc. Không mất bản ghi khi kiểm phân hoạch. Các số này là lưu lượng theo camera, không phải số khách.

| Phiên | Mốc camera–local | Qua lọc | Chờ hoặc ngoài miền | Đoạn local | Nối sau trống | Trùng giá trị local giữa góc |
|---|---:|---:|---:|---:|---:|---:|
| Retail 0 C | 25.305 | 22.832 | 2.473 | 283 | 174 | 11.574 |
| Retail 1 | 95.002 | 72.822 | 22.180 | 1.811 | 1.464 | 24.012 |
| Retail 3 | 90.730 | 83.724 | 7.006 | 1.400 | 980 | 12.886 |

Cột cuối lấy số quan sát trừ số chuỗi local khác nhau trong mỗi khung rồi cộng dồn. Hai camera cùng phát mã 7 không nói lên họ nhìn cùng người. Bộ quản lý mới tách khóa theo cửa hàng, phiên, hệ tọa độ, phiên bản hiệu chuẩn và camera. Cùng khóa sau trống hoặc khi ByteTrack báo tái kích hoạt bắt đầu đoạn mới. Vẫn giữ con trỏ về hộp trước để kiểm lỗi. Scope có FPS, khung đầu, tập camera và loại tài sản. Timestamp là phân số `frame/fps` danh định, không phải xác nhận đồng bộ vật lý.

## Bất biến

1. Đọc [A01](../../../scripts/phase2_trace.py) đã khóa SHA-256, khớp detector theo chỉ số hộp trước lọc, camera và khung. Kiểm bộ camera, chỉ số hợp lệ, tính duy nhất, và đúng chuỗi ACTIVE + OBSERVED. Không biến LOST/PREDICTED thành quan sát mới. Kiểm lại số lượng từng phiên. Không đưa GT hoặc ID trước vào thư viện Core 2.0.
2. `Sample` giữ hộp, điểm detector, tọa độ đã hiệu chỉnh hoặc rỗng, hiệp phương sai và trọng số. `Observation` giữ số khung, đoạn, con trỏ trước và định danh đúng phạm vi. Điểm ngoài miền có trọng số 0, không ép về biên. Tọa độ nguồn dùng mét danh định. Embedding mặc định tắt. Không lấy đặc trưng ngoại hình từ MMPTRACK.
3. `Ledger.accept` xác nhận toàn bộ khung trước khi đổi trạng thái. Khung mất toàn bộ camera được mô phỏng bằng khung rỗng tường minh. Chặn đảo thứ tự, trùng detection, đổi phiên hoặc hiệu chuẩn giữa dòng. `partition` kiểm từng quan sát xuất hiện đúng một lần trong nhóm hoặc danh sách có lý do chờ. Mỗi nhóm chỉ có một nguồn cho một camera.
4. Nhật ký nhóm trước lọc lưu tâm, nguồn và logit theo khung. Nhật ký ID lưu mã, hành động, trạng thái, ứng viên cạnh tranh, độ phân tán, biên gán và vị trí lọc. Ánh xạ ngược bằng phiên, khung, camera và local, sau đó truy tới detection. Không dùng biên gán như xác suất.

## Rà soát

R03 phát hiện bộ đọc có thể nhận cùng phiên nhưng sai FPS, cửa hàng hay hệ tọa độ khi gọi trực tiếp. Đã kiểm đầy đủ Scope và đối chiếu dòng kê với dấu băm đã khóa. Ràng buộc cấm với điểm chưa chiếu tự thỏa vì điểm đang chờ. Bắt buộc ghép điểm đó sinh lỗi rõ ràng, không thay trạng thái. Tách hai loại phiếu góc khác trong D03. I04 lặp đúng mọi bộ đếm I03, G01R lặp đúng toàn bộ tệp dự đoán, bằng chứng và bảng chấm G01 trên ba phiên.

[Mã nguồn](../../../packages/core2/observations.py) · [Bộ đọc](../../../scripts/core2/source.py) · [I04](../../../.cache/core2-20261222-0313/I04/seal.json) · [Kiểm thử](../../../tests/core2/test_observations.py). Bảo toàn nguồn chỉ cho phép điều tra sai số trước khi tổng hợp thời gian tại kệ. Không đồng nghĩa với đã xác minh danh tính.

### R07, R09 và R10 · Khép đường phụ và kiểm quyền

R07 phát hiện lỗi kiểm tra đầu vào cạnh, điều kiện mô hình, nhánh và lệnh gắn lại mảnh yếu. Bản sửa ở `bed0a2e` đối chiếu byte nén tại thời điểm sử dụng, kiểm SHA của fit đã duyệt độc lập với đối số, khóa nhánh và tái dựng danh sách chuyển tiếp từ kết quả cuối. Khoảng cách 45 khung được phép nếu hợp hình học, 46 bị chặn. Mảnh yếu không thể chèn xen hai chủ khác nhau. Hệ số K03R trùng từng số sau fit lại. Chỉ băm mã kiểm hợp đồng khác. K03R và K04R-b có toàn bộ index và chỉ số trùng K03, K04. K05R chỉ đổi nhánh stable. Đối chiếu độc lập O05R cho thấy không bỏ sót lần đổi gốc nào trên đầu ra. R09 phân biệt hai đầu có phiếu đủ, có một phần và hoàn toàn thiếu. Một nhóm chỉ có một phiếu không chứng minh mọi quan sát cùng người.

Đối chiếu [quyền tại máy](../../../configs/research/mmptrack-local-authorization.json) sau đề xuất R10 có `rgbProcessing=true` và `appearance=false`. Quyền đọc RGB để phân tích chuyển động không cấp quyền ngoại hình. [Ma trận quyền](../mmptrack/AUTHORIZATION_MATRIX.md) để ngỏ quyền embedding. Hồ sơ `retail4/manifest.json` giới hạn nghiên cứu học thuật cục bộ. Không có xác nhận riêng cho đặc trưng ngoại hình ở các phiên khác. Đóng hướng dùng màu áo và ReID trên toàn bộ Retail. Không tạo gallery, ảnh cắt hay biểu diễn ngoại hình người thật. Bộ kiểm giả mạo đặc trưng, nếu có, chỉ dùng vector tổng hợp tự sinh. Không dùng làm bằng chứng từ khách thật.

## D18R · Thiếu phiếu bắt đầu ở đâu

Dùng đúng hộp đầu vào đã khóa của A01, bao gồm chỉ số gốc trước lọc. So lại từng hộp ACTIVE, phiếu tương hỗ, D05 và toàn bộ phép ghép sàn trên K14R. Không thay tracker. Đơn vị trong bảng là một người tại một khung có tham chiếu sàn nhưng không khớp dự đoán và không có phiếu D16 ở bất kỳ góc nào. Mỗi người–mốc chỉ đóng góp một lần ở bước xa nhất đạt được trong các góc. Hộp nhãn dựng từ bộ tham chiếu có thể có mặt ở góc bị che.

| Phiên | Không có phiếu | IoU cao nhất dưới 0,5 | Mơ hồ | Đủ phiếu thô, chưa liên kết | Liên kết chưa xác nhận | Đủ phiếu thô > 0,1 |
|---|---:|---:|---:|---:|---:|---:|
| R0 C | 127 | 39 | 77 | 10 | 1 | 8,66% |
| R1 | 2.914 | 2.390 | 163 | 344 | 17 | 12,39% |
| R3 hồi cứu | 1.782 | 900 | 695 | 174 | 13 | 10,49% |

Không phiên phát triển nào đạt điều kiện 20% cho ưu tiên phục hồi từ ByteTrack. Trong 361 mốc có hộp thô rõ trên R1, chỉ 25 có ít nhất hai góc rõ trong tập này. Xét theo **góc** có 369 hộp đủ phiếu mà không được liên kết, 266 có điểm trong (0,1 đến 0,25] và 103 trên 0,25 nhưng dưới 0,45. Có thêm 18 lượt có liên kết chưa xác nhận. Các hộp này có thể bị che, trùng một dự đoán khác hoặc không đủ bằng chứng để phát ID. Không lấy 361 làm số người chắc chắn có thể phục hồi. Không kết luận detector bỏ sót 2.390 người. Chẩn đoán chỉ bao phủ hộp lưu sẵn, không có ứng viên trước NMS hoặc ảnh xác minh độc lập trong phép thử.

Hai đường R1 P03 và P06 chiếm 2.698/2.914 mốc trên, với 1.507 và 704 mốc IoU thấp. Có 2.226/2.390 mốc IoU thấp của cả phiên gần một người khác trong 0,75 m danh định. Đây là tương quan, chưa xác định do che khuất. Có 182 và 164 mốc ở hai đường còn hộp rõ nhưng chưa có track được chấp nhận. Hạ ngưỡng khởi tạo toàn cục sẽ đụng các vùng có nhiều người. Giữ nguyên các ngưỡng.

[Chẩn đoán](../../../scripts/core2/raw_gap.py) tại `db09b07` có hai lượt mã 0, trùng `17aaf9e173871fd797315bb79981721af9e10f622d01ee3a9e2a131cb08d4b26`. [Bảng theo từng góc, người và bằng chứng](../../../.cache/core2-20261222-0313/D18R-report.json). Hai lượt D18 đầu cho cùng số liệu nhưng khác băm của mô-đun chỉ cấp hằng số trong lúc sửa R23. D18R ghim trực tiếp niêm phong và bắt buộc băm phụ thuộc không đổi trước và sau. Chạy `python -m scripts.core2.raw_gap <A01> <thư-mục-bằng-chứng> <json-mới>`.

## D25 và D26 · Từ mã bị đứt tới hộp phát hiện

[D25](../../../.cache/core2-20261222-0313/D25-report.json) đánh dấu từng khoảng giữa hai mốc có khớp sàn theo người, cho cả khi đổi mã và khi giữ mã. Mỗi mốc bên trong chỉ thuộc một trạng thái ưu tiên. Xét nhãn sàn, sau đó là có phiếu D16, có nguồn chiếu được, có nguồn qua support, cuối cùng có nguồn qua lọc nhưng không khớp sàn. [D26](../../../.cache/core2-20261222-0313/D26-report.json) tách tầng chưa có phiếu D16 bằng chính detector đã khóa và kiểm lại băm từng dòng của D18R. So sánh IoU với hộp tham chiếu đã cắt trong raster. Bảng ghi mốc theo người. Hai lượt D25 ở 8cb23fb khớp 60325ae9…, hai lượt D26 ở d9a9d97 khớp b316c8d4…, thoát 0.

| Phiên, người, hai biên khung | Mốc trống | Thiếu nhãn sàn | Thiếu phiếu local | Bị lọc support | Qua lọc chưa khớp | Hộp thô đủ điều kiện ở phần thiếu phiếu | Chuỗi liên tiếp dài nhất |
|---|---:|---:|---:|---:|---:|---:|---:|
| R0 C P07, 2311 và 2370 | 58 | 0 | 50 | 1 | 7 | 8 | 4 |
| R1 P03, 2068 và 2723 | 654 | 0 | 617 | 18 | 19 | 48 | 4 |
| R1 P03, 2725 và 3072 | 346 | 333 | 13 | 0 | 0 | 4 | 3 |
| R1 P06, 1486 và 2446 | 959 | 0 | 872 | 46 | 41 | 152 | 9 |

Với P06, 694/872 mốc có giao hộp nhưng IoU tốt nhất chưa đến 0,5, 26 mơ hồ, 145 đủ phiếu thô nhưng chưa được local nhận, 7 chưa xác nhận. Riêng C2 có 866 mốc IoU từ 0,25 đến dưới 0,5. C3 có 793, C5 có 765 và C6 có 506. Có thể một hộp tốt nhất vẫn là hộp người khác. Chưa chứng minh được tỷ lệ che khuất, sai hộp hoặc sai hình học. Không giảm ngưỡng phiếu, không kéo dài thời gian giữ mã. Cần kiểm vị trí tương đối giữa hộp và tọa độ tham chiếu cùng độ ổn định qua nhiều góc. Nhãn sàn tái dựng không xác nhận đồng hồ vật lý hay việc một khách vẫn ở cửa hàng trong mọi khoảng trống.

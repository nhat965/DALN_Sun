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

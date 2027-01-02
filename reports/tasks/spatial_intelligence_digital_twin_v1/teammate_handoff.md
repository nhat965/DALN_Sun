# Bàn giao cho hai luồng phát triển

**Điểm xuất phát** là [Draft #20](https://github.com/nhat965/DALN_Sun/pull/20) trên [Draft #19](https://github.com/nhat965/DALN_Sun/pull/19). Xác minh lại trạng thái hai PR trước lần phát triển tiếp theo. Không lấy checkout nghiên cứu có tệp chưa theo dõi làm nguồn phát hành. [Danh mục triển khai](implementation_manifest.json) ghi phiên bản dùng để chạy thử.

## Công việc có giá trị cao nhất

Thu **một dãy ảnh đi bộ liên tục của một cửa hàng được phép**, có mốc đo và các góc độc lập dành riêng để kiểm tra. Bộ Site03 có góc nhìn cố định, lặp theo thời gian. Video đi bộ có chuyển động nhưng không có kích thước chuẩn. Không bộ nào hiện có đủ quyền, sổ và vị trí SKU của cùng cửa hàng.

| Người phụ trách | Đầu ra cần bàn giao | Cách kiểm tra |
|---|---|---|
| Đồng đội về hình học | Bộ ảnh đủ chồng lấn, nội tham và hình ảnh đúng chiều, điểm sàn và mặt kệ riêng. Đăng ký trước khung dùng để dựng, khung và đoạn đo để kiểm. | `retail:spatial:prepare`, `retail:spatial:reconstruct` và giao diện `capture`. Giữ cả góc thất bại, ảnh trùng và camera rời. Đánh giá khoảng cách và biên chỉ khi có chuẩn độc lập. |
| Đồng đội về quan sát | Tách ROI ngăn, mức che, thời gian, nguồn và nhãn kiểm kê độc lập. Giữ chú thích trên ảnh riêng với kết luận về hàng. | `shelf_observation.mjs` và `shelf_image_note.mjs`. Điểm AgriShelf không cho biết ngăn hết hàng. Đánh giá theo nhóm ảnh, thiết bị và nguồn mới. |
| Owner | Kiểm duyệt quyền, phạm vi lưu, clock, registry, catalog, phiên bản placement có hiệu lực và thời điểm nhận dữ liệu. | Chạy preflight trên hai tệp metadata trước. Kiểm tra dữ liệu POS và sổ theo quy trình được duyệt riêng. Gói trống và mẫu tổng hợp không tạo quyền. |
| Owner và đồng đội | Đối chiếu cùng cửa hàng, tầng, phiên, tọa độ, hiệu chuẩn, geometry, mapping, đồng hồ, mốc kiểm. | Đọc [quyết định kiến trúc](architecture_decisions.md). Giữ `UNBOUND` cho đến khi có thẩm quyền và phép kiểm riêng. Chưa có đường phát hành vật lý trong v1. |

## Hợp đồng và thứ tự chạy

1. Đóng băng nguồn, gọi `node --test tests/shopmap.test.mjs` trước các nhóm mở rộng. `npm run test:spatial-twin` đã thực hiện đúng thứ tự nên không cần chạy cả hai với cùng một thay đổi.
2. Kiểm tra `configs/research/spatial-*.json`, schema và SHA-256. Thư mục máy chủ không nhận đường dẫn tùy ý từ trình duyệt. [Cách mở ảnh và chạy demo](demo_guide.md) có lệnh Windows, nguồn cục bộ và giới hạn.
3. Nếu thay đổi geometry, cập nhật phiên bản và thay đổi adapter tương ứng. Không chuyển vị trí R12, mốc camera hoặc lưới từ bản dựng cũ. Với API, giữ mã snapshot theo thời điểm. Thử truy vấn phiên bản cũ, đổi ngày, chuyển nguồn và quay lại. Kiểm tra hàng đợi còn mở, không nhân số dư khi đổi kệ.
4. Nếu thay đổi nguồn giao diện, chạy `npm run frontend:build` và `npm run retail:spatial:doctor`. Các tệp đã băm trong đánh giá Inventory v1 phải giữ nguyên. Tích hợp thêm thông qua adapter hoặc thí nghiệm phiên bản mới có phạm vi được phê duyệt.
5. Môi trường Python hình học dùng `requirements/spatial-research.txt` riêng. Dùng môi trường Inventory có `requirements/retail-intelligence.lock.txt` và `requirements/inventory-shelf.lock.txt` cho đếm điểm. Trên máy hiện tại môi trường Inventory được gọi qua `SMARTSTORE_INVENTORY_PYTHON`. Không có `.venv` riêng của Inventory ở checkout Spatial. Dev, doctor và việc đọc chỉ mục không yêu cầu huấn luyện lại.
6. Cấu hình `SMARTSTORE_STORAGE_WORKSPACE`, `SMARTSTORE_STORAGE_STAGING`, `SMARTSTORE_STORAGE_ARTIFACTS` theo [phạm vi của Inventory](../inventory_digital_twin_v1/storage.md) trước khi đo toàn bộ. `SMARTSTORE_INVENTORY_ROOT` và các nguồn gốc chỉ dùng một bản. Không tính dung lượng trống vật lý thay cho hạn mức. Không đưa ảnh, giao dịch, video, khóa hoặc đường dẫn cá nhân vào PR.

## Các lệnh nghiên cứu bổ sung

Dùng tiền tố `npm run retail:spatial:`. Các tác vụ dưới đây cần nguồn cục bộ đúng phiên bản. Các báo cáo đo sẵn đủ cho việc đọc kết quả. Chỉ tái chạy khi đầu vào, giả thuyết hoặc mã có thay đổi.

| Hậu tố | Chức năng |
|---|---|
| `images`, `rigs`, `centres` | Sáu ảnh đơn, kiểm tra cụm stereo và chỉnh hướng với giả định tâm camera |
| `surface`, `floor`, `screen`, `display` | Mặt kệ C2/C4, lưới sàn, loại trừ đồ nội thất và khớp tủ ba góc |
| `retail0 -- --data D:\MMPTRACK` | Kiểm tra phép chiếu Retail 0 từ archive đã đủ điều kiện trên máy dự án |
| `walk`, `walk -- --site03` | So sánh chuỗi tổng hợp R12 với nghiệm ở các góc Site03 trong hai lần chạy tách biệt |
| `motion`, `focus`, `panels` | Video được lưu cục bộ, ước lượng tiêu cự chung và đánh giá mặt kệ. Giữ nguyên kết quả đã xem ở đoạn kiểm tra riêng, chọn bộ mới nếu tiếp tục thử giả thuyết. |
| `shelf`, `transfer` | So sánh ước lượng số điểm khi đổi thiết bị hoặc giữ riêng từng nhóm rau quả |
| `benchmark -- --external`, `benchmark-ui` | Loopback với dữ liệu ngoài và thao tác trên Chrome. `--save` ghi kết quả có mã băm trong hạn mức. |

Không tự mở detector, tracker, nhận dạng người hay liên kết qua camera. Hướng dẫn thu dữ liệu riêng ở [pilot_capture_guide.md](pilot_capture_guide.md). Chỉ chuyển metadata tối thiểu qua kênh đã được duyệt.

# Các quyết định kiến trúc cho Spatial v1

**Phạm vi** là nghiên cứu ngoại tuyến, đọc lại dữ liệu đã được kiểm tra và so sánh phương án giả định. Giá trị cho trưởng ca là biết kệ nào cần kiểm, khi nào nên kiểm lại sổ và khi nào chỉ cần khôi phục góc nhìn. Mọi kết quả trong PR giữ `RESEARCH_ONLY`. `P0-09`, Stage 01–11, quyền sử dụng camera, phát hành mô hình và vận hành thực địa chưa được mở.

## Nguồn chuẩn và ranh giới giữa các tầng

| Trách nhiệm | Nguồn chuẩn và cách tích hợp |
|---|---|
| Hình học có phiên bản | `packages/shopmap/index.mjs` kiểm tra scene, phép biến đổi và phiên bản StoreGeometry. R12 dùng `configs/research/spatial-r12-v1.json` qua `spatial_registration.mjs` cùng hình học tổng hợp hiện có. `spatialModel.ts` và StoreScene biểu diễn dữ liệu, không cấp quyền vị trí. |
| Ảnh, ống kính và hiệu chuẩn | `capture.py`, `photo_lens.py` và `spatial_site.py` đọc tập cục bộ hoặc hồ sơ camera của đúng nguồn. Cặp K và E gắn liền với raster và quy ước chỉnh méo. `geometry.mjs` cung cấp phép chiếu, `registration.mjs` khớp mốc theo mặt phẳng. Cấu hình nhà phát hành, hiệu chuẩn R12 và tư thế thực nghiệm được giữ riêng. |
| Dựng và kiểm tra | `experiment.py`, các thuật toán SfM, stereo, mặt phẳng và khớp tủ chạy trong tiến trình Python ngoại tuyến. `packages/dataset_manifest/spatial_*.mjs` chỉ đọc kết quả tương thích có mã băm. Worker trong trình duyệt khớp vùng người dùng đánh dấu. |
| Quan sát | `packages/contracts/shelf_observation.mjs` phân biệt điểm AgriShelf, số đếm được chú thích, quan sát giả lập và trạng thái thiếu ảnh. `shelf_image_note.mjs` xác thực ghi chú tại ảnh. Ghi chú đó vẫn nằm trong tọa độ ảnh. |
| Sổ và trạng thái | `inventory_ledger.mjs`, `inventory_observation.mjs`, `evidence_state.mjs`, `evidence_state_engine.mjs` giữ hợp đồng của #19. `spatial_fixture.mjs` tái sử dụng cửa hàng, quan sát và số dư cuối R12. `spatial_binding.mjs` chiếu sổ cho từng ngày, từng SKU rồi đánh giá theo ngăn. |
| Quyết định | `spatial_decision.mjs` nhận đánh giá có nguồn gốc hợp lệ. Lý do, ưu tiên, bằng chứng, hành động và điều kiện xem lại được trả cùng quyết định. Alert trỏ đến decision và việc trỏ đến alert. `spatial_replay.mjs` giữ việc đầu tiên theo ca, cả khi quan sát mới thay đổi. |
| Mô phỏng | `spatial_layout.mjs` cùng `spatial_access.mjs` tính giao, vùng che và đường đi trên bản dẫn xuất. `inventory_simulation.mjs` dùng sổ của đúng SKU để thử lịch giao. Mã kịch bản bố trí và mã kịch bản nhập hàng thuộc hai chức năng riêng. |
| Máy chủ và giao diện | `frontend/spatial-start.mjs` gắn `spatial_api.mjs` trên listener hiện hữu. `InventoryTwin.tsx` điều hướng trong ứng dụng cũ. `SpatialInventory.tsx` giữ bài tập cũ và đường vào bản sao số. `inventory/spatial/*Contract.ts`, `api.ts` và các kiểm tra Zod bảo vệ phía giao diện. |
| Pilot | `spatial_pilot.mjs` trong manifest và dashboard dùng lại schema bàn giao và yêu cầu preflight. Tải mẫu hoặc khai đủ số lượng không cấp quyền. |

Các đường nghiên cứu cũ trong `core2`, `perception_geometry`, `spatial_localization`, `spatial_foundation` và bộ chuyển đổi camera khác vẫn có hệ quy chiếu và bằng chứng riêng. Không nhập chéo các ma trận vì cùng kích thước. Không đổi Core 1.0, Duel, Duel Fusion, d77, chính sách mặc định P0 hoặc các ứng viên P3 và P5D. Các lượt khách, giao dịch, đường đi và SKU chỉ có thể liên kết trong phạm vi được duyệt.

## Hệ tọa độ và kết quả dựng

- Pixel gốc trên trái, u sang phải và v xuống. Trong ShopMap, hệ thuận có X sang phải, Y vào phía sau, Z lên, sàn Z = 0. Hệ quang học có X phải, Y xuống, Z phía trước. Với tâm C, `p_cam = R (p_world - C)`. Chiều ngược là `p_world = Rᵀ p_cam + C`. Sau khi đổi sang camera và kiểm tra độ sâu dương, chiếu bằng K trên đúng ảnh. Kiểm tra riêng vùng ngoài raster.
- H sàn chỉ dùng trên sàn có mốc. Chọn mốc theo ID được công bố, dành mốc khác để kiểm tra. Vị trí trên mặt kệ dùng giao tia với mặt kệ hoặc XYZ. Tâm mặt trước và tâm đỉnh kệ có thể chiếu ra hai pixel khác nhau.
- Cụm quang học thưa có trục cục bộ theo camera khởi tạo. Gốc và tỷ lệ của mô hình tủ riêng lấy theo cấu hình khớp. Sàn tủ giả định vuông góc với mặt tủ qua cạnh dưới. Tỷ lệ chiều rộng đặt bằng 1. Các lưới khác hệ không được chồng lên nhau. Xuất glTF từ hệ ShopMap theo `(X, Z, -Y)`. Xem thêm [kiểm tra phụ thuộc](shopmap_dependency_audit.md).
- Phân biệt tỷ lệ tương đối, tỷ lệ giả định và tỷ lệ có chuẩn đo. Bản dựng thực nghiệm chưa có chuẩn đo được xác minh. Kích thước danh định từ ví dụ cũ không được dùng làm thước mặc định. Biên, độ sâu tủ, lối đi hay mặt sàn thiếu bằng chứng được để trống hoặc đánh dấu chưa biết. Các mốc đánh dấu thủ công là giả thuyết cần kiểm tra.

## Quyền liên kết và thời gian

1. `spatial_inventory.mjs` giữ nguyên hành vi #19. `spatial_scope.mjs` kiểm tra sổ gốc, manifest, phiên bản và đầu vào của bài tập. Kết quả chẩn đoán không mang quyền tạo việc. Biến thể đã sao chép của một sổ không thay thế được đối tượng sổ đã xác nhận.
2. Chỉ `BOUND_SYNTHETIC` được dùng để thử nghiệm liên kết. Bản dựng `MAP_ONLY` chỉ hiển thị. Dữ liệu công khai `UNBOUND`. Không có nhánh thực thi nào chuyển chuỗi caller khai báo thành quyền vật lý. Khi cần mở liên kết thực, phải có hồ sơ cùng địa điểm được thẩm định độc lập, hiệu chuẩn, đồng hồ và quyền theo mục đích.
3. Placement có hiệu lực trên `[effectiveFrom, effectiveTo)` và chỉ khả dụng nếu `availableAt ≤ knownAt`. Khóa bao gồm nguồn, phiên bản, cửa hàng, phiên, tầng, khung, vùng, kệ, ngăn, SKU và kênh. Quy ước của Set D giữ trong adapter Inventory. Không chia số dư cấp cửa hàng cho các vị trí. Các ngăn chưa kiểm có `shelfOnHand = null`.
4. Tua theo ngày sử dụng đúng tri thức ngày đó. Khi hậu kiểm, chỉ ngày đích mới nhận mốc tri thức muộn hơn. Cache tối đa 32 snapshot theo hàm băm kịch bản, registry, bản đồ, ngày hiệu lực, ngày biết và cờ review. Mô phỏng nhập bị chặn trên hậu kiểm. Mất camera, che khuất, dữ liệu cũ và mâu thuẫn nguồn có lý do riêng. Một tín hiệu mới không tự đóng việc.
5. Ba tệp `frontend/start.mjs`, `packages/contracts/spatial_inventory.mjs`, `packages/retail_dashboard/evidence_state_engine.mjs` nằm trong bộ 63 đầu vào lịch sử. Sau khi các kiểm tra phát hiện sai băm, khôi phục đúng byte của #19 và đưa tích hợp ra adapter. Không ghi lại biên nhận cũ hay sửa evaluator.

## API đọc cục bộ

Nền `/retail/spatial/v1/` dùng GET, cùng host và cổng. JSON thành công mang `spatial.api.1`, định danh nguồn, phiên bản, thời gian, độ mới, trạng thái bằng chứng, cờ chất lượng và checksum. Mã lỗi không tiết lộ đường dẫn nội bộ. Không có route nhận đường dẫn dữ liệu tùy ý. Các tệp ảnh và bản vẽ có kiểm tra riêng.

| Ví dụ tương đối | Nội dung |
|---|---|
| `readiness.json`, `pilot.json`, `templates.json` | Khả năng theo dữ liệu có sẵn, preflight và từ điển mẫu |
| `geometry.json?source=r12`, `cameras.json?camera=synthetic-camera-b` | Khu, kệ, biến đổi, mốc và phép chiếu. Không mang placement tĩnh sang lịch sử |
| `inventory.json?day=1`, `evidence.json?day=1&sku=VN-GAO-01` | Sổ, vị trí, quan sát theo ngăn, nguồn quyết định, hàng đợi |
| `conflicts.json?day=1&offset=0&limit=20` | Danh sách mâu thuẫn phân trang, giới hạn 1–40 |
| `replay.json?day=7`, `inventory.json?day=7&review=1&known=8` | Mốc gốc và hậu kiểm tách biệt, ngày đánh số từ 0 |
| `simulation.json?day=1&scenario=S7` | Kịch bản phái sinh, vùng nhìn, va chạm và khả năng tiếp cận |
| `replenishment.json?day=1&sku=VN-GAO-01&quantity=6&leadTime=1&dailyDemand=4` | Hai lịch nhận giả định |
| `reconstruction.json`, `display.json`, `floor.json`, `surface.json`, `image-study.json`, `maps.json` | Những bản dựng Site03 với bằng chứng khác nhau |
| `motion.json?clip=endcap`, `panels.json?clip=endcap&version=<geometryVersion>` | Một đoạn di chuyển và những mặt phẳng cục bộ của chính đoạn đó |
| `annotation.json?sample=tray-apple` | Đối chiếu chú thích ảnh AgriShelf đã có chỉ mục |

Mỗi query kiểm danh sách trường, độ dài, kiểu và phạm vi. Phiên bản cũ có thể trả 409, nguồn chưa sẵn sàng trả 503. Hủy đọc khi client đóng kết nối. Trần phản hồi 524.288 byte JSON và 1.500.000 byte nhị phân. Trạng thái theo kệ, placement, độ phủ và quan sát nằm trong phản hồi có chung phạm vi để giảm nguy cơ ghép nhầm. Không triển khai endpoint ghi, giao việc thật hay chỉnh calibration.

[Hướng dẫn thao tác](demo_guide.md) · [Báo cáo](overall_report.md) · [Bàn giao](teammate_handoff.md)

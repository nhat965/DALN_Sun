# SS-02 · Cấu hình cửa hàng và camera

## Luồng quản lý

Chạy `npm run frontend:build` và `npm run product:start`, rồi mở `/app/#setup` ở chế độ **Mô phỏng**. Cấu hình mẫu xuất hiện khi kho cục bộ chưa có bản lưu. Chọn Camera hoặc Khu vực, chọn mục cần sửa, hoặc thêm mục mới. Kiểm tra cấu hình, lưu, tải lại rồi chọn **Mở Digital Twin**. Mục **Xem mặt bằng đã cấu hình** cũng có trên Digital Twin. Setup và bản đồ cấu hình dùng cùng API, cùng mã tầng, vùng và camera.

Digital Twin có bản mặt bằng cấu hình và luồng phát lại hành trình. Các chỉ số, mô phỏng quầy và quỹ đạo dùng fixture R11–R14 đã chốt theo cửa sổ của chúng. Cấu hình phục vụ bố trí và chưa cấp input cho các phép tính đó. Nghiên cứu đọc nguồn theo site và Pilot hiển thị checklist nguồn riêng.

## Hợp đồng phiên bản 1

`store_camera_registration.mjs` sinh cấu hình mẫu từ `store_fixture`, `store_projection` và `r14_store_geometry`, rồi kiểm tra hình học và tham chiếu tại backend. `schemaVersion: 1` là hợp đồng cấu hình. `revision` ngoài cấu hình là số lần lưu thành công. `layoutVersion: r11-graph-v1` định danh mặt bằng mẫu. Những thay đổi hình học được định danh theo cặp `layoutVersion` và `revision`.

| Phần | Trường và quy ước |
| --- | --- |
| Phạm vi | `mode: SIMULATION`, `classification: synthetic`, `provenance: R11_R12_R14_SYNTHETIC_STORE`, `store` có `id`, `name` |
| Tầng | Một tầng `floor-main` của `r12-synthetic-store`, `coordinateRef: r11-floor-metres`, gốc trái dưới, X sang phải, Y hướng lên, mét mô phỏng, bounds `[0,0,12,8]` |
| Khu vực | `id`, `name`, `kind`, `bounds`. Hình chữ nhật `[minX,minY,maxX,maxY]`. Cho phép vùng giao nhau. Loại vùng gồm lối vào, lối ra, lối đi, bán hàng, thanh toán, xếp hàng, kho |
| Kệ và trưng bày | `id`, `name`, `zoneId`, `bounds`, `sku`. Geometry nằm trong vùng bán hàng. `sku` có thể là `null` hoặc khớp SKU mẫu tại vùng tương ứng |
| Quầy | `id`, `name`, `zoneId`, `bounds`, `queueZoneId`. Geometry nằm trong vùng thanh toán. Vùng chờ là `null` hoặc tham chiếu vùng `queue` |
| Camera | `id`, `name`, `position` theo tầng, `orientationDegrees`, `sourceRef`, `calibrationRef`, `coverage`. Các trường chưa biết có giá trị `null`. Góc khai báo tính ngược chiều kim đồng hồ từ trục +X |
| Nguồn camera | Hai mã nguồn mô hình mẫu gắn với đúng camera. Calibration mô hình chỉ dùng tại vị trí mẫu, cùng nguồn và cấu hình hướng mẫu. UI gỡ tham chiếu calibration và vùng phủ mô hình khi dời camera |
| Vùng phủ | `null`, `MANUAL` hoặc `SIMULATED` với bounds. `SIMULATED` cần đúng tham số của mô hình mẫu. Bằng chứng vùng phủ thực chưa có trong profile này |
| Nghiệp vụ | `business.posRef`, `inventoryRef`, `checkoutZoneId` là `null` hoặc mã nguồn/vùng hợp lệ của fixture. Vùng thanh toán tham chiếu khớp `checkoutHandoffSource` cho hướng tích hợp sau |

Mỗi thực thể có mã riêng trong loại của nó. Quan hệ với cửa hàng và tầng đến từ container. Mã giữ nguyên qua chỉnh sửa và round trip. Fields có cấu trúc cố định, geometry sử dụng số hữu hạn và giới hạn trong tầng. Phiên bản này chấp nhận mặt bằng vector mét của profile mẫu. Mặt bằng raster, tọa độ pixel, nhiều tầng và lưu profile thực nằm ngoài hợp đồng đã kiểm chứng. Asset ngoài profile tiếp tục qua manifest và gate riêng của nguồn.

## API và kho cấu hình

| API | Nội dung |
| --- | --- |
| `GET /store/configuration.json` | Trả `{revision, configuration}`. Bản mẫu có revision `0` |
| `POST /store/configuration/validate` | Body là `configuration`. Trả `{valid, issues: [{field, code}]}` |
| `PUT /store/configuration.json` | Body `{revision, configuration}`. Thành công trả bản lưu mới. Validation sai trả `422`. Xung đột phiên bản trả `409` |

Giới hạn JSON 128 KiB. Server chỉ lắng nghe loopback theo lệnh khởi động chuẩn và sử dụng kiểm tra Host, Origin và Fetch Metadata của frontend. Bộ ghi lưu một file hoàn chỉnh cho mỗi revision ở `<dataRoot>/reports/generated/store-configuration/revision-N.json`, với `dataRoot` mặc định là repo. Ghi qua file tạm và công bố bằng hard link, nên một revision chỉ có một người ghi thắng. Kho từ chối đường dẫn redirect và trả `503` cho dữ liệu lưu hỏng hoặc lỗi kho. Dữ liệu local được Git ignore. Cơ chế này dựa vào quyền truy cập filesystem của máy chạy và giả định thư mục local đáng tin cậy.

## Kiểm thử

```powershell
node --test tests/store_configuration.test.mjs
npm --prefix frontend test
npm run frontend:build
$env:SMARTSTORE_REPLAY_PLAYWRIGHT = '<đường dẫn module Playwright đã cài>'
node --test tests/store_configuration_browser.test.mjs
```

Browser test dùng Chrome đã cài và một kho tạm riêng. Đặt `SMARTSTORE_SS02_CAPTURE` thành thư mục đã tồn tại để lưu ảnh. Kiểm thử tạo một camera mới, khai báo vùng phủ, lưu khu vực và đọc lại cả hai trên bản đồ sau reload và restart. Test ghi gì đã quan sát được trong phạm vi fixture synthetic. Readiness và provenance của các nguồn nghiên cứu nằm trong báo cáo SS-02 tại `reports/generated/ss-02/2026-12-07-foundation/`.

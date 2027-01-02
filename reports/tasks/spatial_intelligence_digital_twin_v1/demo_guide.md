# Mở SmartStore và xem bằng chứng

## Xem ngay trên máy Windows của dự án

Trong `D:\SmartStore_Demos`, nhấp đúp **Mo_SmartStore_Spatial_Twin_v1.cmd**. Cửa sổ lệnh in phiên bản, cổng đang dùng và những lớp có đủ tệp. Trình duyệt mở ở bản sao số R12. Nếu trình duyệt không mở tự động, dùng địa chỉ vừa in. Dừng phiên đó bằng Ctrl+C trong cửa sổ của nó.

- **Xem_SmartStore_Spatial_Twin_v1.lnk** mở phim H.264 1920 × 1080 dài 111,72 giây, không có âm thanh, 28 đoạn có chú thích tiếng Việt.
- **Anh_SmartStore_Spatial_Twin_v1.lnk** mở thư mục có 23 ảnh chụp giao diện, phim và bảng thời gian `take.json`. Các lối tắt trỏ tới đúng một bản lưu thuộc ngân sách. Chỉ xem tại máy cho nghiên cứu phi thương mại. Tệp gốc và bản ghi không đưa lên GitHub.
- **SmartStore_Pilot_Trống_v1** chứa mẫu rỗng. [Cách chụp, đo mốc và soạn dữ liệu](pilot_capture_guide.md).

## Dùng mã nguồn

Trong checkout của PR #20, dùng Node.js 24.16.0 và Git. Cài hai bộ phụ thuộc theo lockfile và build một lần. Khi mã giao diện hoặc worker thay đổi, build lại. Không cần cài mô hình để mở R12.

```powershell
npm ci
npm --prefix frontend ci
npm run frontend:build
npm run retail:spatial:doctor
npm run retail:spatial:dev -- --open twin
```

Thay `twin` bằng `shopmap`, `motion`, `capture`, `shelf` hoặc `collect` để vào đúng màn hình. Mở một phiên là đủ. `npm run retail:spatial:launcher` tạo launcher trên Windows khi đích còn trống. Có thể chỉ định checkout hiện tại bằng biến `SMARTSTORE_SPATIAL_WORKSPACE`. Lệnh `npm run retail:inventory:dev -- --open spatial` giữ bài tập tổng hợp của Inventory v1. Dùng `twin` cho chuỗi 14 ngày.

Trên máy sạch, báo cáo mặt tủ Site03 và các mẫu hình học thưa đã có trong Git. Ảnh Site03, chỉ mục AgriShelf, một số đám mây điểm chi tiết và tệp SVG/glTF lưu ngoài. Khi thiếu dữ liệu, ứng dụng báo lớp chưa khả dụng. Không chép ảnh giữa các checkout. Nếu dùng các thư mục khác mặc định, đặt `SMARTSTORE_INVENTORY_ROOT` trỏ đến thư mục `study` đã có và `SMARTSTORE_SHOPMAP_ROOT` trỏ đến nguồn ShopMap đã kiểm. Chạy doctor trước khi mở lại. Máy chủ chỉ lắng nghe trên loopback, chọn cổng trống khi cần và dừng riêng sau lệnh doctor.

## Các thao tác trong phim

Mốc là thời gian xem, tính bằng phút và giây. Các mục R12 dùng dữ liệu `synthetic` của `r12-synthetic-store`, tầng `floor-main`, phiên `r11-graph-v1-seed-2026-front` ngày 01–14/12/2026. Ngày mở mặc định là 02/12. Không có quyết định, điều chuyển hoặc đơn nhập thật nào được gửi.

| Mốc | Màn hình và nguồn | Thao tác và kết quả quan sát được |
|---|---|---|
| 00:00 | `shopmap` · Perceive Site03, `007_site03_sparse_tracks` | Chọn cột 4, dải 2 trên tủ. Đổi C2 sang C4, bật đường tham chiếu, chuyển 2D và chọn C5. Đối chiếu ảnh khung 400 với 10 ô mặt tủ. Vùng nâu có bằng chứng mâu thuẫn. Kích thước chỉ tương đối. |
| 00:17 | `capture` · sáu ảnh Site03 khung 45 | Mở cùng lúc hai JSON của một lần dựng như hướng dẫn dưới. Chọn C2_f0045 trong đồ thị. Xem ảnh trùng, thiếu đặc trưng, cạnh ghép và các góc chưa đăng ký được. |
| 00:22 | `motion` · video công khai, từng đoạn độc lập | Chọn Tokyo `endcap`, kiểm tra mặt kệ và nhìn gần vùng đánh dấu. Đổi sang `later-check`. Đoạn thứ hai chưa tìm được cặp ảnh khởi tạo hợp lệ. Dữ liệu không có tọa độ cửa hàng hay SKU. |
| 00:34 | `twin` · R12 | Chọn kệ bằng bản đồ, danh sách hoặc bàn phím. Đổi 2D/3D, kéo xoay, đặt lại góc nhìn. Chọn kệ đặc sản và gạo thơm để xem trạng thái chưa quan sát. |
| 00:47 | `twin` · R12, CAM 2 | Bật vùng camera, chọn lớp camera và CAM 2. Kiểm tra điểm khớp, điểm kiểm, vùng trong ảnh và giao tia với mặt kệ. Đây là camera mô phỏng. |
| 00:52 | `shelf` · AgriShelf `s3vc2552sf.4` | So sánh ảnh táo `tray-apple` với `phone-apple`. Bật tắt nhãn, đọc số điểm và ước lượng ngoại tuyến. Không có ngày nghiệp vụ, tồn kho, cửa hàng hoặc nhãn kệ trống. |
| 01:03 | `twin` · R12, `VN-GAO-01` | Tại kệ thiết yếu, xem sổ còn 20, quan sát báo trống. Mở Bằng chứng rồi Xử lý. Kiểm tra đúng ngăn và kho trước khi đưa hàng lên kệ. |
| 01:10 | `twin` · cùng ngày, cùng SKU | Mở danh sách ba vị trí và hàng đợi. Tổng sổ vẫn là 20. Ba số dư riêng đều chưa biết. Nhấn việc đang mở để trở lại vị trí. |
| 01:18 | `twin` · 03/12 và 08/12 | Ngày sau cho thấy camera mất kết nối. Tua về 02/12 khôi phục cùng snapshot. Chọn 08/12, bật Hậu kiểm để xem tín hiệu tới 09/12, rồi thoát. Phát lại theo ngày, không suy diễn khung hình giữa hai ngày. |
| 01:29 | `twin` · Thử bố trí, ngày 02/12 | So sánh S1 dời kệ, S4 dời camera, S7 chặn khu vực. Chọn Tiếp cận hoặc Che khuất. S7 làm hai kệ không tiếp cận được theo lưới. Về phát lại để khôi phục bản gốc. |
| 01:40 | `twin` · Lịch sử và Nhập hàng | Xem sổ cùng SKU. Đặt nhu cầu 4 đơn vị/ngày và so sánh lịch giao. Số dư cuối và thiếu hụt là kết quả theo giả định. Không sử dụng dự báo của một bộ hàng khác. |
| 01:47 | `collect` · Chuẩn bị pilot | Thử nhập số lượng dự kiến, kiểm tra dữ liệu và tải mẫu. Không có quyền sử dụng camera hay nối inventory chỉ vì đã điền đủ biểu mẫu. |

## Mở một bộ ảnh đã xử lý

Trong thư mục kết quả `spatial-intelligence-v1` của nghiên cứu Inventory trên máy dự án, bộ sáu ảnh trình diễn dùng hai tệp sau. Đọc qua bộ chọn tệp của **Mở bộ ảnh đã xử lý**, không đưa đường dẫn vào API.

- `5c70b618ff8177549247f4dfbfe52f452ec45582eed78d0a4e3e2e8fef5d973d-capture-results.json`
- `f92c4948a2627c9c15bdf01cd3d92ce20aae81a945869b05bc9a97755e5545b1-capture-review.json`

Để thử ảnh mới đã được cho phép, dùng thư mục chỉ có ảnh, đứng ngoài repository và ngoài gói nghiệp vụ. Đọc [quy tắc chụp](pilot_capture_guide.md) trước. Phần này dùng Python 3.12 và môi trường CPU theo `requirements/spatial-research.txt`. Có thể đặt `SMARTSTORE_SPATIAL_PYTHON` đến trình thông dịch có sẵn. Tên ảnh nên có số thứ tự cố định. Các lệnh dưới là ví dụ với thư mục người vận hành chọn.

```powershell
npm run retail:spatial:prepare -- --capture "D:\AnhDaCapQuyen" --id cua-hang-01
npm run retail:spatial:prepare -- --capture "D:\AnhDaCapQuyen"
npm run retail:spatial:reconstruct -- --capture "D:\AnhDaCapQuyen" --walk --no-save
```

Lệnh đầu ghi `capture.json` một lần. Lệnh thứ hai xác minh lại ảnh và SHA-256. Lệnh thứ ba chỉ tính trong bộ nhớ. Khi cần lưu, kiểm tra ngân sách với `npm run retail:spatial:storage` cùng các biến gốc dùng trong [báo cáo](storage_usage.json), rồi bỏ `--no-save`. `--walk` dùng tối đa 20 ảnh có thứ tự. `--shared-lens` chỉ dùng nếu cùng máy và cố định zoom. Có thể thử `--affine` cho góc nghiêng mạnh. Không ghép nhiều cửa hàng. Khi không có baseline hợp lệ, đọc lý do và hướng chụp lại trong JSON. Chỉ có tệp review, SVG và glTF khi dựng được hình học phù hợp.

Khi đã có sáu ảnh Site03 và calibration đúng phiên bản, `npm run retail:spatial:reconstruct -- --example site03` dựng bộ mẫu. Chọn cặp JSON mới theo mã băm mà lệnh in ra. Thời gian thực thi có thể đổi mã băm kết quả. Bản ghi nhận đúng mã băm cục bộ ở trên.

## Kiểm tra lại

```powershell
npm run test:spatial-twin
npm run retail:spatial:experiment
npm run retail:spatial:simulate
npm run retail:spatial:simulate -- S7 1
npm run retail:spatial:benchmark
```

Đo giao diện bằng `npm run retail:spatial:benchmark-ui` khi có Chrome và Playwright. Đặt `SMARTSTORE_PLAYWRIGHT_MODULE` trỏ đến module cục bộ khi cần. Dùng `npm run retail:spatial:demo -- <SHA-256-capture-results>` để chạy tour đủ nguồn. Thêm `--record` khi máy có FFmpeg, FFprobe, bộ mã hóa tương ứng của Playwright, libass và libx264. Công cụ ghi vào thư mục mới có kiểm tra dung lượng. `--record` cần bộ Site03 mẫu đúng phiên bản và chỉ mục ảnh AgriShelf. Các công cụ này không tự tải video hoặc huấn luyện mô hình.

[Điều kiện và kết quả](overall_report.md) · [Bằng chứng chạy](test_evidence.json) · [Nguồn video và giấy phép](../../../configs/research/spatial-public-motion-v1.json)

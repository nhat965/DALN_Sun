# SmartStore

Đồ án liên ngành hỗ trợ quản lý cửa hàng: xem bằng chứng camera, theo dõi nghiệp vụ trong mô phỏng và so sánh phương án vận hành trong một ứng dụng.

## Bản sao số cửa hàng · Spatial v1

Mở bản đồ R12, chọn **Kệ hàng thiết yếu** và xem **Gạo thơm** ngày 02/12/2026. Sổ cửa hàng còn 20, một ngăn được báo trống. Kiểm tra bằng chứng, đổi ngày hoặc thử bố trí khác. Chuỗi này dùng dữ liệu tổng hợp. ShopMap và AgriShelf dùng dữ liệu thật để xem xét riêng.

Sau khi cài phụ thuộc và build theo hướng dẫn bên dưới, dùng hai lệnh sau trong checkout của nhánh Spatial.

```powershell
npm run retail:spatial:doctor
npm run retail:spatial:dev -- --open twin
```

Đổi `twin` thành `shopmap`, `motion`, `capture`, `shelf` hoặc `collect` để mở từng phần. R12 và báo cáo hình học gọn hoạt động trên checkout sạch. Ảnh và chỉ mục ngoài Git cần đúng phiên bản. Giữ **RESEARCH_ONLY**.

[Báo cáo Spatial](reports/tasks/spatial_intelligence_digital_twin_v1/overall_report.md) · [Hướng dẫn demo](reports/tasks/spatial_intelligence_digital_twin_v1/demo_guide.md) · [Thu thập ảnh và pilot](reports/tasks/spatial_intelligence_digital_twin_v1/pilot_capture_guide.md)

## Chạy ứng dụng

Dùng **Node.js 24** (phiên bản đã kiểm chứng) và Git. Chạy từ thư mục repository:

```powershell
npm ci
npm --prefix frontend ci
npm run frontend:build
npm run product:start
```

Mở **http://127.0.0.1:18767/app/**. Thay cổng nếu cần:

```powershell
$env:SMARTSTORE_FRONTEND_PORT = '18787'
npm run product:start
```

Mô phỏng dùng fixture có sẵn trong code và không cần GPU. Research cần dữ liệu/artifact cục bộ đã được cấp quyền; clone GitHub không kèm video, weights hoặc kết quả nghiên cứu. Nếu chưa có các nguồn này, Research hiển thị trạng thái chưa khả dụng; không tự tải hoặc thay bằng dữ liệu giả.

[Hướng dẫn bàn giao trình diễn](docs/SMARTSTORE_CAPSTONE_RELEASE.md) có các bước kiểm nguồn CITIC, chạy kiểm thử release và mở kho cấu hình tạm để thử sửa mặt bằng.

[Hướng dẫn DT-01 Site03](docs/SMARTSTORE_DT01_CAMERA_FLOORPLAN.md) mô tả cách mở bản đồ 2D/3D tái dựng và phát lại cùng camera, quỹ đạo và heatmap.

[Hướng dẫn DT-02 Showroom Site03](docs/SMARTSTORE_DT02_SEMANTIC_SHOWROOM.md) có lệnh chạy bản đồ semantic, phát lại nhiều camera và lưu bản hình học ứng viên.

[Hướng dẫn Recovery](docs/SMARTSTORE_DT02_RECOVERY.md) mô tả đối chiếu góc nhìn camera, chiếu ngược hình học và suy luận liên tục từ tệp Site03.

## Quản lý tồn kho thông minh

Trong [Inventory Digital Twin v1](reports/tasks/inventory_digital_twin_v1/overall_report.md), chọn cửa hàng và mã hàng, xem lại số dư tại ngày chốt, kiểm tra dòng bán và bằng chứng của cảnh báo. Có thể so sánh ba phương án nhập hàng rồi mở lại kịch bản đã lưu. Giao diện tiếng Việt chạy trong SmartStore, chỉ đọc dữ liệu công khai đã lập chỉ mục.

```powershell
npm run retail:inventory:doctor
npm run retail:inventory:dev -- --open
```

Máy mới cần [chuẩn bị môi trường, dữ liệu và chỉ mục](reports/tasks/inventory_digital_twin_v1/demo_guide.md) trước. Trên máy Windows đã chuẩn bị có thể mở `D:\SmartStore_Demos\Mo_SmartStore_Inventory_v1.cmd`. Trình mở không tải dữ liệu hay huấn luyện lại. Cổng mặc định là 18809, khi bận sẽ in địa chỉ mới.

Dùng `npm run retail:inventory:dev -- --open missing` để xem một giao dịch thiếu số dư, thay `missing` bằng `negative`, `risk`, `simulate`, `lastslot` hoặc `intraday` để mở ca khác. Với `intraday-transfer`, có thể so sánh các cách nhắc và bật hậu kiểm 61 bản tin của một cơ sở. P0 vẫn là mặc định. Dữ liệu công khai chưa gắn với kệ thật. Mọi phương án bổ sung đều là mô phỏng.

Mở `npm run retail:inventory:dev -- --open priority` để xem mã nào được đề xuất thêm và mã nào mất lượt khi ưu tiên hàng đã bán. Cần chỉ mục tùy chọn `npm run retail:inventory:queue`. Để xem lại công việc ở các ngày 1, 3 và 7, mở `followup` rồi chọn **Hậu kiểm 7 ngày**. Dữ liệu sau mốc chỉ xuất hiện khi bật hậu kiểm.

Mở `npm run retail:inventory:dev -- --open delivery` để thử giao sau 1, 3 và 7 ngày. Chọn mẫu, so sánh ba phương án rồi mở **Hậu kiểm lịch giao** để xem lịch nào đáp ứng được lượng bán ghi nhận. Khi ngày bán bị thiếu, màn hình giữ trống cả ba kết quả. [Hướng dẫn từng bước](reports/tasks/inventory_digital_twin_v1/demo_guide.md#so-lich-giao).

Với sổ tuần, mở `npm run retail:inventory:dev -- --open book`. Chọn phần số dư giả định có thể dùng, cỡ lô và dự trữ để so sánh cách nhập trước hoặc sau tuần bán. Mở **Hậu kiểm với số bán tuần kế tiếp** để thấy lượng thiếu và tồn cuối. Thử `book-extra` để xem trường hợp bổ sung nhiều hơn mà không giảm lượng thiếu.

Mở `npm run retail:inventory:dev -- --open capacity` để [chia hàng theo hạn mức tuần](reports/tasks/inventory_digital_twin_v1/demo_guide.md#chia-hang-theo-han-muc). Xác nhận giả định, chọn **So sánh cách cấp hàng** rồi mở hậu kiểm cả cửa hàng. Thử `capacity-cost` để xem một mã bị thiếu thêm dù tổng lượng thiếu giảm. Mô phỏng Test-shop cần chỉ mục `npm run retail:inventory:capacity:build` sau khi có dự báo. Không tạo đơn hàng.

Để xem tác động của một phiếu nhập hoặc xuất bị thiếu, mở `npm run retail:inventory:dev -- --open flows` rồi chọn **Mở hậu kiểm nhập xuất**. Ví dụ này dùng [khối lượng ngũ cốc công bố theo tỉnh](reports/tasks/inventory_digital_twin_v1/commercial_flows.json) của Canada. Chỉ dùng cho nghiên cứu phi thương mại. Dữ liệu này không có cửa hàng, SKU hay lượng bán lẻ.

[Hướng dẫn demo](reports/tasks/inventory_digital_twin_v1/demo_guide.md) · [Thiết kế và API](reports/tasks/inventory_digital_twin_v1/architecture_decisions.md) · [Nguồn và giấy phép](reports/tasks/inventory_digital_twin_v1/dataset_inventory.json) · [Ngân sách](reports/tasks/inventory_digital_twin_v1/storage.md)

## Dự báo hết hàng trên dữ liệu công khai

Sau khi [chuẩn bị FreshRetailNet-50K và mô hình](reports/tasks/real_retail_intelligence_v1/overall_report.md#chay-lai), chạy `npm run retail:dev` và mở [Rủi ro hết hàng](http://127.0.0.1:18769/app/?source=RESEARCH#intelligence). Chọn cửa hàng 0, SKU 6, ngày 26/06/2024, ô 08–09h để xem dự báo. Chuyển sang **Hậu kiểm** để đối chiếu từng giờ, mở bằng chứng và xem số lần cảnh báo sai theo hạn mức công việc.

Mở nhanh [ví dụ có hết hàng](http://127.0.0.1:18769/app/?source=RESEARCH&retailAt=v1.0.6.2024-06-26.8.3.10.d11e9ab56b56c8edf33d4e72e7baf958ec3e51d7cb78cb0ef784df13cb6cd759#intelligence) hoặc [cảnh báo sai](http://127.0.0.1:18769/app/?source=RESEARCH&retailAt=v1.0.118.2024-06-26.21.16.10.d82c9fb31abc41d550177964af4fe9caed098d3c859cff43b482ebae8c3518ec#intelligence). Liên kết mở lại đúng lúc lập dự báo và ẩn kết quả tương lai. Dữ liệu tổng hợp công khai chỉ dùng để nghiên cứu lịch sử. Chế độ này tách biệt với Site03, không gửi cảnh báo hay giao việc cho nhân viên.

### Phân bổ lượt kiểm tra

Dùng [các bước chuẩn bị v2](reports/tasks/retail_alert_policy_v2/morning_report.md) cho các tuần train của FreshRetailNet-50K. Khi đã có chỉ mục, chạy `npm run retail:allocation:dev -- --open` để mở **Rủi ro hết hàng → Phân bổ lượt kiểm tra** trên cổng 18779. Không cần huấn luyện lại. Tại cửa hàng 0 ngày 06/06/2024, so sánh P0 và P2 ở SKU 500, ô 13–14h. Chuyển sang **Hậu kiểm** và chọn **Xem tình huống** để thử cả trường hợp bỏ lỡ và báo sát giờ.

Mở thẳng tình huống bằng `npm run retail:allocation:dev -- --open --case saved` khi máy chủ chưa chạy. Tại SKU 500, mở phần giải thích điểm rồi chọn **Nếu P2 ưu tiên báo sớm khi xếp SKU?** để xem vì sao đổi thứ tự có thể làm mất một cảnh báo đúng. Đổi `saved` thành `lost` hoặc `near` để xem hai trường hợp còn lại. Nếu đã mở máy chủ, dùng `npm run retail:allocation:case -- --case saved` để lấy liên kết.

Hạn mức nghiên cứu là 10 lượt mỗi ngày. P2 giảm báo sai trên cả hai nguồn công khai. Mức tăng báo sớm chưa rõ trên kỳ mới của FreshRetailNet-LT, nên P0 vẫn là đối chứng mặc định. Chỉ các tuần train 50K có phát lại theo SKU. Kết quả LT được trình bày riêng trong Hậu kiểm.

### Đánh giá buổi sáng trên FreshRetailNet-LT

Sau khi cài gói và build frontend, chạy `npm run retail:morning:dev` rồi vào [Đánh giá buổi sáng](http://127.0.0.1:18789/app/?source=RESEARCH&morning=v3#intelligence). Xem P0–P4 theo tuần và nhóm tải, cùng bảng đối chiếu tồn kho C và D. Trang dùng kết quả tổng hợp đã lưu, mở được khi chưa có dữ liệu cục bộ. P4 chưa đạt giới hạn mất cơ hội sáng. [Báo cáo, nguồn và lệnh tái lập](reports/tasks/retail_morning_v3/README.md).

## Ba chế độ dữ liệu

| Chế độ | Chức năng hiện có | Giới hạn |
|---|---|---|
| **SIMULATION** | Tổng quan, hành trình/khu vực, sales, inventory, forecast proxy, checkout/display/replenishment scenarios | Nguồn synthetic; chưa chứng minh tác động kinh doanh thật |
| **RESEARCH** | RetailAction video hai view, annotation/prediction riêng, human review/history và thống kê theo scope; nguồn spatial lịch sử được chọn riêng | Prediction từ artifact đã lưu; không chạy training khi mở UI; không ghép RetailAction với POS hoặc geometry mô phỏng |
| **RETAIL_PILOT** | Checklist nguồn và readiness | Chưa kết nối cửa hàng thật, không có KPI vận hành thực |

RetailAction RA-01–08 đã đóng ở phạm vi research/demo. RA-02 là model mặc định; RA-03/04/05 là lựa chọn nghiên cứu. SS-01 chốt baseline hệ thống. SS-02 có luồng cấu hình cửa hàng mô phỏng và xem mặt bằng đã lưu trong Digital Twin. [Hướng dẫn SS-02](docs/SMARTSTORE_SS02_STORE_FOUNDATION.md).

## Cấu trúc chính

```text
frontend/       React UI, API client, playback, scenario và review
packages/       Module nghiệp vụ, dữ liệu, CV/tracking/spatial và evaluation
scripts/        Entrypoint CLI, setup, build, test và công cụ nghiên cứu
schemas/        JSON Schema của các contract phiên bản hóa
configs/        Cấu hình model, source, runtime và evaluation đã pin
datasets/       Manifest và fixture metadata; raw/processed chỉ nằm cục bộ
requirements/   Lockfile môi trường Python
tests/          Kiểm thử Node/Python và integration
docs/           Kiến trúc, hướng dẫn và lịch sử quyết định
reports/        Hướng dẫn kết quả cục bộ; generated/ không đưa lên Git
```

[Mô tả chi tiết toàn bộ cấu trúc](docs/REPOSITORY_STRUCTURE.md) · [Baseline hệ thống](docs/SMARTSTORE_SYSTEM_BASELINE.md) · [Giao diện](frontend/README.md)

## Kiểm thử

```powershell
npm --prefix frontend test
node --test tests/retail_modern_data.test.mjs tests/retail_modern_server.test.mjs tests/retailaction_review.test.mjs
npm run validate:manifests
```

Các suite Python/CV yêu cầu **Python 3.12**, dependency từ `requirements/`, FFmpeg và FFprobe. Hướng dẫn: [Environment setup](docs/ENVIRONMENT_SETUP.md) và [Testing](docs/TESTING.md).

Canonical full regression lịch sử RA-06 là **558/603**, còn 45 lỗi quyền ở generated directories. Việc xử lý ACL hiện được chủ dự án tạm hoãn; không đổi quyền, xóa dữ liệu hoặc bỏ guard để làm đẹp kết quả. Các workflow độc lập vẫn tiếp tục phát triển và kiểm thử. Không coi số lịch sử này là kết quả chạy mới.

## Những gì nằm ngoài Git

Video/dataset raw, weights/checkpoints, feature caches, generated reports và journal review chỉ nằm cục bộ. `node_modules/`, `.venv/`, `.tools/`, `frontend/dist/` và cache có thể lớn nhưng phục vụ runtime hoặc có thể tái tạo theo hướng dẫn. Không đưa credential, `.env` hoặc cấu hình agent cá nhân lên GitHub.

Giữ thông tin `real`, `reconstructed`, `synthetic` và nguồn theo từng site. Không nhận diện khuôn mặt, suy nhân khẩu học hoặc liên kết người qua nhiều lượt ghé. License của code, model và dataset là các phạm vi riêng; xem [Research/Open-source register](docs/RESEARCH_AND_OPEN_SOURCE.md), [Third-party notices](frontend/THIRD_PARTY_NOTICES.md).

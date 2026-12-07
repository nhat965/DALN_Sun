# SmartStore

Đồ án liên ngành hỗ trợ quản lý cửa hàng: xem bằng chứng camera, theo dõi nghiệp vụ trong mô phỏng và so sánh phương án vận hành trong một ứng dụng.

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

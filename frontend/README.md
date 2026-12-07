# SmartStore — Giao diện sản phẩm

React + TypeScript + Vite. Shell dùng tiếng Việt, Be Vietnam Pro, palette blue/slate và các component hiện có. Ba chế độ Research/Simulation/Pilot giữ nguồn dữ liệu riêng.

## Build và chạy

Từ thư mục gốc, với Node.js 24:

```powershell
npm ci
npm --prefix frontend ci
npm run frontend:build
npm run product:start
```

Ứng dụng: http://127.0.0.1:18767/app/. Biến `SMARTSTORE_FRONTEND_PORT` thay cổng; `SMARTSTORE_DATA_ROOT` thay root nguồn nếu đã được cấu hình đúng. `frontend/dist` và `node_modules` được tạo cục bộ, không commit. Research cần artifact/media đã pin; Simulation hoạt động từ fixture trong code.

## Mã nguồn

- `src/App.tsx`, `AppShell.tsx`: mode, navigation, selection, evidence drawer và nối workspace.
- `src/business/`: sales, tồn kho/forecast, vận hành, đề xuất và setup/readiness.
- `src/Scenario.tsx`, `ScenarioReplay.tsx`: ba phương án và phát lại kết quả; công thức tính ở `packages/retail_dashboard/`.
- `src/retailaction/`: video hai view, annotation/prediction, model selection, review/history và analytics.
- `src/scene/`, `src/playback/`: Twin/camera, tọa độ hiển thị và clock theo nguồn.
- `src/api.ts`, `types.ts`, `types-ui.ts`: HTTP client, validation response và type UI.
- `src/ui/`, `components/ui/`, `visual/`: primitive/component dùng chung và biểu đồ.
- `start.mjs`: wrapper canonical, loopback static assets và API.
- `scenario-detail.mjs`: dữ liệu phát lại dùng cùng scenario calculations.
- `tests/`: API, playback, journey và RetailAction fixtures.
- `third_party_licenses/`, `THIRD_PARTY_NOTICES.md`: giấy phép/notices phải giữ khi tái sử dụng hoặc phân phối.

## Kiểm tra

```powershell
npm --prefix frontend test
node --test tests/retail_modern_data.test.mjs tests/retail_modern_server.test.mjs
```

[Cấu trúc repository chi tiết](../docs/REPOSITORY_STRUCTURE.md) · [Design](DESIGN.md) · [Product](PRODUCT.md)

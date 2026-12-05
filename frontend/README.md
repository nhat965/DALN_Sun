# SmartStore Visual Intelligence

smartstore-visual-intelligence-20261205-ba95ae68b04a. Source classification: reconstructed UI; synthetic simulation and stress; real Site03 research stays separate.

Giao diện Visual Intelligence là giao diện sản phẩm chính trong repo chuẩn. Từ thư mục gốc, chạy `npm run product:start` để mở `http://127.0.0.1:18767/app/`. Chạy `npm run spatial:citic` để mở thẳng nguồn CITIC trong Digital Twin. UI kế thừa shell, typography, 3D mô phỏng, biểu đồ và các màn nghiệp vụ đã làm trước đó.

Build từ source: chạy `npm ci` ở thư mục gốc, sau đó `npm ci` trong `frontend` và `npm run frontend:build` từ thư mục gốc. Node24 đã được sử dụng. Bản build `frontend/dist` và dependency `node_modules` được giữ ngoài Git. `SMARTSTORE_DATA_ROOT` mặc định là repo chứa frontend; `SMARTSTORE_FRONTEND_PORT` mặc định18767. Bằng chứng nghiên cứu chỉ khả dụng khi có đúng dữ liệu và manifest đã niêm phong. Các route cũ vẫn được chuyển về server legacy, các API mô phỏng tái sử dụng đúng tính toán đã được chấp nhận.

Kiểm tra frontend: `npm --prefix frontend test`. Kiểm tra adapter và server: `node --test tests/retail_modern_data.test.mjs tests/retail_modern_server.test.mjs`. Kết quả hồi quy toàn bộ R1 trước lần sửa UI là558/603,45lỗi môi trường PhysicalAI cũ. Việc giữ liên tục giao diện không thay đổi trạng thái scientific hoặc full-regression đó.

QA stress input is dev-only qa/stress.html, excluded from production dist. In this managed Windows environment dev dependency prebundle fails ancestor access; use production stress build: node node_modules/vite/bin/vite.js build --config qa/vite.stress.config.mjs --configLoader native. The report serve-stress.mjs helper serves it at18888 while product18884 runs. Never interpret1000overlapping copies as production population.

See DESIGN.md, .impeccable/design.json, THIRD_PARTY_NOTICES.md and [delivery report](../../../reports/generated/smartstore-visual-upgrade/20261205-github/VISUAL_UPGRADE_REPORT.md). License metadata MIT for react-remove-scroll-bar2.3.8 has an exact-release-text gap explicitly documented in notices. No inference, training, deployment, business action, push or merge.

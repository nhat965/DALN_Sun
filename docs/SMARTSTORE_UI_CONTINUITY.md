# SmartStore — giữ liên tục giao diện khi tích hợp R1

R1 ban đầu được đưa vào giao diện Twin legacy có sẵn trong repo D. Bản React Visual Intelligence đã được làm và nghiệm thu trước đó vẫn nằm ở candidate riêng, nên đường mở R1 dẫn tới giao diện cũ. Việc chọn nền giao diện đó không đúng với thiết kế người dùng đang tiếp tục sử dụng.

Giao diện sản phẩm chính hiện dùng lại Visual Intelligence: sidebar xanh/slate, font Be Vietnam Pro, các màn nghiệp vụ, tổng quan và Digital Twin3D mô phỏng. Phần CITIC được thêm vào cùng giao diện, trong nguồn Nghiên cứu, với bộ chọn riêng CITIC/Site03. Twin và Camera dùng chung đồng hồ theo nguồn. Đổi dataset đặt lại lựa chọn và thời gian; dữ liệu, mặt bằng và KPI của các nguồn không được trộn.

Từ `D:\Đồ án liên ngành`:

```powershell
npm run product:start
# http://127.0.0.1:18767/app/
```

Để mở thẳng CITIC:

```powershell
npm run spatial:citic
# http://127.0.0.1:18767/app/?source=RESEARCH&dataset=citic#twin
```

Nếu cần dựng lại frontend, chạy `npm ci` trong `frontend`, rồi `npm run frontend:build` từ thư mục gốc. Bản build và dependencies được giữ ngoài Git. `frontend/start.mjs` chỉ phục vụ asset cho phép trên loopback và ghép các API mô phỏng đã có với server R1 hiện hữu. Các route legacy tiếp tục hoạt động; không thay hợp đồng hay ngưỡng mô hình.

CITIC dùng mặt bằng2D đúng nguồn, vùng phủ công bố, quỹ đạo theo camera, heatmap và thời lượng quan sát trong phòng. Camera hiển thị JPEG thật đã kiểm hash, box theo tọa độ ảnh gốc và chỉ số khung nguồn0-based (ví dụ261, PTS133632). Vị trí không hợp lệ vẫn là null. Không tạo cửa hàng3D giả cho nguồn CITIC; phần3D bán lẻ mô phỏng vẫn mang nhãn synthetic. Đồng bộ vật lý và độ chính xác vẫn chưa được đánh giá độc lập.

Bằng chứng sửa giao diện gồm11test frontend,4test adapter/server và7kiểm tra Chrome độc lập ở desktop/mobile. Fingerprint tổng quan giữ nguyên font, màu,12mục điều hướng, các chỉ số và cấu trúc nội dung của bản Visual Intelligence trước;10payload API mô phỏng giữ nguyên hash. Khung261, khung32 bị thiếu vị trí, chuyển camera/dataset, phát2×, dừng, bước và dữ liệu thiếu/bị sửa đều được kiểm tra.

Kết quả Phase0 của R1 trước lần sửa giao diện vẫn là558/603 với45lỗi môi trường PhysicalAI đã ghi nhận; không dùng kết quả giao diện để đổi full-regression hoặc scientific thànhPASS. Báo cáo và ảnh: `reports/generated/smartstore-r1/20261205-ui-continuity/QA-UI-CONTINUITY.md`.

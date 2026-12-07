# SmartStore SS-07 · Điều hướng, nguồn và ngữ cảnh

Khởi động bằng `npm.cmd --prefix frontend run build` và `npm.cmd run product:start`. Trang đầu `http://127.0.0.1:18767/app/#overview` cho phép chọn một trong ba chế độ nguồn. Tổng quan Simulation lấy số liệu từ SS-05 và SS-06. Các đề xuất nhân sự, tồn và quầy mở đúng kịch bản. Màn Nghiên cứu chỉ hiển thị các site và bản ghi đủ điều kiện. Pilot trình bày yêu cầu kết nối.

| Phạm vi | URL ví dụ | Hành vi |
| --- | --- | --- |
| Xem hoạt động bán lẻ | `/app/?start=0&end=120&zone=product-featured&sku=VN-BANH-01#retail` | Giây mô phỏng, cửa sổ half-open. Chuyển sang Behavior dùng cùng zone/window/layout khi có. |
| Phân tích camera | `/app/?source=RESEARCH&dataset=citic&camera=HallWide&start=259&end=264#behavior` | Window theo frame trên camera đã chọn. Mở Twin tại frame đầu của window hoặc đoạn quỹ đạo đã chọn. |
| Phát lại camera | `/app/?source=RESEARCH&dataset=citic&camera=HallWide&frame=261#twin` | PTS thuộc bản ghi offline. Lớp box, vệt, điểm chiếu, vùng phủ và mật độ điều khiển riêng. |
| So năng lực quầy | `/app/?checkout.counters=1&checkout.serviceSeconds=35#what-if-checkout` | Luôn dùng toàn [0,240) giây của fixture quầy. Cửa sổ POS không lọc engine. |
| Thử nhập hàng | `/app/?sku=VN-MAT-01&inventory.sku=VN-MAT-01&inventory.etaDays=0#what-if-inventory` | Phương án theo ngày kinh doanh. Kết quả giữ SKU và tham số đã tính theo URL. |
| Bản bố trí lưu | `/app/?layout=saved&revision=1#behavior` | Yêu cầu đúng bản. Dùng tải lại để chọn bản mới nhất. Bố trí đã chỉnh vẫn cần gate riêng cho POS/What-if. |

Chuyển màn thêm mục vào lịch sử trình duyệt. Tham số đã áp dụng trên từng màn cập nhật mục hiện tại. Back/Forward đọc lại mode, nguồn và các tham số tương thích. Đổi source mở ngữ cảnh của nguồn mới. Mã quỹ đạo camera-local chỉ tồn tại trong phiên xem. Dữ liệu cửa hàng không được ghi khi reset hoặc chạy thử. URL lạ hiện đường dẫn về Tổng quan.

Điều hướng chính có Cửa hàng, Kinh doanh và Thiết lập. Các route chưa thay tên vẫn khả dụng. Nhóm Kinh doanh dùng chung tab Bán hàng, Phân tích kinh doanh, Tồn kho và Vận hành. Phát lại What-if chi tiết giữ đường dẫn `#what-if-replay-*`. Nguồn CITIC, Site03 và RetailAction tiếp tục dùng các trang và giới hạn riêng. Layout r1 chỉ phân loại lại quỹ đạo R11 tại cùng site và giữ các ngưỡng nghiệp vụ của fixture.

Đối với quầy 3–4, giao diện phân biệt số quầy trong giả định với hai vị trí biểu diễn trên mặt bằng mẫu. Kịch bản bố trí đổi điểm quảng bá trên hai đích cố định của đồ thị R11. Kịch bản nhân sự xếp ưu tiên khung thay vì xác định biên chế. Công thức và API SS-03–06 được giữ nguyên. Xem hồ sơ nghiệm thu SS-07 để tái hiện các luồng và kiểm số liệu.

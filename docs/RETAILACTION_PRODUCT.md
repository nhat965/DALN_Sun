# RetailAction trong SmartStore

Asset classification `synthetic` for this product guide. RetailAction video and publisher annotations are `real`. The workspace consumes the pinned RetailAction revision `49cb590723db921a4bd5a38adea92f6abd3f7a00` through the local SmartStore research bridge.

## Mở và xem bằng chứng

1. Chạy `npm run product:start` tại kho dự án. Mở [Hành vi tương tác](http://127.0.0.1:18767/app/#retailaction) hoặc chọn **Hành vi tương tác** trong điều hướng sản phẩm. SmartStore mở chế độ **Nghiên cứu**.
2. Mở **Xem bằng chứng**. Explorer bắt đầu ở mẫu `validation/000000`. Tìm bằng mã gốc hoặc lọc theo các thao tác có nhãn, mẫu không có nhãn hoặc dữ liệu góc nhìn bị thiếu. Tập huấn luyện và tập kiểm thử chỉ xuất hiện trong số liệu tổng quan.
3. Chọn **Nhãn dữ liệu** hoặc **Dự đoán AI** và chọn một hàng kết quả. Khi có khoảng nhãn, trình phát chuyển đến điểm bắt đầu. Hai video dùng cùng tỷ lệ tiến độ bản mã hóa. Điều khiển **Bước khung theo** chọn góc nhìn tham chiếu để tiến/lùi.
4. Mở **So sánh nhãn và AI** để đối chiếu cùng mẫu, đổi góc nhìn đầu vào mô hình và trở lại video của một kết quả cụ thể. Mô hình CPU thử nghiệm dự đoán loại thao tác, khoảng và điểm chạm. Khoảng hoặc tọa độ chưa có được ghi rõ ở từng góc nhìn.
5. Mở **Thống kê** để đọc số liệu backend cho tập kiểm định hoặc mẫu đang xem. Số liệu nhãn và dự đoán giữ riêng từng kênh. Tổng hợp toàn bộ tập kiểm định dùng kết quả của mô hình hai góc nhìn.

Góc nhìn 1 và 2 là hai crop xếp hạng của cùng một mẫu. File mã hóa giữ nguyên tổng số khung đã xác minh. Tiến độ hiển thị ước lượng vị trí khung theo thời lượng clip. Phép quy đổi khoảng nhãn của nhà phát hành đến khung/giây nguồn và đồng bộ vật lý vẫn chưa xác minh. Điểm chạm được vẽ trong hệ tọa độ ảnh 600 × 600 với trục x sang phải và y xuống dưới. Điểm từ nhãn gắn với khoảng của chính nhãn đó. Điểm mô hình chỉ xuất hiện khi đầu ra có tọa độ khả dụng.

## Nguồn và trạng thái

Workspace gọi ba endpoint GET do bridge quản lý. `overview.json` cung cấp revision, số mẫu/video/thao tác, chất lượng và phạm vi thử nghiệm. `samples.json?split=validation` cung cấp danh sách bằng chứng. `sample.json?split=validation&sample=<id>` cung cấp hai góc nhìn, hai kênh sự kiện riêng, trạng thái mô hình và thống kê theo mẫu. Bộ chọn mô hình gửi `model=rank0` hoặc `model=rank1` cho hai góc nhìn đơn. Lựa chọn hai góc nhìn dùng mặc định đã đăng ký của bridge.

Frontend chấp nhận URL media cùng nguồn có đúng split, sample và rank của bản ghi. Video gặp lỗi hoặc không có link khả dụng hiển thị trạng thái tại từng góc nhìn. Một phản hồi sai phạm vi hoặc yêu cầu lỗi hiển thị trạng thái có thể thử lại. Kênh dự đoán không khả dụng hiển thị nguyên nhân, không diễn giải thành không có thao tác. Tỷ lệ thống kê dự báo dùng mẫu trong phạm vi backend công bố.

Phạm vi hiện tại là nghiên cứu trên clip tuyển chọn. Mặt bằng, định danh cửa hàng, định danh người và giao dịch bán hàng chưa có trong nguồn dữ liệu. Chỉ số thử nghiệm mô hình dùng giao thức kiểm định nội bộ. Kiểm định tập test, hiệu quả vận hành, độ chính xác vật lý và nghiên cứu người dùng vẫn chưa được thực hiện trong RA02-08.

## Kiểm tra frontend

Từ canonical root, chạy `npm --prefix frontend run build` và `npm --prefix frontend test`. Kiểm tra nhanh logic bằng `node --test frontend/tests/retailaction.test.mjs`. Nhật ký RA02-08 ghi kết quả thực tế và phạm vi của bản dựng thử.

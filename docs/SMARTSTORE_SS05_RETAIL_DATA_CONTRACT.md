# SS-05 · Hợp đồng dữ liệu bán lẻ

Mở **Bán hàng → Phân tích kinh doanh** trong SmartStore. Màn hình đọc sổ POS, hiện diện và vị trí SKU cùng phạm vi fixture. Chọn `[start,end)` theo giây mô phỏng, chọn khu vực trên mặt bằng, rồi mở SKU, tồn và lịch dự báo. Nút **Mở phân tích hiện diện** mang cửa sổ, vùng và lựa chọn bố trí sang SS-04. Cấu hình lưu dùng bản mới nhất. Navigation trong phiên ghi nhớ lựa chọn, đổi nguồn đặt lại bộ lọc.

## API v1

`GET /store/retail-context.json?mode=SIMULATION&start=0&end=120&layout=fixture&zone=product-featured&sku=VN-BANH-01`

- Phản hồi xác định bằng `schemaVersion: 1` và `metricVersion: "1.0.0"`. `scope` mô tả POS/vị trí, `behaviorScope` mô tả bản hình học dùng phân loại hiện diện. `selected` ghi lại SKU/vùng của yêu cầu. Lựa chọn này xác minh mã và giữ ngữ cảnh, các tổng cấp cửa hàng tiếp tục bao phủ toàn bộ cửa sổ.
- `mode` bắt buộc. `start` mặc định 0, `end` mặc định 240, `layout` nhận `fixture` hoặc `saved`. `store`, `floor`, `clock`, `fixture`, `currency`, `unit` và `revision` là ràng buộc tùy chọn xác minh giá trị chính xác. `revision` ràng buộc revision của bố trí đã chọn. `sku` phải có trong danh mục; `zone` phải có trên mặt bằng đã chọn.
- 400 ứng với bộ lọc sai, lặp, ngoài miền hoặc ID chưa biết. 409 ứng với khóa nguồn, đơn vị hay revision không tương thích. 503 ứng với thiếu hoặc hỏng nguồn bắt buộc. Lỗi tồn kho riêng giữ `sales`, trả `inventory.status: UNAVAILABLE`, `throughSeconds: null` và danh sách trống. Lỗi lịch dự báo riêng ghi trên SKU.
- `RESEARCH` và `RETAIL_PILOT` trả 200 với thông báo `UNAVAILABLE`. Payload chỉ có schema, mode, status và message. Endpoint dùng cổng loopback, same-origin, GET và no-store của server hiện tại.

## Nguồn, cửa sổ và phép ghép

| Nguồn | Scope | Kỳ, thời gian và đơn vị |
| --- | --- | --- |
| R11 hành trình có seed 2026, vị trí front · synthetic | `r12-synthetic-store/floor-main`, `r11-graph-v1-seed-2026-front`, hình học SS-02 | `sim-clock-v1`, mẫu mỗi giây, mặt bằng mét `r11-floor-metres`, timebase 1/1 |
| R12 POS và vị trí SKU · synthetic | Cùng cửa hàng, tầng, fixture, bố trí `r11-graph-v1` revision 0 và placement `r12-static-placements-v1` | Biên lai ở giây nguồn. VND nguyên, mỗi lượng tính theo sản phẩm |
| R12 số dư · synthetic | Cùng sổ, SKU và kỳ fixture đầy đủ | Kết kỳ tại 240 s. Nhập là tổng cả kỳ, thiếu thời điểm nhận từng lô |
| R13 lịch bán và ETA · synthetic | Cùng sản phẩm, xác minh neo số dư 240 s | Lịch kinh doanh `Asia/Ho_Chi_Minh`. 28/11–04/12/2026, mốc dự báo 05/12/2026. Neo số dư xác định kỳ đầu vào của mô hình. Chưa có quy đổi tuyệt đối từ giây mô phỏng sang ngày |
| CITIC Capture 3 · real/reconstructed | Sảnh nghiên cứu HA, HallSeg hoặc HallWide | PTS từng camera. Analytics dựng từ dự đoán đã pin. Commerce không khả dụng trong scope nghiên cứu |

Cổng ghép xác minh mode, provenance, store/floor, fixture, layout và placement revision, tọa độ, clock và timebase, cửa sổ, coverage, tiền tệ, đơn vị bán. `AVAILABLE` nghĩa là đủ điều kiện đặt các tổng cạnh nhau. Với bố trí lưu revision khác 0, `compatibility.status: INCOMPATIBLE` và các trường liên kết cấp vùng trả null/rỗng. Sổ POS, tồn và bảng SKU của fixture vẫn mang scope revision 0. Vùng chỉnh sửa phân loại lại các mẫu sẵn có. Dòng di chuyển giữ nguyên.

## Phép tính và trạng thái

| Trường | Phép tính |
| --- | --- |
| `sales` | Lọc biên lai theo `start <= seconds < end`. Tổng tiền ghi trên POS bằng tổng lượng × giá dòng. Bình quân làm tròn đến VND trên số biên lai. Khi cửa sổ đủ dữ liệu và trống, số biên lai, số dòng, số lượng và tổng bằng 0, bình quân null. Thuế, hoàn, chiết khấu, net và category của R12 thiếu trường gốc nên null hoặc unavailable |
| `inventory` | Số dư cuối kỳ bằng đầu kỳ + tổng nhập − tổng bán. Số dư âm hoặc record thiếu bị từ chối. Tồn thấp khi dương và ≤2, hết hàng khi bằng 0. Trạng thái áp dụng snapshot 240 s |
| `placements`, `catalog`, `mapping` | Dùng vùng sản phẩm và kệ SS-02 revision 0, cùng SKU và hiệu lực bao phủ cửa sổ. Một SKU đặt ở nhiều kệ trong một vùng được cộng một lần cho vùng. Nhiều vùng hoặc thiếu vị trí giữ nguyên tổng ở cửa hàng và bỏ phân bổ cho vùng |
| `behavior` | Dùng SS-04. Hiện diện trung bình là tổng track-mẫu chia số mẫu đã xử lý. Dwell cộng các cặp hợp lệ kề nhau cùng vùng. Heat cộng các khoảng hợp lệ vào ô. Cửa sổ dữ liệu có mẫu số riêng |
| `behavior.zones[].associatedSkuSalesMinor` | Tổng tiền cấp cửa hàng của SKU có một vùng đặt đủ điều kiện. Chỉ là liên kết theo vị trí trưng bày. Không có mã biên lai hoặc mã quỹ đạo trong kết quả. Conversion `NOT_APPLICABLE` |
| `catalog[].forecast` | Dùng trung bình trượt 3 ngày đã quan sát, làm tròn dự báo ngày theo quy ước R13, nhân cho horizon 7 ngày. Target là số lượng bán synthetic. Bỏ ứng viên ngày nếu actual hoặc một trong 3 ngày trước thiếu coverage hoặc stockout |
| `evaluation` | Rolling-origin một bước, đối chứng ngày trước trên cùng các ngày test. MAE = trung bình sai số tuyệt đối; WAPE = tổng sai số tuyệt đối / tổng actual; bias = trung bình dự báo trừ actual. Nếu không có origin, `INSUFFICIENT_DATA`. WAPE null khi actual sum = 0. Mẫu số là số ngày, không phải số giao dịch |
| `replenishment` | Thiếu ròng = max(0, dự báo ngày × lead time − tồn đầu kỳ − inbound có ETA trong kỳ). ETA đúng biên phải được loại. Thiếu trước ETA tính riêng trong các ngày chờ đã giới hạn trong lead time. Mô hình xem nhận hàng trước nhu cầu trong ngày, thiếu trước ETA có thể tồn tại dù thiếu ròng bằng 0. Đây là đầu vào kịch bản |
| `checkout` | `FIXTURE_ONLY`, xuất 23 lượt đến quầy và các bin nguồn trên toàn `[0,240)`, bản 0. So sánh 1/2 quầy 45 s mỗi lượt, FCFS, hàng chờ đầu kỳ bằng 0. Phân tích này độc lập với cửa sổ POS tùy chọn |

Khi `AVAILABLE`, giá trị số 0 biểu thị phép đếm hoặc số dư đo được. `UNAVAILABLE` biểu thị nguồn thiếu hoặc không qua xác nhận. `INCOMPATIBLE` biểu thị các tổng tồn tại riêng nhưng thiếu cùng scope ghép. Việc đánh giá attributions vật lý, dự báo thật và tác động can thiệp ở trạng thái `NOT_EVALUATED`. Dữ liệu và số đo SS-05 có thể tái kiểm từ hồ sơ chạy và kiểm thử Node/Chrome.

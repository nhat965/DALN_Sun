# SS-06 · Hợp đồng quyết định và What-if

Mở **Thử phương án** trong SmartStore. Có bốn nhóm gồm Quầy thanh toán, Nhập hàng, Nhân sự và Bố trí trưng bày. Các lựa chọn hiện tại dùng trong phiên. Nút đặt lại đưa tham số thử về gốc. Khi đi từ kết quả về nguồn, ứng dụng mở phạm vi fixture [0,240) giây và giữ SKU hoặc vùng tương ứng nếu có. Các trang phát lại chi tiết của What-if trước đây vẫn có thể mở từ từng so sánh.

## API v1

`GET /store/decision-context.json?mode=SIMULATION&kind=checkout&counters=2&serviceSeconds=45&objective=waiting`

Phản hồi `schemaVersion: 1`, `metricVersion: "1.0.0"`, decision ID và kind. `scope`/ `behaviorScope` dùng bộ khóa SS-05. Cửa hàng `r12-synthetic-store`, tầng `floor-main`, tọa độ `r11-floor-metres`, fixture `r11-graph-v1-seed-2026-front`, clock `sim-clock-v1`, graph `r11-graph-v1`, layout 0, placement `r12-static-placements-v1`. Provenance synthetic. Coverage [0,240) đã qualify. Cửa sổ giây là phạm vi nguồn. Inventory dùng ngày kinh doanh riêng.

### Tham số

| Kind | Tham số thử | Mục tiêu được chọn | Đơn vị yêu cầu nếu cung cấp |
| --- | --- | --- | --- |
| `checkout` mặc định | `counters=1..4`, `serviceSeconds=10..120`. Thử mặc định 2 quầy, 45 giây | `waiting` giảm chờ cuối kỳ, `completed` tăng lượt hoàn tất | `arrivals` |
| `inventory` | `sku` thuộc catalog, mặc định BANH. `etaDays=0..30`, `dailyDemand=0..100`, `orderQuantity=1..100`. Thử mặc định cùng tham số gốc, có thể chọn sớm, trễ, đổi nhu cầu hay lượng đơn mới | `unmet` giảm lượng thiếu, `stockout` giảm ngày thiếu | `items` |
| `staffing` | `bin=0\|60\|120\|180` theo mốc bắt đầu. Gốc [0,60), mặc định thử khung có lượt vào cao nhất | `arrivals` xác định ưu tiên theo lượt vào. Khung đồng hạng xếp theo giờ bắt đầu | `arrivals` |
| `layout` | `placement=front\|rear`. Gốc front, thử mặc định rear | `exposure` tăng tiếp xúc mô hình, `distance` giảm quãng đường | `metre` |

`mode` bắt buộc. Có thể ràng buộc `store`, `floor`, `fixture`, `clock`, `start=0`, `end=240`, `layout=fixture|saved`, `revision`, `placementRevision` và `zone` theo nguyên tắc SS-05. `zone` dùng để kiểm và truyền lựa chọn, không lọc kết quả quầy hoặc đồ thị. Layout saved được chấp nhận khi đang ở bản 0. Saved khác bản 0 trả 409. Query trùng, SKU/vùng lạ, tham số ngoài miền hay objective lạ trả 400. Xung đột scope trả 409. Nguồn bắt buộc không hợp lệ trả 503. Thiếu riêng tồn hoặc forecast trả `UNAVAILABLE` không có đề xuất. Research và Pilot chỉ trả trạng thái unavailable. API chỉ đọc từ loopback cùng origin và `Cache-Control: no-store`.

### Kết quả

`baseline`, `candidate` có parameters và metrics. Checkout thêm profile tổng hợp theo mốc. Inventory thêm từng ngày, ETA và shipments cuối kỳ. Staffing có bảng bins và vùng ưu tiên quan sát. Layout trả hai bản đồ và vùng đích. `comparison` có absolute = thử trừ gốc, relative = delta chia gốc với mẫu số khác 0 và giá trị hai bên hợp lệ. `constraints` công bố scope và miền tham số. `objective` định hướng metric chính. `recommendation` gồm evidence, problem, action, modeled effect, trade-off, quy tắc mức ưu tiên, assumptions, limitations và humanReview. Mục tiêu được so sánh theo một metric, các đánh đổi hiển thị riêng. Chi phí, nhu cầu xếp ca và hiệu quả hiện trường không có kết quả tối ưu.

## Quy tắc mô phỏng

**Quầy.** FCFS, quầy đồng nhất, hàng chờ gốc bằng 0 và giả định 0 lượt rời hàng. Nhận lượt trong [0,240), bắt đầu trước cutoff, hoàn tất tính tới hết giây 240. Tổng đến = hoàn tất + đang phục vụ + còn chờ. Chờ trung bình/median/P95 thuộc nhóm đã bắt đầu; P95 cần ít nhất 20 lượt. Lượt chưa bắt đầu bị kiểm duyệt chờ tại cutoff. Busy duration cộng thời gian hoạt động thực của từng quầy trong kỳ. Công suất danh nghĩa tính floor(horizon/service) × số quầy khi có việc liên tục. Lịch mở thêm quầy giữa kỳ chưa hỗ trợ.

**Tồn.** Tồn tại giây 240 là neo cho kỳ ngày. Forecast proxy MA3 chốt 05/12/2026 Asia/Ho_Chi_Minh, kỳ 7 ngày, lead time 3 ngày, điểm đặt 5 và gốc đặt 8 sản phẩm/lần. Nhận đầu ngày → đáp ứng trong khả năng → ghi lượng thiếu mất bán → tính vị thế tồn gồm tồn thực và pending → đặt bổ sung khi vị thế ≤ điểm đặt. Tồn cuối = tồn đầu + nhận − đáp ứng. Nhu cầu = đáp ứng + thiếu. ETA đúng biên kỳ giữ pending. Chỉ nhận trong offset trước lead time để tính thiếu ròng, theo công thức SS-05. Thiếu trước ETA trong kỳ chờ và tổng lượng thiếu mô phỏng tính riêng với thiếu ròng. Tham số lượng đặt tác động đến đơn bổ sung mới. Chuyến đã lên lịch giữ lượng gốc.

**Nhân sự.** So sánh hai khung quan sát 60 giây đã ghi trong fixture. Lượt vào, occupancy và đến quầy được ghi ở các nguồn tương ứng. Xếp khung theo lượt vào để quản lý tiếp tục kiểm tra. Chưa có roster, workload, năng lực hay chi phí cùng đơn vị để tính số người.

**Bố trí.** SS-04 tính lại membership trên đường đi đã có khi vùng thay đổi. SS-06 so sánh front/rear bằng cách đổi đích quảng bá và sinh tuyến trong cùng đồ thị R11, cùng seed 2026, lịch đến, hình học và shelf placements. R14 kiểm đồ thị và tuyến với fixture nội thất. Route engine yêu cầu đúng layout/placement revision 0, toàn bộ tuyến gốc, topology, bounds, reachability và vị trí hợp lệ. Tái mô phỏng trên đồ thị đã sửa chưa có nguồn đủ điều kiện. Kết quả không có sales, định danh khách hay đo tác động vật lý.

Mọi kết quả phục vụ xem xét offline. Chạy phương án không ghi cấu hình, sổ bán, tồn thật, lịch nhân sự hay đơn đặt hàng. Các tham số giả định được giữ trong phiên.

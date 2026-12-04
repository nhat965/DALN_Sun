# SmartStore · Business Dashboard 02

## Mở ứng dụng

```powershell
node packages/retail_dashboard/server.mjs --product
```

Mở `http://127.0.0.1:18767/product/`. Chế độ mô phỏng chạy với Node và các dependency sẵn có của repository. Không cần artifact nghiên cứu cục bộ để mở mô phỏng. Lệnh không có `--product` vẫn mở Dashboard 01. [Định hướng sản phẩm](SMARTSTORE_PRODUCT_ROADMAP.md)

| Chế độ | Nguồn và nội dung |
|---|---|
| `SIMULATION` | Fixture xác định `retail-floor-simulation-v1`, hiển thị `SIMULATED_DATA` trên mọi màn hình. Mặt bằng 12 × 8 m, cửa vào/ra, ba vùng sản phẩm, checkout, lối đi, quỹ đạo và chỉ số tính lại từ fixture. |
| `RESEARCH` | Dashboard 01 và Camera Replay của Site03 khi bundle đã xác minh có sẵn. Khối nghiên cứu Scene041 chỉ hiển thị điểm đọc từ evidence sealed và gắn nguồn ảnh synthetic. Các nguồn nghiên cứu có cửa sổ và phạm vi riêng. |
| `RETAIL_PILOT` | Trạng thái chưa kết nối và danh mục đầu vào cần chuẩn bị. Không hiển thị KPI hay cho phép nhập dữ liệu chưa được cấp quyền. |

Mỗi chế độ có payload riêng. Server loopback chỉ phục vụ các tuyến cố định và JPEG Site03 nằm trong manifest đã pin. Replay2D và PhysicalAI được dùng lại từ evidence đã có. Không mở raw video hay đưa Scene041 vào analytics cửa hàng. Bộ fixture chưa cần giả lập POS hay tồn kho. Quầy checkout trong mặt bằng biểu thị một vùng quan sát, chưa định nghĩa hàng đợi và giao dịch.

```mermaid
flowchart LR
  F[Fixture SIMULATED_DATA] --> C[Trajectory ẩn danh và mẫu theo giây]
  C --> P[P2-04 membership, dwell, transitions và occupancy]
  P --> A[Chỉ số vùng, floor heatmap và flow]
  C --> A
  A --> I[Quy tắc có điều kiện]
  A --> S[Dashboard SIMULATION]
  I --> S
  R[Site03 evidence đã pin] --> RS[RESEARCH: Dashboard 01 và Camera Replay]
  E[Scene041 sealed detection evidence] --> RS
  K[Readiness camera, layout, labels và quyền] --> RP[RETAIL_PILOT: chưa kết nối]
```

## Những gì fixture đo được

- **Đối tượng và khung quan sát.** Bốn hành trình `sim-A`–`sim-D`, nhãn chỉ có nghĩa trong phiên fixture, lấy mẫu đầy đủ mỗi giây từ t=0 đến t=16. Lượt có mặt tại một giây gồm tất cả subject fixture đang có mẫu trên mặt bằng, kể cả ngoài vùng đặt tên. Giá trị 0 ở hai đầu là mẫu trống đã biết. Occupancy trung bình dùng 17 mẫu, gồm hai đầu, khác mẫu số khoảng thời gian dùng cho tổng giây-người. Đỉnh là 4 lượt đồng thời.
- **Heatmap.** Ô 1 × 1 m. Mỗi cặp mẫu liên tiếp trong cùng quỹ đạo đóng góp số giây của khoảng vào ô chứa điểm đầu. Tổng là **44 giây-người** phân bố trên **13 ô**. Phương pháp dùng điểm đầu, không nội suy đường đi trong một giây, và không cộng thời gian sau mẫu cuối.
- **Customer flow.** Mỗi cặp mẫu liên tiếp thuộc hai ô khác nhau đóng góp một lượt có hướng. Flow có **25 khoảng di chuyển và 14 cạnh có hướng**. Các cạnh chỉ biểu thị hai ô quan sát được. Các đoạn đứng cùng ô vẫn đóng góp vào heatmap.
- **Zone visits và dwell.** Một visit là một đoạn mẫu liên tục cùng vùng của một chủ thể, kể cả đoạn chỉ có một mẫu. Dwell chỉ cộng giây từ hai đầu khoảng liên tiếp cùng vùng qua P2-04. Số giây trung bình chia trên tất cả visit quan sát, gồm visit một mẫu với 0 giây quan sát được. Mốc đầu/cuối là mẫu quan sát, không phải thời điểm cắt biên chính xác. Nếu visit chạm đầu/cuối quỹ đạo, có cờ giới hạn quan sát ở đầu/cuối. Engagement bằng số chủ thể fixture quan sát trong vùng chia 4.
- **Zone transition matrix.** Đếm chuyển trực tiếp giữa hai vùng được đặt tên trong hai mẫu liền kề. Một mẫu ở lối đi không tên ngắt phép đếm chuyển trực tiếp. Có **12** chuyển trực tiếp gồm cửa vào→trưng bày 4, trưng bày→thiết yếu 3, thiết yếu→checkout 1 và checkout→cửa ra 4. Tổng chuyển vùng có mẫu số khác flow theo ô.

| Vùng | Visit quan sát | Chủ thể fixture | Dwell quan sát (s) | Engagement |
|---|---:|---:|---:|---:|
| Cửa vào | 4 | 4 | 2 | 100% |
| Trưng bày | 4 | 4 | 5 | 100% |
| Thiết yếu | 3 | 3 | 2 | 75% |
| Hàng chuyên biệt | 1 | 1 | 2 | 25% |
| Checkout | 4 | 4 | 8 | 100% |
| Cửa ra | 4 | 4 | 5 | 100% |

QA tính độc lập từ các mẫu đã ấn định và kiểm tra kết quả runtime. Các giá trị trên là ground truth của fixture theo định nghĩa lấy mẫu đã công bố. Chúng kiểm tra số học, cách xử lý biên và cách hiển thị. Chúng chưa cho biết sai số camera, hiệu quả vận hành hay tác động tài chính. [Ngữ nghĩa P2-04](ANONYMOUS_SPATIAL_ANALYTICS.md)

## Hỗ trợ quyết định

Mỗi gợi ý chứa KPI, đơn vị, cửa sổ, lý do, ngưỡng áp dụng, giới hạn và phép đánh giá sau can thiệp. Các ngưỡng dưới đây dùng để kiểm thử logic trên fixture. Chúng chưa được thẩm định ở cửa hàng thực và chỉ chạy với provenance `SIMULATED_DATA`. Bộ quy tắc không xuất gợi ý nếu thiếu timeline occupancy đầy đủ hoặc có dưới bốn chủ thể fixture đủ điều kiện.

| Quyết định thử | KPI kích hoạt trên fixture | Đo khi chuyển sang pilot được duyệt |
|---|---|---|
| Vị trí trưng bày | Vùng sản phẩm dẫn đầu có engagement ≥75%. Hàng nổi bật đạt 4/4. | So sánh engagement và dwell với thời gian quan sát và khung giờ tương đương. Báo khoảng bất định. |
| Phân bổ nhân viên | Occupancy đỉnh ≥4. Mẫu đầu đạt 4 ở t=6. | Đo thời gian phản hồi và khối lượng công việc trên ca có nhịp khách tương đương. |
| Hướng dẫn lưu lượng | Một hướng trực tiếp từ cửa vào có ≥3 lượt và chiếm ≥75%. Hướng tới hàng nổi bật đạt 4/4. | Đo mật độ và thời gian qua lối, cùng với nhãn ùn tắc và độ phủ. |
| Checkout | ≥3 lượt có mặt trong ≥3 mẫu liên tiếp. Fixture đạt ở t=9–11. | Đo thời gian từ vào hàng đến bắt đầu phục vụ và năng lực quầy, kèm nhịp khách đến. |
| Khu ít được ghé | Engagement vùng sản phẩm ≤25%. Hàng đặc sản đạt 1/4. | Thử thay chỉ dẫn, kiểm tra che khuất rồi so sánh lượt ghé trên cùng điều kiện quan sát. |

Những phép thử này cần mốc trước/sau hoặc nhóm đối chứng phù hợp. Doanh thu, conversion và lợi nhuận chỉ được báo khi có nguồn tài chính cùng phạm vi và thiết kế kiểm chứng được duyệt.

## Retail Pilot readiness

| Đầu vào | Điều kiện trước khi sử dụng | Chỉ số được mở sau kiểm chứng |
|---|---|---|
| Quyền sử dụng và riêng tư | Chọn cửa hàng được cấp phép, mục đích và điều khoản nghiên cứu rõ ràng. Xác định lưu trữ, quyền vai trò, làm mờ khi trình chiếu, thời hạn xóa và giới hạn liên kết. Giữ ID trong một phiên. | Điều kiện chung cho mọi KPI thực. |
| Camera và đồng hồ | Kiểm tra độ phủ cửa ra/vào, lối đi và checkout, cùng với che khuất theo ca, trường nhìn và frame xử lý thành công/rỗng/mất. Kiểm tra PTS, drift và đồng hồ chung khi gộp camera. | Lượt vào và occupancy trong phạm vi có bằng chứng. |
| Mặt bằng và calibration | Bản vẽ đúng site hoặc bản dựng có nhãn, kích thước và kiểm tra đăng ký ảnh–sàn. Lưu hướng cửa, vùng sản phẩm, checkout, ranh giới, overlap và vùng mù. Đo sai số độc lập. | Heatmap, dwell, journey, zone engagement và flow theo đơn vị xác minh được. |
| Annotation độc lập | Đếm tay lượt có hướng và thời điểm. Gán nhãn vào hàng, bắt đầu và kết thúc phục vụ. Ghi coverage, lỗi và đồng thuận người gán nhãn. Giữ phiên/site đánh giá độc lập. | Sai số lượt đếm, thời gian chờ và chỉ số theo giờ mở cửa so với nhãn chuẩn. |
| POS và tồn kho | Hợp đồng chỉ lấy trường cần thiết: cửa hàng, mốc thời gian/múi giờ, giao dịch hợp lệ và hoàn trả, danh mục sản phẩm, snapshot tồn và bổ sung. Đồng bộ cửa sổ, metadata và thời hạn lưu. | Conversion khi mẫu số lượt vào tương thích, giao dịch, doanh thu và thiếu hàng theo nguồn có thẩm quyền. |

Site03 cho prototype nghiên cứu ẩn danh và Replay2D, thiếu mặt bằng và nhãn vận hành. Scene041 là kho synthetic phục vụ đánh giá detection. Nếu lựa chọn nguồn mới, ưu tiên một pilot bán lẻ có mặt bằng và nhãn độc lập, hoặc footage bên thứ ba chỉ sau khi xác minh quyền và thành phần. Không cần tải thêm dữ liệu để kiểm thử bộ sản phẩm mô phỏng. [Khảo sát dataset](DATASET_FEASIBILITY_REPORT.md) · [Quyền riêng tư và security](PRIVACY_AND_SECURITY.md)

## Tái lập kiểm thử

```powershell
$env:SMARTSTORE_FORBID_MODEL_INFERENCE = '1'
node --test tests/retail_simulation.test.mjs tests/retail_dashboard.test.mjs
```

Đặt `SMARTSTORE_RETAIL_EVIDENCE=1` khi workspace có bundle Site03 và Scene041 đã nghiệm thu để chạy cả kiểm tra có evidence. Với Chrome và Playwright có sẵn, trỏ `SMARTSTORE_REPLAY_PLAYWRIGHT` tới module Playwright rồi chạy `node --test tests/retail_product_browser.test.mjs`. Tập trình duyệt kiểm tra tương tác desktop/mobile và UX tách chế độ. Hai tập chạy riêng vì runner `all` dùng danh sách cố định.

Ngày 2026-12-05, Dashboard 02 đạt `PASS_WITH_WARNINGS`. Kiểm thử tích hợp 8/8, Chrome desktop/mobile PASS và năm manifest đều qua kiểm tra semantic với các cảnh báo nguồn đã biết. Full model-free regression đạt 601 PASS, 0 FAIL, 0 SKIP, gồm security 98/98 và Site03 Replay 17/17. Hai file yêu cầu inference bị chặn theo phạm vi. 204 entry của Site03 và manifest, seal, hai kết quả SCORING của Scene041 đã được xác minh lại. Hai lần dựng mô phỏng và áp quy tắc cho cùng SHA-256 `69f3dace6a053f4559108557b2407e58e6ae404a67b5e70d7181a44ef2f790f1`. [Nghiệm thu](../reports/generated/smartstore-dashboard-02-acceptance-4821442b590e45f6842d92782501433f/acceptance-summary.json)

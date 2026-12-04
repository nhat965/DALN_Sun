# SmartStore AI · Từ camera đến quyết định vận hành

Dashboard 02 triển khai mặt bằng, analytics và quy tắc hỗ trợ quyết định trên fixture xác định. Retail Pilot vẫn cần quyền truy cập và bằng chứng đúng site để sử dụng chỉ số thực. [Dashboard 02 và điều kiện pilot](SMARTSTORE_DASHBOARD_02.md)

Dashboard 03 bổ sung POS và tồn kho giả lập, đối chiếu lưu lượng với giao dịch theo cửa sổ UTC và dự báo lượng bán có holdout. KPI pilot vẫn chờ nguồn thực đủ quyền và tương thích. [Dashboard 03, hợp đồng dữ liệu và nghiệm thu](SMARTSTORE_DASHBOARD_03.md)

## Mục tiêu đề tài

SmartStore AI hỗ trợ chủ cửa hàng ra quyết định bằng cách chuyển video nhiều camera thành dữ liệu hành vi ẩn danh, gắn với không gian cửa hàng. Mục tiêu dài hạn là kết hợp dữ liệu hành vi, mặt bằng, POS và tồn kho để hỗ trợ bố trí hàng, dự báo nhu cầu và thiếu hàng, lập nhóm và tuyến bổ sung hàng, phân bổ nhân viên hoặc quầy thanh toán. Hiệu quả kinh doanh cần được kiểm chứng qua doanh thu, lợi nhuận, mức sẵn có, khối lượng công việc và chất lượng phục vụ. Camera cung cấp bằng chứng quan sát phục vụ các quyết định đó. [Yêu cầu chính thức](PROJECT_REQUIREMENTS.md) · [README](../README.md)

Đối chiếu Git từ `8e3fee3` đến `c739aaa` cho thấy yêu cầu này có trước các mốc YOLOX, ByteTrack, P2-04 và PhysicalAI. `814731d` thu hẹp MVP kỹ thuật vào lát cắt tracking-first trên dữ liệu đã qua kiểm tra. `fa09252` và `b4cad5e` thêm analytics và replay. SCORING Scene041 bổ sung bằng chứng detection trên dữ liệu synthetic. Không tìm thấy một file đề cương học vụ độc lập trong workspace đã kiểm tra hoặc trong lịch sử các file tài liệu Git. Nguồn đối chiếu có thể truy xuất là yêu cầu, README, kiến trúc, roadmap, các quyết định và lịch sử commit của repository. [Quyết định](DECISIONS.md) · [Roadmap kỹ thuật](ROADMAP.md) · [Kiến trúc](SYSTEM_ARCHITECTURE.md) · [Kết quả D-2](P2_01_STAGE_D2_RESULTS.md)

## Requirement Traceability Matrix

| Yêu cầu và xuất xứ | Bằng chứng / khả năng tái sử dụng | Tiêu chí sản phẩm và khoảng thiếu |
|---|---|---|
| Dữ liệu riêng từng site, provenance và quyền sử dụng. Yêu cầu gốc | Phase 0, manifest, kiểm tra hash, hợp đồng frame/GT | Mỗi chỉ số truy ngược site, camera/sensor, PTS và cửa sổ quan sát. Thiếu geometry hoặc dữ liệu phải báo unavailable. |
| Theo dõi ẩn danh, phân tích đường đi. Yêu cầu gốc | P1-04–P1-10, P2-03; P2-04 lưu các đoạn quan sát. Business Dashboard và P2-05 là hai điểm đọc | Xem hành trình đã quan sát, giữ khoảng đứt, có đối chứng trajectory cùng site trước khi báo độ chính xác hành trình. |
| Footfall theo lượt vào. Chỉ số cụ thể hóa từ định hướng vận hành | Tracking và P2-04 chuyển vùng có thể làm đầu vào | Cần cửa ra/vào và đường cắt có hướng đã xác minh, cửa sổ xử lý đủ gồm frame rỗng, quy tắc chống đếm lặp, xử lý occlusion và nhân viên bằng dữ liệu được duyệt. So sánh số lượt theo khung giờ với đếm tay. Không cần định danh bền vững. |
| Occupancy, giờ cao điểm. Chỉ số đề xuất | P2-04 đã có số quan sát theo camera/sensor/PTS. Dashboard dùng trực tiếp | Thống kê người hiện diện cần coverage đủ, xử lý trùng, frame xử lý-rỗng và đồng hồ chung khi gộp camera. Giờ cao điểm cần nhiều khung giờ theo đồng hồ địa phương và công bố thời gian được phủ. Site03 hiện chỉ hỗ trợ quan sát từng camera trong pilot. |
| Heatmap, movement flow. Chỉ số đề xuất | P2-03 điểm theo metre và P2-04 các đoạn có thời lượng | Heatmap công bố kích thước ô, vùng camera phủ, đơn vị thời gian hiện diện quan sát và exposure theo ô. Flow dùng hướng hoặc cạnh theo đoạn/thời gian với denominator là quan sát đủ điều kiện. Lưới hiện tại minh họa quỹ đạo, chưa phải heatmap hành vi cửa hàng. |
| Dwell, zone engagement, zone transitions. Cụ thể hóa từ phân tích không gian | P2-04 đã làm membership, dwell và transition, có fixture synthetic | Chỉ bật với polygon được cấp phép và đúng hệ tọa độ. Dwell theo khoảng quan sát hợp lệ, ghi censoring và missing. Engagement dùng tỷ lệ lượt quan sát đủ điều kiện có ghé vùng; công bố overlap. Chuyển vùng dùng cặp quan sát liên tục đủ điều kiện; cấm suy diễn từ điểm mất. |
| Floor plan và Digital Twin. Yêu cầu gốc | P2-05 có lưới world 2D. Site03 chưa có CAD | P2-02 cần mặt bằng cùng site hoặc bản dựng có nhãn `reconstructed` và sai số đăng ký. Gắn điểm, camera và vùng vào bản đồ đã kiểm chứng. Chỉ xem xét 3D khi có nguồn tương ứng. |
| Dashboard cho vận hành. Hướng sản phẩm gốc, ứng dụng hiện là milestone mới | Prototype đọc P2-04 và mở P2-05 cùng phiên | Người vận hành chọn camera, kiểm tra quan sát/vùng thiếu bằng chứng và xem quỹ đạo trên lưới, có đường dẫn xem lại. Dữ liệu bán lẻ đủ điều kiện sẽ mở các chỉ số vận hành tiếp theo. |
| Bố trí hàng, quầy và staffing. Yêu cầu gốc | Hành vi và vùng có thể cung cấp tín hiệu sau khi kiểm chứng | Khuyến nghị cần dữ liệu mặt bằng, coverage, thời gian, hàng đợi hoặc staffing phù hợp, ngưỡng do người vận hành duyệt và theo dõi kết quả can thiệp. Không phát sinh khuyến nghị từ clip ngắn của Site03. |
| Conversion, doanh thu, lợi nhuận, stockout, replenishment. Yêu cầu gốc dài hạn | Backend/API/schema lưu trữ mới ở mức thiết kế | POS, danh mục/tồn kho, giá và chi phí, nhật ký bổ sung hàng và lịch vận hành theo từng bài toán. Conversion cần giao dịch hợp lệ và lượt vào tương thích, cùng phạm vi thời gian/site. Không suy ra giao dịch hoặc tác động doanh thu từ box/chuyển vùng. |

Nguồn đối chiếu. [Yêu cầu](PROJECT_REQUIREMENTS.md) · [Mô hình dữ liệu đích](DATABASE_DESIGN.md) · [API đích](API_SPECIFICATION.md) · [Digital Twin](DIGITAL_TWIN.md) · [Analytics](ANONYMOUS_SPATIAL_ANALYTICS.md)

## Audit tái sử dụng

| Module | Có thể dùng ngay từ evidence đã lưu | Giới hạn cần giữ |
|---|---|---|
| Person Detection · P1-04 | YOLOX-Tiny cung cấp box/ngưỡng đã pin cho đầu vào tracker | Box theo frame. Không dùng làm lượt khách. Site03 không có per-camera box GT tương thích. |
| ByteTrack · P1-05 | Track theo camera/sensor/run và chuỗi liên tục trong phạm vi đã quan sát | 200 camera-frame, bảy local track trong evidence; không có chứng minh continuity ngoài cửa sổ hoặc các ID là người duy nhất. |
| OSNet · P1-07 | Optional appearance làm bằng chứng association trong một session | 189 embedding 512-D trong run đã duyệt. Startup kiểm tra hash artifact upstream. Dashboard không dùng embedding để tính chỉ số hoặc phục vụ embedding qua HTTP. Không liên kết lần ghé. |
| Association · P1-08 | Giữ tracklet unmatched/ambiguous; dùng liên kết có bằng chứng khi có | Evidence hiện có hai ứng viên ambiguous, zero accepted link. |
| Spatial Localization · P0-09/P1-06 | Ánh xạ điểm quan sát vào `dataset_world`, metre, có trạng thái hợp lệ/mất | Chưa đo sai số vật lý độc lập. Không vẽ tường, kệ hoặc vùng suy đoán. |
| Global Trajectory Fusion · P2-03 | Bundle 1.1.0 cho trajectory, continuity, điểm nguồn và missing | 188 vị trí hợp lệ single-source, bảy singleton; không có nhóm multi-source để đo hiệu quả hợp nhất trên Site03. |
| Spatial Analytics · P2-04 | Dùng lại path, temporal và occupancy; tái sử dụng membership/dwell/transition khi đủ đầu vào | 179 nhóm quan sát camera/sensor/PTS. Zone/dwell/transition thật unavailable do thiếu geometry, file rỗng biểu diễn unavailability. |
| Replay2D · P2-05 | Mở lại frame, box, lưới metre và provenance; GT, prediction và synthetic là các chế độ riêng | Physical synchronization `UNVERIFIED`; GT track namespace tách biệt; lưới chưa có layout/CAD. |
| PhysicalAI evaluation · Stage D-2 | AP và coverage Scene041 đã pin, dùng làm kiểm tra khoa học riêng cho detector | Scene041 synthetic dạng kho. AP đo theo annotation trên 2.980/3.000 camera-frame. Không đo hành vi mua sắm, tracking, ReID hoặc đồng bộ vật lý. |

Evidence chi tiết. [P1-10](EVIDENCE_COMPLETE_VERTICAL_SLICE.md) · [Fusion](GLOBAL_TRAJECTORY_FUSION.md) · [P2-04](ANONYMOUS_SPATIAL_ANALYTICS.md) · [P2-05](SYNCHRONIZED_2D_REPLAY.md) · [PhysicalAI](P2_01_STAGE_D2_RESULTS.md)

## Dataset suitability

- **Perceive Site03 / Scenario007** là dữ liệu thật đã xử lý quyền riêng tư, CC BY-NC 4.0, phù hợp prototype giáo dục/nghiên cứu. Toàn bộ manifest `6cf0e10` có sáu camera và hai GT floor track. Pilot đã lưu chỉ dùng hai camera/sensor0, frame 0–99 mỗi camera. Không có bản đồ vùng, danh sách giao dịch, GT box/ID tương thích hay nhãn lượt ra/vào. Đồng hồ nguồn đã ẩn danh nên dữ liệu hiện có không cung cấp giờ vận hành của cửa hàng. [Manifest](../datasets/manifests/perceive-site03-scenario007.json)
- **PhysicalAI Scene041** là scene synthetic dạng kho, mười camera mono trong lát cắt đã chấm detection. Nó cho đánh giá detection theo annotation đã pin. Thiếu bằng chứng world/zone và hành vi bán lẻ để dùng cho KPI chỉ định. [Manifest](../datasets/manifests/physicalai-smartspaces-scene041.json)
- **Site08** là văn phòng hiệu chuẩn khác Site03. STL không có ngữ nghĩa kệ/lối đi và không thể đặt lên video Site03. **MMPTRACK** là ứng viên research có cảnh retail mô phỏng, cần quyền truy cập và kiểm tra layout. **WILDTRACK** là cảnh ngoài trời, **MultiviewX** synthetic, **MOT17** chủ yếu phục vụ tracking một camera. Các ứng viên này không có chứng cứ địa phương thay cho một pilot cửa hàng có mặt bằng, vùng và nhãn vận hành. [Khảo sát nguồn](DATASET_FEASIBILITY_REPORT.md)
- **Khoảng thiếu cho demo đúng bối cảnh cửa hàng** là một site được cấp phép với camera vùng cửa, lối đi và checkout, hồ sơ cao độ/hiệu chuẩn và đồng hồ, bản vẽ cùng site, ghi tay lượt vào/ra và sự kiện vùng trên thời gian đủ dài. Quy định mục đích, phạm vi, thời hạn lưu giữ và quy trình hủy liên kết trước khi thu thập. Tách các phiên/site để hiệu chỉnh và đánh giá. POS/tồn kho chỉ cần khi đến chỉ số tương ứng. Đây là đầu vào cần operator duyệt sau khi chọn site.

## Khoảng cách tới sản phẩm

Prototype đã cho phép xem quỹ đạo dự đoán và kiểm tra số quan sát từng camera trên dữ liệu đã lưu. Chưa có lượt vào đã kiểm chứng, bản đồ khu vực vận hành, chuỗi theo giờ mở cửa, hoặc luồng cập nhật từ camera tại một pilot được cấp phép. Thiếu các đầu vào này thì chủ cửa hàng chưa thể dùng dashboard để so sánh chi nhánh, bố trí ca hoặc đo hiệu quả chương trình bán hàng.

Khi có đủ dữ liệu, mỗi đề xuất phải gắn với một quyết định và một phép đo: thử đổi vị trí quầy trưng bày và so sánh tỷ lệ lượt quan sát ghé vùng trên các khung giờ tương đương; thử phân bổ quầy checkout và đo thời gian chờ từ sự kiện vào hàng đến bắt đầu phục vụ; kiểm tra cảnh báo stockout bằng lịch sử tồn kho và kiểm kê. Hai phép đo đầu cần nhãn vận hành hoặc mốc quan sát phù hợp. Phép đo cuối cần dữ liệu tồn kho. Tăng doanh thu hoặc lợi nhuận chỉ được báo khi có outcome tài chính được kiểm chứng.

## Kiến trúc hướng kinh doanh

```mermaid
flowchart LR
    A[Camera và manifest của cửa hàng] --> B[Detection và ByteTrack]
    B --> C[Localization và association ẩn danh]
    C --> D[P2-03 trajectory có continuity]
    D --> E[P2-04 path, occupancy và zone events]
    L[Mặt bằng cùng site đã xác minh] -. vùng đã duyệt .-> E
    E --> F[Dashboard và trạng thái coverage]
    D --> G[P2-05 xem lại nguồn camera]
    F --> G
    F -. KPI đã qua kiểm chứng .-> H[Đề xuất vận hành có người duyệt]
    I[POS, tồn kho và lịch vận hành] -. dữ liệu bổ sung .-> H
```

Lát cắt đầu tiên là một ứng dụng chỉ đọc, chạy loopback và dùng chuẩn P2-04/P2-05. Mỗi adapter mang scope, provenance và cửa sổ thời gian. Chỉ những replay asset thuộc manifest đã pin được phục vụ. Vùng, timeline và định danh không ghép giữa site. Runtime dùng workspace evidence cục bộ tin cậy, đọc khi khởi động và giả định artifact ổn định trong lúc đọc. Chưa cần service xử lý trực tuyến, database hay provider mới. [Kiến trúc trust boundary](SYSTEM_ARCHITECTURE.md) · [Quyền riêng tư](PRIVACY_AND_SECURITY.md)

## Roadmap và phân công

| Mốc | Kết quả cần có | Chủ trì và gate |
|---|---|---|
| Business Dashboard 01 · pilot đã có evidence | Camera → saved analytics → dashboard occupancy quan sát và hành trình → replay của đúng phiên. Giá trị thiếu mang trạng thái riêng | AI/Data làm adapter; Frontend làm giao diện; QA đối chiếu số liệu và quyền truy cập; Orchestrator review/tích hợp. Dùng đúng hai camera/sensor0, giữ 179 nhóm và 21 frame-camera thiếu nhóm; site thật tách fixture. |
| Business Dashboard 02 · không gian cửa hàng | Mặt bằng 2D cùng site, lối vào/checkout/vùng, heatmap và flow theo đơn vị công bố | AI/Data thẩm định geometry và tận dụng P2-04. Frontend thêm layer. QA kiểm coverage, sai số và GT vùng/crossing. Cần duyệt dữ liệu mới hoặc reconstruction. |
| Business Dashboard 03 · KPI đủ điều kiện | Footfall, occupancy, journey, engagement, dwell, transitions và peak-hour kèm cửa sổ đo, chất lượng và thiếu dữ liệu | QA đo sai số trên phiên độc lập, đếm tay và thời gian đủ phủ; AI/Data bổ sung accounting cho frame rỗng. Orchestrator xin duyệt inference/thu thập mới nếu cần. |
| Business Dashboard 04 · quyết định vận hành | Phân tích bố trí, staffing và checkout có bằng chứng, so sánh trước/sau hoặc thiết kế kiểm chứng tương đương | Chủ cửa hàng xác định quyết định và KPI. QA kiểm yếu tố gây nhiễu, độ bất định và coverage. Đề xuất kèm cỡ mẫu, phạm vi thời gian, lý do và người phê duyệt. |
| Mở rộng POS/tồn kho | Chỉ số giao dịch, conversion, báo thiếu hàng và bổ sung hàng theo hợp đồng mới | Duyệt quyền và phạm vi liên kết theo thời gian trước khi xử lý. So sánh với baseline và đo outcome vận hành. |

## Chạy Business Dashboard 01

```powershell
node packages/retail_dashboard/server.mjs
```

Mở `http://127.0.0.1:18767/`. Chọn camera, xem dấu mốc có bằng chứng và khoảng thiếu, rồi mở replay Site03 để truy lại video/frame đã chuẩn bị. Các dòng quỹ đạo là đoạn quan sát riêng theo camera trên lưới metre. `0` là giá trị được ghi nhận trong một nhóm; không có nhóm là thiếu bằng chứng. Tổng thời lượng cộng qua nhiều quỹ đạo không phải thời gian của phiên. Pilot sử dụng artifact đã lưu trong workspace, không cần khởi động model.

Kiểm thử tập trung dùng `$env:SMARTSTORE_RETAIL_EVIDENCE='1'` rồi chạy `node --test tests/retail_dashboard.test.mjs`. Tập này chạy riêng vì runner `all` có danh sách suite cố định.

## Nghiệm thu Business Dashboard 01

2026-12-05 · `PASS_WITH_WARNINGS`. Kiểm thử dashboard 3/3, manifest exit 0, Chrome desktop/mobile PASS. Regression model-free 601 PASS, 0 FAIL, 0 SKIP, gồm security 98/98, P2-04 33/33 và Replay2D 17/17. Hai file regression yêu cầu inference bị chặn theo phạm vi. Manifest, seal và hai kết quả Scene041 giữ nguyên SHA-256; 204 entry Replay2D Site03 được xác minh lại. [Tổng hợp](../reports/generated/smartstore-retail-acceptance-9c1486a8dde543b5b53f4b8cbe9147fa/acceptance-summary.json) · [Chrome trên giao diện cuối](../reports/generated/smartstore-retail-browser-a29f338590fd4d2d8a94ae5ddff73ae2/browser.json) · [Kiểm tra evidence upstream](../reports/generated/smartstore-retail-acceptance-9c1486a8dde543b5b53f4b8cbe9147fa/upstream-integrity.json)

# Thiết kế và giới hạn của Inventory Digital Twin v1

**Phạm vi nghiên cứu, đọc cục bộ.** Bản này mở rộng nhánh [Retail Morning Policy v3](https://github.com/nhat965/DALN_Sun/pull/18) ở `6c84985cfd29af35e787baecee9758976231ba45`. Các API và mô hình của chuỗi #15–#18 tiếp tục hoạt động. Dữ liệu công khai không cho phép đặt hàng, gắn nhân viên, thông báo bên ngoài, xác nhận hình học hay mở một giai đoạn nghiên cứu camera mới.

## 1. Một đường đi chung cho bằng chứng và công việc

Trước thay đổi, v3 đã đối chiếu số dòng Set C/D và phân bổ lượt kiểm tra theo giờ cho FreshRetailNet. Người dùng chưa thể chọn một mã trong hai sổ đó, quay lại một ngày, xem các dòng nguồn tạo quyết định rồi thử đổi ngày giao.

```mermaid
flowchart TD
    A[Manifest và tệp đã xác minh] --> B[Adapter và chỉ mục SQLite theo nguồn]
    B --> C[Truy vấn đúng cửa hàng, mã, kênh, kỳ]
    C --> D[Observation có nguồn và thời điểm biết]
    D --> E[Evidence reducer hiện có]
    E --> F[Số dư, luồng đã biết, phần chưa giải thích]
    F --> G[Cổng bằng chứng và quyết định kiểm tra]
    G --> H[Cảnh báo và công việc chưa giao]
    F --> I[Mô phỏng tách biệt]
    C --> J[Dự báo khớp ngày và phiên bản]
    J --> I
    J --> K[API SmartStore và React]
    H --> K
    I --> K
    K --> L[Phát lại hoặc hậu kiểm có nhãn]
    F --> M[Kiểm tra quyền gắn vị trí]
    M --> K
```

- [Bộ nạp](../../../packages/dataset_manifest/inventory.py) xác minh tệp. [Bộ lập chỉ mục](../../../packages/dataset_validation/inventory_index.py) đọc Parquet theo lô. Adapter chuyên biệt xử lý VN2, Excel, tín hiệu UTC, tệp theo cỡ và ảnh. [Danh mục nguồn](dataset_inventory.json) tách revision, giấy phép, trường hiện có, trường thiếu và phạm vi bằng chứng.
- [Bộ đọc](../../../packages/dataset_manifest/inventory_reader.mjs) chỉ mở SQLite của máy chủ. [Observation](../../../packages/contracts/inventory_observation.mjs) chỉ nhận bản ghi thuộc adapter hoặc fixture tổng hợp có namespace riêng. [Bộ giảm](../../../packages/retail_dashboard/evidence_state_reducer.mjs) cung cấp thứ tự, xử lý mâu thuẫn và phiên tồn kho. [Sổ tồn](../../../packages/retail_dashboard/inventory_ledger.mjs) là phép chiếu của bộ giảm này.
- [Bộ quyết định](../../../packages/retail_dashboard/inventory_decision.mjs) đọc trạng thái đã xác minh. [Evidence engine](../../../packages/retail_dashboard/evidence_state_engine.mjs) dùng lại `linkedWork` để liên kết quyết định, cảnh báo và công việc. Mã công việc gắn với bằng chứng cụ thể. `caseReference` dùng cho việc đối chiếu qua các kỳ. Trạng thái mở, chưa phân công. Dấu xem xét giữ trong bộ nhớ trang. Người dùng có thể tự lưu tệp `inventory.inspection-notes.1` rồi mở lại ở cùng nguồn, chỉ mục, cửa hàng và kỳ. Tối đa 256 dấu, 192 KiB. Mỗi dòng được đối chiếu qua `inspection` với mã hàng, kênh, trạng thái, quyết định, việc và lý do. Phiếu lỗi bị từ chối toàn bộ. Phiếu không cho phép đánh dấu hoàn thành hoặc thay đổi bằng chứng.
- [API](../../../packages/retail_dashboard/inventory_api.mjs) chạy trong [máy chủ hiện có](../../../frontend/start.mjs). [Giao diện React](../../../frontend/src/intelligence/inventory/InventoryTwin.tsx) dùng chung AppShell, trạng thái điều hướng, ECharts và trình xem không gian. Bộ nạp, huấn luyện và dựng chỉ mục chạy ngoại tuyến. Không có trình phục vụ dữ liệu thứ hai.
- Điểm LightGBM chỉ hỗ trợ đọc bằng chứng và mô phỏng khi đúng ngày, nguồn và mã. Hàng đợi theo sổ dùng quy tắc lịch sử có thể giải thích. Phân bổ P0–P5 là một tác vụ khác trên tập theo giờ. Không dùng điểm LT cho Set C hoặc D.

## 2. Ngữ nghĩa, thời gian và số lượng

Khóa logic gồm dataset, revision, cửa hàng, SKU, kênh, phạm vi vị trí và ngày hoặc thời điểm. Một số giống nhau ở hai bản phát hành không cho phép nối. Đối chiếu duy nhất giữa Set A và bản gốc VN2 đã kiểm tra đủ 98.835 cặp mã–tuần. Hai bộ đó chỉ đóng góp một lịch sử nhu cầu.

| Nguồn | Dùng được tại mốc chốt | Giới hạn |
|---|---|---|
| Set C | Tồn nguồn báo theo ngày, bán có dấu, cờ trả, dấu khuyến mại khi có | Không dùng `latest_on_hand`, cờ kiểm toán, giá hoặc thông tin mới nhất để quyết định. Số tồn giữ đơn vị riêng. |
| Set D | Một lần tra khoảng theo cửa hàng, mã, kênh và ngày. Cộng các dòng bán khác nhau sau khi phân loại | Hai đầu khoảng tính cả ngày. `9999-12-31` là mốc mở. Không bung lịch theo độ dài của khoảng, không đưa ngày kết thúc tương lai vào feature. |
| Set A | Lượng bán và cờ khả dụng, chốt cuối tuần | Không có tồn vật lý hằng tuần. VN2 cung cấp điểm bắt đầu và hàng đang chuyển trong luật cuộc thi. |
| Test-shop | Bán theo tuần và số dư sổ có thể khuyết | Lịch dịch chuyển. Số dư có thể được giữ từ trước. |
| Bhagwati | Số bán ngày, hồ sơ lô và chu kỳ tĩnh | Không có tồn đầu tháng hay ngày thực nhận đã xác minh. |
| RestockCheck | Cạnh thay đổi trạng thái kênh nhận hàng tại thời điểm UTC | Không kéo dài một cờ qua khoảng chưa quan sát. Không có số lượng tồn. |
| Áo khoác | Mua và bán theo ngày, mã đã che và cỡ | Ngày ghi mua chưa chứng minh ngày nhận. Chỉ nghiên cứu phi thương mại. |
| AgriShelf | Điểm chú thích của ảnh được chọn | Đơn vị pixel. Không có đối chiếu cửa hàng, mã hoặc vị trí thế giới. |
| NHI Đài Loan | Giờ nguồn của số dư, giờ lưu bản tin và mã cơ sở đã ẩn | Hàng phân phối theo hạn mức. Không có POS, phiếu kho hay xác nhận tồn trên kệ. Không suy ra lượng bán từ biến động số dư. |
| FreshRetailNet | Doanh số chuẩn hóa và cờ giờ của chính nguồn | Không phải số lượng hàng bán theo đơn vị vật lý. Không ghép lịch sử giữa 50K và LT theo ID. |

**Thời điểm biết.** Với nguồn thiếu đồng hồ nhập liệu, `availableAt` và `ingestTime` là mốc chốt kỳ giả định, múi giờ không rõ. Tín hiệu nhận hàng dùng UTC của nguồn. Browser truy vấn tại ngày chốt. Trong bộ giảm, `batch(rows, asOf, knownAt)` cho phép chốt ngày nghiệp vụ trước ngày biết. Bản ghi phải thỏa cả ba điều kiện về ngày nghiệp vụ, thời điểm khả dụng và thời điểm nhập. Khi nhận bổ sung vào tiền tố đã chốt, dùng checkpoint trước ngày bị ảnh hưởng hoặc phát lại từ đầu. Thao tác cập nhật ngược trực tiếp trả `LATE_REPLAY_REQUIRED`. Dữ liệu hiện có không cho phép đo độ trễ thật từ cửa hàng.

**Giá trị vắng mặt.** Số 0 là quan sát. `null` thiếu số lượng. `NOT_APPLICABLE`, `UNVERIFIED`, `INFERRED`, `SIMULATED` và `MISSING` có ý nghĩa riêng. Thông tin suy luận và mô phỏng không đi vào số dư quan sát. Bản ghi không cung cấp số dư được giữ ở chất lượng phù hợp như `SALES_ONLY`. Kỳ vắng sau một số dư theo lịch đều có thể là `STALE_INVENTORY`. Một khoảng Set D đã hết hiệu lực cho kết quả chưa biết.

**Trùng và xung đột.** ID gồm phạm vi, loại, dòng nguồn và thời điểm. Phát lại cùng một observation không cộng lần hai. Hai giá trị khác nhau dùng cùng ID, nhiều nguồn chưa chứng minh tách biệt, đơn vị không tương thích hoặc khoảng tồn chồng lấn chuyển sang xem xét. Nhiều dòng giao dịch có ID khác nhau cùng một khóa ngày vẫn được giữ. Đầu vào sai revision, checksum, lịch hoặc cấu trúc bị từ chối trước khi công bố chỉ mục. Danh sách loại bỏ rỗng ở lần đo Set C/D có nghĩa là không loại dòng nào. Sai cấu trúc nghiêm trọng chặn cả phân vùng.

## 3. Đối chiếu và quyết định

Với hai số dư liền kỳ có thể so sánh, lấy hiệu cuối trừ đầu. Dòng ròng đã biết bằng tổng các thành phần được quan sát với dấu tương ứng.

```text
+ nhận hàng + trả lại kho + chuyển vào
− bán − chuyển ra − hủy hỏng − ghi giảm + điều chỉnh có dấu
phần chưa giải thích = hiệu số dư − dòng ròng đã biết
```

Không có dòng nào biết thì để dòng ròng và phần dư trống. Khi chỉ biết một phần giao dịch, giữ riêng `partialAmounts` và danh sách `missingFlows`. Ghi nhận trả hàng chưa đủ chứng minh hàng đã về kho. `PARTIAL` vẫn có thể có phần dư bằng 0. Thiếu số dư liền kỳ dẫn đến `NO_ADJACENT_BALANCE`. Chỉ báo cân bằng đầy đủ khi mọi thành phần được cung cấp. Không gán phần dư thành số nhập, sai phạm hay tổn thất.

Set C có bằng chứng về cách tổng hợp theo lịch. So sánh lượng bán và tồn, ngưỡng, phần dư và mô phỏng đều có điều kiện 1:1 chưa xác minh. Chỉ số lịch và đối chiếu các cửa hàng khác được hiển thị tách biệt. Không chia số dư theo lịch. Không đưa kết quả hậu kiểm vào xếp hạng.

- Ngưỡng kiểm tra dùng tối đa 28 kỳ, mặc định 7 ngày hoặc 1 tuần, phân vị thực nghiệm 90% của tổng bán các đoạn liên tục. Cần ít nhất 14 kỳ có số bán, độ phủ ít nhất 80%, kỳ hiện tại có số bán và ít nhất 5 đoạn. Đây là giả định về mục tiêu phục vụ, không thay cho lead time thực tế của nhà cung cấp.
- Kiểm tra dữ liệu được ưu tiên khi nguồn thiếu, âm hay mâu thuẫn. Ưu tiên theo hạn xem xét, yêu cầu giữ, mức nghiêm trọng, tỷ lệ thiếu trên tổng lượng bán trong các đoạn rồi SKU và kênh để phá hòa. Đây là thứ tự từ điển, không cộng xác suất với lượng hàng. Phần thiếu theo lịch sử không phải xác suất đã hiệu chỉnh.
- Mỗi sản phẩm–kênh có tối đa một việc chính trong một ảnh chụp và có thể có nhiều dấu hiệu liên quan. Lọc hoặc đổi trang không xếp hạng lại. Những việc ổn định, ưu tiên thấp hoặc đã cũ có lịch xem lại. Giới hạn 5, 10, 20 chỉ cho biết vị trí đề xuất. Thiếu xác nhận thực địa thì không đóng việc.
- Dấu hiệu bán chậm yêu cầu 28 kỳ có bán được ghi và tồn dương, tổng bán tối đa một đơn vị. Dấu hiệu dư hàng dùng tỷ số tồn trên tốc độ bán dương lớn hơn 56 kỳ. Hết hàng lặp lại đòi ít nhất hai lần từ dương sang 0 trong cửa sổ. Những tiêu chí này phục vụ sàng lọc.

## 4. Truy vấn và tái lập

Các đường dẫn dưới `/retail/inventory/v1/` kết thúc bằng `.json`. GET là mặc định. Tham số không nằm trong danh sách cho phép và khóa lặp bị từ chối. Khóa nguồn bắt buộc với đường dẫn gắn dữ liệu. Ngày theo ISO, với tuần chọn Chủ nhật. `revision`, `index` và `model` cho phép phát hiện lựa chọn hết hiệu lực.

| Nhóm | Đường dẫn | Ghi chú |
|---|---|---|
| Khả dụng | `readiness`, `stores` | Trạng thái chỉ mục nguồn chính. Chỉ mục bổ sung có kiểm tra riêng. |
| Cửa hàng | `overview`, `catalog`, `products`, `anomalies`, `work-queue` | Cửa hàng, ngày, bộ lọc, phân trang tối đa 50 dòng. Thống kê toàn cửa hàng tách khỏi số dòng sau lọc. |
| Kiểm tra đồng hạng | `queue-comparison` | Set C và D. Cần `store`, `date`. Hạn mức `budget` là 5, 10 hoặc 20 mỗi ngày. Từ thứ Hai đến ngày chọn. Chỉ `SIMULATION_ONLY`, luôn xét toàn cửa hàng. |
| Ưu tiên mã có bán | `inspection-plan` | Chỉ Set D. Bắt buộc `store`, `date`, `dataset=set-d`, `index`, `revision`, `budget` và `comparison` bằng `outputChecksum` của luân phiên tương ứng. Từ chối nhãn hậu kiểm. |
| SKU | `snapshot`, `history`, `ledger`, `reconciliation`, `forecast`, `decisions`, `inspection`, `evidence`, `replay` | Cần SKU và kênh nếu có nhiều kênh. Lịch sử tối đa 180 kỳ, cửa sổ bằng chứng tối đa 28. Chỉ `replay?review=1` mở kết quả sau mốc trong luồng phát lại. |
| Hậu kiểm công việc | `inspection-review` | Chỉ C và D. Bắt buộc `review=1`, `dataset`, `store`, `date`, `revision`, `index`, `budget` 5, 10 hoặc 20. Để xem một việc, truyền đủ `sku`, `channel`, `snapshot`, `work`. Khác phiên bản hoặc liên kết trả 409. |
| Theo giờ | `policy-catalog`, `allocation`, `policy-comparison` | Chỉ FreshRetailNet-LT. Danh sách mặc định tại ngày chọn. Đọc toàn tuần và so kết quả khi bật hậu kiểm. |
| Theo phút | `intraday-catalog`, `intraday-replay` | NHI, tham số `date`, `step` từ 0 đến 60 và `sku`. Chi tiết cần `store`, có thể chốt cả `index` và `scoreIndex`. `review=1` mở kết quả sau năm bản tin. |
| Vị trí | `spatial-binding`, `spatial-exercise`, `shelf-catalog`, `shelf-annotation` | Cửa hàng công khai chưa gắn bản đồ. Tách ảnh và dữ liệu tổng hợp. |
| Nguồn khác | `pickup-catalog`, `pickup-replay`, `apparel-catalog`, `apparel-replay`, `delivery-profile` | Phạm vi và ngày giờ theo từng bộ. |
| Kịch bản | POST `simulation` với JSON | Mô phỏng ngày, hoặc chế độ `VN2`, `CYCLE`, `WEEKLY_LEDGER` hay `WEEKLY_CAPACITY` với nguồn và mốc phù hợp. Không ghi thay đổi vào sổ. |
| Hậu kiểm lịch giao | POST `simulation-review` với JSON | C, D và Test-shop. Bắt buộc `review=1`, `dataset`, `store`, `sku`, `channel`, `date`, `revision`, `index`. Nội dung chỉ gồm `scenario`, `snapshot`, `inputChecksum` và `outputChecksum` của mô phỏng đã chạy. |

Ví dụ trong cùng cửa sổ trình duyệt đang mở SmartStore, thay đường dẫn sau cổng bằng một dòng sau.

```text
/retail/inventory/v1/readiness.json
/retail/inventory/v1/overview.json?dataset=set-c&store=STR-016&date=2026-04-20
/retail/inventory/v1/replay.json?dataset=set-d&store=STR-1006&sku=PROD-100435&date=2026-01-16
/retail/inventory/v1/inspection.json?dataset=set-d&store=STR-1006&sku=PROD-138995&date=2026-03-21&budget=10
/retail/inventory/v1/queue-comparison.json?dataset=set-d&store=STR-1006&date=2026-03-21&budget=10
/retail/inventory/v1/intraday-replay.json?dataset=tw-nhi&date=2020-03-28&sku=MASK-A&store=TW-DB85B762D3F7DA&step=41
```

Phiên bản phản hồi `inventory.api.1`. Body tối đa 8 KiB, phản hồi tối đa 512 KiB. Lỗi trả mã thay cho đường dẫn nội bộ. Mã 400 báo sai yêu cầu, 404 báo thiếu thực thể, 409 báo lựa chọn cũ, 413 báo vượt kích thước, 422 báo thiếu bằng chứng và 503 báo chỉ mục chưa sẵn sàng hoặc tài nguyên bận. React kiểm tra cấu trúc và phạm vi phản hồi, hủy yêu cầu khi thay đổi nhanh.

### Danh sách cửa hàng và phạm vi bằng chứng

Với LT, [bộ đọc](../../../packages/retail_dashboard/inventory_policy_api.mjs) nhận `week` hoặc `date`. Nếu có cả hai, ngày phải nằm trong tuần. Khi không chỉ rõ ngày, lấy ngày đầu tuần. Chế độ mặc định `AS_OF` chỉ đọc đoạn điểm 06h của ngày đó trong khối tuần. Giá trị −2 là vắng, −1 là đã có cờ hết hàng và vẫn thuộc danh mục. Truy vấn trực tiếp vào ngày chưa có mã đủ điều kiện trả `STORE_NOT_FOUND` như cửa hàng vắng. Giao diện bỏ lựa chọn khi ngày mới chưa có dữ liệu. Chỉ `policy-catalog` với `review=1` và không kèm `date` trả danh mục toàn tuần ở chế độ `POST_REVIEW`. Đây là điều kiện trong kho lưu trữ, không bảo đảm thời điểm ấn hành thực tế.

Với bất thường nhiều kỳ, `evidenceReferences` trong tóm tắt chỉ nêu dòng ở kỳ chốt. Cần đọc `evidence.json` cho đúng nguồn, phiên bản, cửa hàng, mã, kênh và mốc, sau đó dùng `periods`, `timeWindow` của dấu hiệu và `windowDigest` để kiểm tra chuỗi liên quan. Không dùng danh sách rút gọn làm bằng chứng đầy đủ về diễn biến hay nguyên nhân. Giữ nguyên hợp đồng sổ và bộ đánh giá đã khóa.

### Hậu kiểm lịch giao

[`inventory.simulation-review.1`](../../../packages/retail_dashboard/inventory_simulation_review.mjs) nhận đúng thông số đã gửi cho `simulation`. Máy chủ ghép lại dữ liệu tại mốc, kể cả phiên bản dự báo đã chọn, chạy lại bộ mô phỏng và so mã của trạng thái, đầu vào và đầu ra. Phải khớp cả ba trước khi đọc ngày kế tiếp. Nếu người dùng không truyền `scenarios`, giữ đúng ba phương án mặc định, kể cả nguồn gốc của giá trị mặc định. Khi thay thông số, React bỏ cả hai phần kết quả, hủy truy vấn cũ và đóng hậu kiểm.

Hậu kiểm đọc lại tối đa 90 ngày qua bộ giảm trạng thái hiện có. Không nhận số bán từ trình duyệt. Chỉ so khi mọi ngày có đủ số bán không âm, không có hàng trả cần tách, mâu thuẫn hay dòng chưa xác minh. Các ngày chưa đến trong bản công bố có bộ đếm riêng. Số tồn dương không chứng minh rằng một ngày trống có lượng bán 0. Ngày có số dư 0 được chú thích về khả năng cầu bị giới hạn.

Giữ nguyên số dư đầu và lịch nhận của mẫu đầu tiên trong mỗi phương án, tắt đặt bổ sung, áp cùng lượng bán ghi nhận. Với mỗi ngày, nhận trước khi bán, giới hạn lượng đáp ứng theo số còn, cộng phần thiếu và tồn cuối ngày. Nếu vượt sức chứa lúc nhận, trả `CAPACITY_CONFLICT` và bỏ các chỉ số của đường đó. Đối chứng chia đều làm tròn theo tổng lũy kế, bảo toàn tổng bán. Tồn ghi nhận về sau chỉ để xem lại. Không đưa vào tồn mô phỏng. Kết quả không phản ánh ngày nhận thực tế, phần nhu cầu bị che khuất hay mức phục vụ ngoài thực địa.

[Thiết kế phép đo](../../../configs/research/inventory-simulation-review-v1.json) và [kết quả 24 mốc](simulation_review.json). Chạy `npm run retail:inventory:simulate:review` sau khi dựng chỉ mục và dự báo. Mã tệp đo theo LF tại `b23a982`. Giao diện gửi tường minh cả các thông số không dùng trong quy tắc theo dự báo. Lệnh `simulate -- delivery` dùng chính cấu hình rút gọn của nghiên cứu. Vì vậy, so số lượng, lịch và số thiếu giữa giao diện và nghiên cứu. Chỉ so mã băm khi dùng cùng đầu vào và nguồn thông số.

### Hậu kiểm từng đề xuất

[`inventory.inspection-review.1`](../../../packages/retail_dashboard/inventory_work_review.mjs) chốt lượt đầu của danh sách toàn cửa hàng hoặc đối chiếu một việc cụ thể với sổ, kể cả ngoài hạn mức và chưa đến kỳ. Hệ thống dựng lại mốc gốc trước, tính mã đầu vào từ phạm vi và các liên kết gốc, sau đó mới đọc tối đa bảy ngày kế tiếp. Mỗi ngày dùng đúng bộ giảm trạng thái và công việc của ngày đó. Cùng `caseReference` theo mã, kênh, hành động và lý do không đòi hỏi cùng `workItemId`. Việc theo dõi chưa đến hạn không được tính là nhắc lại.

So sánh theo tệp và thứ tự dòng trong cùng phiên bản. Một dòng mới vẫn có thể ghi cùng số. Tổng hợp tại ngày 1, 3, 7 dùng đúng ngày. Nếu vượt cuối kỳ, `censored=true` và `counts=null`. Khi ngày còn trong kỳ nhưng không có bản ghi, giữ tồn chưa biết. Trang chỉ yêu cầu và hiển thị kết quả khi mở mục hậu kiểm, kiểm lại ngày, tổng, mã đầu vào và đầu ra, hủy yêu cầu cũ khi đóng. Chọn ngày trong bảng quay lại phát lại thông thường. Các dấu của phiếu, kết quả về sau và trạng thái việc thực tế không tham gia xếp hạng.

Để đo trên toàn kỳ, dựng `npm run retail:inventory:queue` trước `npm run retail:inventory:followup`. Giao diện không phụ thuộc vào chỉ mục danh sách tuần cho hậu kiểm. Phép đo quét tối đa tám khung việc liên tiếp, dùng tìm kiếm nhị phân trong các khoảng không chồng lấn đã kiểm tra. Báo cáo nằm ở `study/work-review.json` trong vùng kết quả riêng.

### Phương án dùng một phần lượt luân phiên

[`inventory.inspection-priority.1`](../../../packages/retail_dashboard/inventory_inspection_plan.mjs) dùng danh sách đã chốt theo từng ngày từ thứ Hai tới ngày chọn. Đọc lại chỉ mục gắn với bản dựng đã xác minh và đối chiếu kết quả luân phiên. Chỉ thay trong những lượt đã đổi của phương án giữ cùng lý do. Giới hạn 1, 2 hoặc 4 lượt với ngân sách ngày tương ứng 5, 10 hoặc 20. Không thay lần xuất hiện đầu tiên của danh sách mặc định. Mức ưu tiên và tỷ lệ bán vượt tồn phải trùng cả ba bên, kể cả trường hợp cùng chưa biết tỷ lệ.

Với cả mã gốc và mã luân phiên, cần thấy số dư 0 không kèm dấu hiệu khác hôm qua và hôm nay. Kiểm tra cờ ở **cả hai ngày** vì một đợt hết hàng cũ có thể vừa rời khỏi cửa sổ tính. Đồng thời kiểm tra trực tiếp trong nguồn rằng từng mã có cùng một khoảng tồn qua hai ngày và không có dòng giao dịch nào trong hai ngày. Không lấy lượng bán trống làm bằng chứng không có giao dịch.

- `sale` chọn lần lượt trong các mã có lượng bán dương, thiếu khoảng tồn, tồn âm hoặc tồn bằng 0. `gap` chỉ xét thiếu khoảng tồn. Loại các mã đang có lượt theo danh sách gốc hoặc luân phiên, và công việc đã có lượt theo cùng phương án trong tuần. Chỉ đổi khi thỏa mọi điều kiện. Hai phương án không dùng chung lịch sử chọn.
- Sau khi chọn, so lại số bán và số tồn của việc có bán bị bỏ qua với lần có đề xuất gần nhất trong cùng tuần. Trả tổng và tối đa bốn ví dụ thay đổi theo hạng. Đây là cảnh báo về giới hạn của quy tắc trùng việc. Không đưa kết quả so lại vào tính hạng.
- Trình duyệt đối chiếu ba mã kiểm tra của danh sách, đầu vào và kết quả cùng các mốc, nguồn và cặp đổi. Các mã băm kiểm tra tính nhất quán giữa hai phản hồi, không xác thực người phát hành. Chọn một mã mở quyết định theo thứ tự mặc định. Không ghi vào hàng đợi, không dùng kết quả sau ngày chốt, không thay đổi P0–P5.

[Truy vấn chỉ mục](../../../packages/retail_dashboard/inventory_inspection_access.mjs) giữ tối đa một kết nối chỉ đọc cho mỗi nguồn C và D trên mỗi bộ đọc kiểm tra. Kiểm tra lại tệp chỉ mục và mã nguồn dữ liệu trước khi dùng. Hậu kiểm cả danh sách ưu tiên kết quả cửa hàng đã có trong bộ nhớ. Khi chưa có, đọc tối đa K mã đầu từ khung đã xác minh, đối chiếu từng mã và quyết định với bộ giảm trạng thái. Nếu không đọc được chỉ mục phụ, tính lại từ nguồn. Sai liên kết trong kết quả đã dựng bị từ chối. Phiếu riêng có thể nằm ngoài danh sách đến hạn nên vẫn dùng danh sách đầy đủ. Đóng kết nối khi thay nguồn hoặc đóng API. Không lưu kết quả hậu kiểm trong bộ nhớ đệm.

### Test-shop và giả định về số dư sổ

[`inventory.weekly-ledger.1`](../../../packages/retail_dashboard/inventory_weekly_ledger.mjs) dùng lại trạng thái tuần đã xác minh, chỉ mục dự báo và bộ mô phỏng chung. Một bước là một tuần kinh doanh trên lịch đã dịch. Hạn mức 1.000.000 đơn vị nguyên của bộ mô phỏng cho phép biểu diễn 100.000 đơn vị hàng theo phần mười. Chỉ nhận số dư sổ cùng kỳ, không âm, trong giới hạn, không mâu thuẫn và có đủ 13 tuần bán liên tiếp. Số dư 0 được phép thử. Không có xác nhận tồn khả dụng thật.

Với `dataset=test-shop`, `store=SHOP`, `channel=-`, mã, ngày và hai khóa nguồn lấy từ `replay`, gửi `mode=WEEKLY_LEDGER` sau khi người xem xác nhận `assumeBook=true`. Nội dung còn lại gồm `snapshot`, `forecast` và `settings`. Khi có dự báo một tuần, `forecast` là cặp mã `index` và `model` vừa đọc, không nhận số lượng do trình duyệt gửi. Thiếu dự báo thì gửi `null`, chỉ giữ đối chứng và bình quân. Khi mở liên kết thiếu tên kênh, giao diện dùng đúng kênh đã xác minh trong trạng thái.

Ba tham số gồm phần số dư giả định dùng được `usablePercent` (0, 50, 100), cỡ lô `pack` (1–1.000), mức dự trữ `safety` (0–10.000). Mỗi cách chọn lô nguyên nhỏ nhất để đạt lượng bán mục tiêu cộng dự trữ sau khi trừ tồn đầu giả định. Đối chứng luôn nhập 0. So sánh cùng một lượng bổ sung khi nhận trước lúc bán và khi lô đó vẫn đang chờ ở lần chốt sau. Không tự đặt lại, không ghi bù thiếu hụt, không gán giá trị tiền. Số bán thử ở các phân vị và trung bình làm tròn đến 0,1. Nguồn gốc của lượng bổ sung giữ nguyên khi đổi mức bán thử.

Chỉ khi mở hậu kiểm mới đọc số bán tại lần chốt sau đúng bảy ngày. Phải dựng lại được kế hoạch và đối chiếu các mã trước khi đọc. Nếu thiếu số bán hoặc vượt kỳ thì bỏ trống bảng. Số dư sau mốc, kể cả giá trị âm hoặc thiếu, chỉ để đối chiếu. Mã kết quả trên trình duyệt còn được xác minh lại với dữ liệu, phiên bản dự báo và lô đã chọn. Đổi tham số hoặc sản phẩm sẽ hủy truy vấn và loại kết quả cũ.

### Chia hàng theo hạn mức tuần

Chế độ `WEEKLY_CAPACITY` dùng [bộ cấp theo lô](../../../packages/retail_dashboard/inventory_capacity.mjs) và [hai đường mô phỏng sẵn có](../../../packages/retail_dashboard/inventory_capacity_simulation.mjs). Nguồn là Test-shop, cửa hàng `SHOP`, kênh `-`, 39 mốc Chủ nhật trong [giao thức](../../../configs/research/inventory-weekly-capacity-v1.json). Mỗi mốc dùng 13 tuần lịch sử và bản dự báo đúng phiên bản. Chỉ mục chứa các khung đã chốt cho toàn cửa hàng, mỗi mã được đọc theo thời gian một lượt. Mã đang mở trên màn hình dùng để giải thích và kiểm phiên bản. Bộ phân bổ xét mọi mã đủ điều kiện, kể cả khi người dùng lọc trang.

- Gửi `assumeBook=true`, `snapshot`, `forecast` gồm `index` và `model`, `settings` và `list`. Các trần `units` và `slots` là số nguyên từ 0 tới 30.000 và 3.000. Cỡ lô `pack` từ 1 tới 1.000. `usablePercent` nhận 0, 50, 100. Danh sách gồm phương pháp, nhóm yêu cầu, đã cấp, cấp một phần hoặc bị hoãn và trang 10 mã. Mỗi mã được cấp ít nhất một lô chiếm một chỗ.
- Các phương án cơ bản ưu tiên mức thiếu so với mục tiêu lớn nhất trước. Hai phương án chia lô chọn tối đa số mã cho phép theo tổng số bán trong lịch sử có thể đáp ứng thêm. Trong nhóm này, cấp từng lô theo phần bán tăng thêm trong 13 tuần, dừng khi không còn lợi ích lịch sử hoặc hết hạn mức. Khi bằng điểm, giữ thứ tự đã xếp. Dùng phần mười nguyên và chỉ cấp trọn lô. Không suy ra nhu cầu bị mất hay giá trị tài chính.
- Giao diện kiểm `inputChecksum`, `outputChecksum`, `planChecksum` và mã quan sát. Hậu kiểm phải khớp kế hoạch và trang trước khi đọc số bán tuần sau. Thiếu kết quả của bất kỳ mã đủ điều kiện nào thì giữ trống đối chiếu toàn cửa hàng. Chỉ ở hậu kiểm mới tách phần thiếu do giới hạn, do mức yêu cầu và do cách cấp. Cận dưới tính khi biết trước số bán không tham gia quyết định. Đổi tham số hủy kết quả cũ.
- [Kiểm độc lập bằng Python](../../../packages/dataset_validation/inventory_capacity.py) dùng Parquet và dự báo đã khóa, kiểm tra từng mã, tuần, giới hạn và phép lấy mẫu lại. [Kết quả](weekly_capacity.json) chỉ áp dụng cho mô phỏng tuần riêng lẻ, không có đơn hàng thật.

## 5. Hiệu năng và phục hồi

Bảng `activity`, `spans` và `catalog` có khóa theo cửa hàng, mã, kênh và thời gian. SQLite theo nội dung cho phép truy vấn có chỉ mục trên Node 24. Không cần nạp lại toàn bộ Parquet khi đổi mã. Chưa có phép đo chứng minh cần thêm DuckDB. Bảng tóm tắt tuần test-shop được dựng từ phép chiếu dùng chung. Khi xem chi tiết, máy chủ đọc lại đúng các dòng nguồn giới hạn trong cửa sổ.

- Dựng vào tệp tạm, kiểm tra dữ liệu và metadata rồi công bố bằng con trỏ. So khớp SHA-256 tệp nguồn, revision, adapter, cấu hình và phép chuyển đổi. Đọc chỉ mục ở chế độ chỉ đọc. Kiểm tra lại dấu tệp trước khi dùng cache. Phân vùng nguyên vẹn được dùng lại. Thay đổi bên trong một phân vùng cần dựng lại phân vùng đó.
- Bộ nhớ đệm giới hạn sáu danh sách cửa hàng–ngày và tối đa bốn vùng dữ liệu Set D. Một worker phụ phục vụ truy vấn Set D đồng thời. Hàng đợi giới hạn 10, thời gian rỗi 60 giây. Có thể chạy tuần tự bằng `SMARTSTORE_INVENTORY_SERIAL=1`.
- Checkpoint bộ giảm xác minh checksum, phạm vi, phiên bản, tham số và cửa sổ hiện hành. Đây là kiểm tra toàn vẹn nội bộ. Không dùng checkpoint từ bên ngoài như bằng chứng đã được ký. [Lần gây lỗi có kiểm soát](recovery.json) giữ nguyên bản đang phục vụ và tệp lỗi.
- Tệp kịch bản ngày `inventory.plan.1` chỉ chứa khóa chọn, tham số và mã đối chiếu. Mở lại đúng nguồn, cửa hàng, SKU, kênh và ngày. Chỉ chấp nhận khi chỉ mục, snapshot, dự báo nếu dùng, phiên bản và kết quả tính lại đều khớp. Tệp không cấp quyền thay đổi trạng thái.
- So sánh luân phiên dùng lại hàng đợi gốc. Một việc trong tuần được phân biệt theo cửa hàng, SKU, kênh, hành động và lý do chính. Một lượt chỉ là đề xuất. Giữ tất cả lần xuất hiện đầu của danh sách gốc, cho phép thay một số lượt nhắc lại với cùng mức ưu tiên và bằng chứng ổn định. Dựng trực tiếp tối đa bảy ngày nếu thiếu chỉ mục phụ hoặc chỉ mục sai phiên bản. [Giao thức](../../../configs/research/inventory-queue-rotation-v1.json) và [đo lường](queue_rotation.json) tách cả các lượt chưa thấy lại trước khi chốt tuần.

**Dựng hàng đợi ngoại tuyến.** [Bộ đọc](../../../scripts/build_inventory_queue.mjs) dùng lại `liveFrame`, có tối đa ba luồng và giới hạn dữ liệu chờ của từng cửa hàng. Với Set C, bộ đọc có thể nạp trước tối đa 140 ngày trong giới hạn 32.000 dòng. Chỉ đưa mã đã xuất hiện, hoạt động đúng cửa sổ và mốc số dư trước cửa sổ vào phép chiếu. Set D giữ bộ nhớ đệm khoảng có sẵn. Mọi kết quả được ghi theo thứ tự danh mục, mỗi cửa hàng là một giao dịch SQLite.

[Bộ ghi](../../../packages/dataset_validation/inventory_queue.py) kiểm tra phạm vi, tên tệp, SHA-256, lược đồ, giới hạn kích thước, khóa cửa hàng và số ngày đã hoàn tất trước khi tiếp tục. Điểm khôi phục là bản ghi nội bộ trong thư mục nghiên cứu. Không nhận tệp đó từ người dùng qua API. Nguồn hay mã dựng khác, tệp dang dở không khớp hoặc còn nhật ký giao dịch sẽ buộc dựng mới. Không nạp dữ liệu từ chỉ mục chưa hoàn tất. [Kết quả so với phiên bản trước](queue_build.json) tách mã tệp, mã dữ liệu nén và mã thứ tự đọc sau giải nén.

## 6. Ranh giới không gian

[Hợp đồng](../../../packages/contracts/spatial_inventory.mjs) dùng khoảng vị trí nửa mở, khác khoảng Set D. Kiểm tra cửa hàng, tầng, phiên, phiên bản hình học, hiệu chuẩn, hệ tọa độ, nguồn thẩm quyền, ánh xạ, quầy/kệ và ngăn. Một SKU có nhiều vị trí nếu khác mã placement. Cùng placement có hai ánh xạ chồng nhau thì giữ lại để kiểm tra. Một quan sát kệ chỉ có hiệu lực khi cùng phạm vi và có trong bằng chứng của trạng thái. Tồn cửa hàng không phân bổ xuống kệ.

Bản này chỉ cấp quyền cho hình học tổng hợp. ShopMap tái dựng, nguồn công khai và Site03 không được liên kết. Không suy ra đồng bộ vật lý, độ chính xác vị trí hoặc tình trạng thật của kệ. Xem [trạng thái kiểm chứng](spatial_binding_status.json) và [cách chạy](demo_guide.md).

Kiểm tra bổ sung trên Windows dùng bộ nhập ShopMap tổng hợp có ở checkout của chủ dự án. Một SKU có số dư cửa hàng là 5 và hai vị trí, số dư từng vị trí đều chưa biết. Quan sát kệ trống tạo yêu cầu kiểm tra ở trạng thái giữ. Bộ nhập từ chối bản chỉ xem và phiên bản hình học khác. Những tệp cục bộ chưa commit ấy không được đưa vào PR. Nhánh này có thể chạy ví dụ R12 độc lập với các tệp trên.

## 7. Phát lại bản tin theo phút

[Tệp nguồn](../../../configs/research/inventory-nhi-v1.json) khóa các bản lưu và cả hàm chiếu dữ liệu. Chỉ giữ mã thay thế của cơ sở, vị trí dòng, hai số dư và mốc thời gian. Trong 122 lần lưu, 39 lần công bố lại trùng nội dung. Số dư 0 khác với thiếu dòng. Bản đăng lại giữ tuổi từ đồng hồ nguồn và không tạo biến động mới.

- Dùng giờ lưu của kho lưu trữ làm mốc biết gần đúng. Hai phiên ngày 23 và 28/03/2020 tách rời. Mỗi phiên có 61 mốc. Danh mục chỉ gồm cơ sở đã xuất hiện. Khi cơ sở vắng ở mốc chọn, vẫn có thể xem lần báo gần nhất ở phần bằng chứng.
- Dùng mốc ở vị trí thứ năm sau mốc chọn để đánh giá số dư công bố bằng 0. Khoảng cách này có thể khác 10 phút. Bản tin lặp vẫn chiếm một vị trí trên lịch đọc. Những lần thiếu bản ghi và các mốc vượt cửa sổ có mẫu số riêng. [Kết quả](intraday_results.json) tách các lượt cảnh báo ra khỏi số đợt chuyển trạng thái.
- Chỉ mục quan sát và chỉ mục điểm có vòng đời độc lập. Màn hình dùng phiên bản điểm của danh mục trong cả khóa truy vấn và yêu cầu chi tiết. Nếu chỉ mục đổi giữa hai yêu cầu, máy chủ bỏ điểm trước khi tạo việc, giữ nguyên số dư và mô phỏng nhịp đọc. Người xem có thể nạp lại bảng điểm. Nhãn tương lai chỉ có trong hậu kiểm.
- [Cùng hàm so sánh cách nhắc](../../../frontend/src/intelligence/inventory/reminders.ts) chạy trong React và Node 24. Chỉ đọc thêm danh sách ngay trước khi mở so sánh, kiểm tra cả hai đồng hồ, phiên bản, thứ tự và cặp cơ sở–loại hàng. Chữ ký bao gồm đầu vào, danh sách ở mốc chọn và kết quả của năm cách nhắc. Tệp lưu không chứa nhãn tương lai. [Bộ đo](../../../scripts/measure_inventory_reminders.mjs) chốt lịch của cả buổi trước khi mở phần kết quả. Xét riêng các đợt có năm số dư dương ngay trước số 0, theo lịch đăng và theo đồng hồ nguồn. Mã băm và đối chiếu theo nhóm ở [kết quả](intraday_reminders.json).

### Sáu buổi bổ sung và hậu kiểm cả buổi

[Giao thức](../../../configs/research/inventory-nhi-transfer-protocol-v1.json) chốt chuỗi bản tin, mốc huấn luyện, phiên bản mô hình, đặc trưng, cách ghép và so sánh trước khi đọc số dư. [Bảng nguồn](../../../configs/research/inventory-nhi-transfer-v1.json) giữ SHA-256, số dòng, tệp chiếu rút gọn và quan hệ giữa mỗi lần lưu với lần xuất hiện đầu. Mỗi buổi có một cặp chỉ mục riêng. Chỉ tái sử dụng khi khớp nội dung nguồn, mã biến đổi, phiên bản, ngày và mô hình. Chuyển ngày sẽ đóng cặp chỉ mục không còn liên quan. Không dùng lịch sử qua đêm.

Đường `intraday-replay.json` nhận thêm `session=1` khi có `review=1`, cả `index` và `scoreIndex` đúng và ngày có điểm. Không truyền `stride` trong truy vấn này. Cần chọn bản tin mà cơ sở đã xuất hiện. Phiên bản `inventory.nhi.session.1` trả 61 mốc của một cơ sở và một loại hàng. Đọc bảng điểm và tập được chọn đã lưu trước khi ghép kết quả. Tách bản tin không dự báo, ngoài buổi, thiếu dòng và có kết quả. Nhánh hậu kiểm không tạo trạng thái hay quyết định. Giao diện chỉ yêu cầu khi mở phần đối chiếu, bỏ dữ liệu không khớp cơ sở hoặc phiên bản, tắt hậu kiểm khi chọn mốc.

[Phép kiểm](../../../packages/dataset_validation/inventory_nhi_report.py) xếp hạng lại bằng SQL trên toàn bộ cặp có số dư dương. Đối chiếu với nhóm 1% được API chọn, tính lại AP theo nhóm điểm bằng nhau, Brier, sai số hiệu chỉnh mười khoảng, năm cách nhắc và hai loại cửa sổ. Chi tiết theo nhóm cơ sở hoặc loại hàng ở `forecasts` dùng xếp hạng riêng của nhóm. Phần `work` và `precisionBounds` chia nhóm sau khi đã xếp hạng chung. Không so trực tiếp hai mẫu số.

## 8. Bảo toàn kết quả Set D đã khóa

Việc mở rộng mã dùng chung làm thay đổi metadata xây dựng ngay cả khi dữ liệu và kết quả tính không đổi. Chỉ mục mới phải khớp mã hiện hành để phục vụ. Bộ đánh giá cũ tiếp tục gắn với phiên bản đã công bố.

[Bộ đối chiếu](../../../packages/dataset_validation/inventory_balance_replay.py) xác minh lại chữ ký nội dung từng bảng theo khóa ổn định. Toàn bộ 72.630 dòng đặc trưng, ba mô hình và 13.398 dự báo, gồm mã trạng thái và phần giải thích, trùng với nghiên cứu đã khóa. Cả ba đợt đánh giá và kết quả gộp đều khớp đến độ chính xác công bố. [Bằng chứng](study_inputs.json) lưu hai mã chỉ mục riêng trong `intervalReplay`. Không thay đổi [phân tích độ nhạy](balance_sensitivity.json), ngưỡng hay nhãn chọn mẫu. Thay đổi nội dung thật sẽ chặn đối chiếu và cần một nghiên cứu có phiên bản mới.

[Lần dựng lại sau khi thêm luồng nhập xuất](projection_replay.json) so từng khóa và nội dung nén của 37.081 hàng đợi cửa hàng–ngày và 143 bản tổng hợp test-shop. Toàn bộ đều khớp. Bốn ví dụ Set D đổi đúng một trường mã tệp khi dựng lại. Thay giá trị đó bằng địa chỉ cũ trong phản hồi đã đo thu được đúng băm đầu ra cũ ở cả bốn ca. Danh sách ca mới vẫn kiểm tra nghiêm ngặt toàn bộ nội dung. Không bỏ qua trường địa chỉ khi phát lại.

## 9. Đối chiếu nhập xuất ở phạm vi tổng hợp

[Giao thức](../../../configs/research/inventory-commercial-flow-study-v1.json) và [danh mục tệp](../../../configs/research/inventory-commercial-flow-v1.json) giới hạn phạm vi ở kho tập kết ngũ cốc của Canada. Mỗi khóa gồm phiên bản công bố, tỉnh, mặt hàng và tuần. Dùng `locationId` và `commodity`, giữ `storeId`, `sku` và doanh số bằng null. Không đưa vào danh mục bán lẻ. CSV có giấy phép mở của Canada. Giữ các bảng tuần để kiểm tra theo điều kiện sao chép phi thương mại. Không phân phối lại bảng.

- [Adapter](../../../packages/dataset_validation/inventory_commercial.py) chọn cột tuần hiện tại, loại số lũy kế và nhóm kho khác. Đọc XML trong giới hạn kích thước, chuyển đơn vị nghìn tấn thành số tấn nguyên. Mỗi quan sát có một dòng CSV, địa chỉ ô kiểm tra và hai mã tệp. Cùng một lượng xuất hiện trong hai bản được tính một lần.
- Các loại `InventorySnapshot`, `StockReceipt` và `Dispatch` đi qua bộ giảm bằng chứng và hàm đối chiếu chung. Phần dư bằng tồn cuối trừ tồn đầu trừ nhập cộng xuất. Dòng khác và điều chỉnh chưa biết. Số 0 làm tròn chưa chứng minh kho trống. Chính sách riêng chỉ tạo việc kiểm tra khi ghép kỳ không an toàn hoặc chênh lệch vượt biên làm tròn giả định. Không huấn luyện mô hình bán lẻ hay phát lệnh đặt hàng.
- Dùng ngày thẩm định 01/01/2027 làm mốc biết bản cuối vụ. Tuần 48 có ngày chốt mâu thuẫn. Không dùng số dư đó làm đầu kỳ 49. Tuần 51 thông báo hoãn nên số 0 chưa xác minh. Tuần 52 có khoảng báo cáo chồng lấn. Chỉ với tùy chọn kỳ gộp mới đối chiếu số chốt tuần 50 và 52 cùng hai luồng 11 ngày. Đây là phép thử bổ sung sau khi đã xem tiêu đề, tách khỏi quần thể tuần.
- [API](../../../packages/retail_dashboard/inventory_commercial_api.mjs) yêu cầu `dataset=cgc-primary`, `review=1`, `region`, `week` và cờ `combined` tùy chọn. Chỉ tuần 52 nhận `combined=1`. `commercial-catalog.json` trả 15 nhóm. `commercial-replay.json` còn yêu cầu `commodity`, `revision`, `index` và `snapshot`. Lịch sử dừng ở tuần chọn. React đối chiếu cả số liệu và mã tham chiếu, từ chối lỗi dấu hoặc ghép sai nhóm. Không mở hậu kiểm tự động từ URL.
- [Đối chiếu riêng bằng Python](../../../packages/dataset_validation/inventory_commercial_study.py) đọc khối lượng nguyên, kiểm tra các kỳ, chênh lệch và phép thử ẩn từng nguồn từ kết quả bộ giảm. Phép thử rút dữ liệu chỉ trả kịch bản `SIMULATION_ONLY`. Giữ số báo cáo và băm trạng thái trước, sau như nhau.

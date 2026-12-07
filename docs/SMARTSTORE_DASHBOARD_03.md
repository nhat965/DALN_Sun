# SmartStore · Business Dashboard 03

```powershell
node packages/retail_dashboard/server.mjs --product
```

Mở `http://127.0.0.1:18767/product/` và chọn **Bán hàng**, **Tồn kho**, **Dự báo** hoặc **Phân tích thương mại**. Dashboard hành vi và mô phỏng thương mại cùng một giao diện. Mô phỏng thương mại có lịch UTC riêng gồm 28 ngày và dùng lượt vào tổng hợp riêng, không ghép với fixture mặt bằng 16 giây của Dashboard 02. Site03 và Scene041 vẫn ở chế độ `RESEARCH`. Chế độ `RETAIL_PILOT` hiển thị điều kiện kết nối dữ liệu thực. [Dashboard 02](SMARTSTORE_DASHBOARD_02.md) · [Roadmap sản phẩm](SMARTSTORE_PRODUCT_ROADMAP.md)

## Hợp đồng POS và tồn kho 1.0

Adapter `buildCommerce` nhận một tài liệu JSON-like đã chuẩn hóa gồm `schemaVersion: 1`, `scope`, `coverage`, `catalog`, `receipts`, `inventory`. Nó từ chối trường lạ, bao gồm trường định danh cá nhân, và trả lỗi `RETAIL_COMMERCE_INVALID` trước khi công bố kết quả. Phiên bản đang chạy nhận `SIMULATION`/`SIMULATED_DATA`, VND với đơn vị nhỏ nhất là 1 đồng, timestamp ISO UTC và cửa sổ ngày `[start, end)` tối đa 366 ngày. API chỉ đọc phục vụ fixture cố định qua loopback. Chưa có endpoint tải lên tệp hoặc tự nối POS thực.

| Thành phần | Trường và quy tắc |
|---|---|
| Scope và coverage | `id`, `storeId`, `mode`, `classification`, `currency`, `timeZone`, `start`, `end`. Mỗi ngày UTC cần đúng một marker `{date, complete: true}`. Một ngày đã xác nhận đủ, có 0 biên lai `SALE` hoặc `REFUND`, là ngày 0 quan sát được. Thiếu, trùng hoặc không đủ ngày làm adapter từ chối toàn cửa sổ. |
| Catalog | `sku`, `name`, `group`. SKU duy nhất trong cửa hàng và phải tồn tại trong catalog trước mọi sự kiện. |
| Biên lai | `id`, `timestamp`, `status`, `lines`. Mỗi dòng có `sku`, `quantity` nguyên dương, `unitPriceMinor`, `discountMinor` nguyên không âm. Discount là tổng cho dòng, không nhân lần nữa theo số lượng. Một SKU xuất hiện tối đa một lần trong biên lai chuẩn hóa. `SALE` hoàn tất tăng số giao dịch. `CANCELED` giữ dấu vết và đóng góp 0 cho doanh thu, giao dịch và tồn. |
| Hoàn tiền | `REFUND` có ID riêng và `originalReceiptId` trỏ tới `SALE` sớm hơn trong cửa sổ. Số lượng và tiền hoàn tích lũy theo biên lai–SKU không vượt dòng gốc. Ghi khoản hoàn vào ngày của sự kiện. Một lần hoàn tiền chỉ thay đổi báo cáo tài chính và đơn vị bán thuần. Hàng chỉ trở lại tồn sau sự kiện nhập hoặc điều chỉnh vật lý. |
| Tồn đầu kỳ và biến động | Mỗi SKU có `opening` gồm `onHand` và `threshold`. Sự kiện có `id`, `timestamp`, `sku`, `kind`, `quantity`, thêm `incomingId` khi `RECEIVE`. Bán hàng trừ tồn một lần. `RESTOCK` nhập vật lý trực tiếp, `ADJUSTMENT` là số nguyên có dấu, `INCOMING` chỉ tăng số đang về. `RECEIVE` khớp đơn đang về cùng SKU, theo đúng thứ tự thời gian, có thể nhận một phần. Nhận làm giảm đang về và tăng tồn vật lý. Cấm tồn âm, nhận quá số đặt hoặc lặp ID. |
| Gợi ý bổ sung | Tồn bằng 0 là hết hàng. Tồn dương ≤ ngưỡng là tồn thấp. Đề xuất `max(0, ngưỡng − tồn − đang về)` chỉ để bù tới ngưỡng. Chưa xét lead time, batch tối thiểu, tồn an toàn hay quyết định đặt mua tự động. |

Doanh thu thuần bằng tiền dòng bán sau giảm giá trừ khoản hoàn. Giá trị thuần mỗi giao dịch lấy doanh thu thuần chia số biên lai `SALE` và làm tròn tới đồng. Đơn vị thuần mỗi giao dịch lấy số đơn vị bán trừ đơn vị hoàn rồi chia số biên lai `SALE`. Chỉ số theo ngày, nhóm và SKU được đối chiếu với tổng kỳ. Khi số giao dịch bằng 0, chỉ số bình quân là `null`. Số đơn vị bán trước hoàn trả được giữ riêng để làm biến dự báo.

## Giá trị đối chứng mô phỏng

| Chỉ số · `SIMULATED_DATA` | Giá trị |
|---|---:|
| Cửa sổ UTC | 01/01/2026 đến trước 29/01/2026 |
| Giao dịch bán | 54 |
| Trước giảm giá | 7.098.000 đ |
| Giảm giá | 25.000 đ |
| Sau giảm, trước hoàn | 7.073.000 đ |
| Hoàn tiền | 161.000 đ |
| Doanh thu thuần | 6.912.000 đ |
| Đơn vị bán trước hoàn / đơn vị thuần | 202 / 199 |
| Giá trị thuần mỗi giao dịch | 128.000 đ |
| Đơn vị thuần mỗi giao dịch | 199/54 ≈ 3,69 |
| Lượt vào / tỷ lệ giao dịch trên lượt vào | 683 / 54÷683 ≈ 7,91% |

Ngày 08/01 có marker đầy đủ và số bán, giao dịch, lượt vào quan sát bằng 0. Tỷ lệ giao dịch trên lượt vào ngày đó là chưa xác định do mẫu số bằng 0. Mật ong kết kỳ hết hàng với tồn vật lý 0, đang về 3 và đề xuất bổ sung 2 để đạt ngưỡng 5. Bánh gạo giòn còn 1, đang về 10 và đề xuất 7 để đạt ngưỡng 18. Đây là trạng thái và đề xuất trên fixture, phục vụ kiểm thử số học và hành vi giao diện.

## Phân tích kết hợp và dự báo

- **Đối chiếu lưu lượng–doanh thu.** Ghép tổng hợp theo `storeId`, chế độ, provenance, cùng lịch UTC và đúng cửa sổ. Tỷ lệ đếm giao dịch trên lượt vào, không truy nguyên lượt mua của một người. POS, hành vi và ảnh nghiên cứu giữ khoá riêng. Ba ánh xạ SKU–vùng do fixture khai báo với mẫu số lượt vào cửa hàng, không quy doanh thu của SKU cho người đã ghé vùng.
- **Khung giữa ngày và checkout.** Fixture có đếm lượt vào giữa ngày 11:00–14:00 UTC, lượt đến checkout và phút có nhân viên. Quy tắc kiểm tra khung đông dựa trên lượt vào đã ghi nhận. Phép so công suất dùng giả định 3 phút phục vụ/lượt. Hai quy tắc cần đo thêm thời gian chờ và khối lượng phục vụ trước khi áp dụng cho vận hành thực.
- **Bố trí và trước/sau.** Gợi ý vị trí chỉ dùng SKU đã ánh xạ. So sánh hai kỳ 14 ngày cho phép đọc doanh thu, lượt vào và số giao dịch cùng mẫu số. Kỳ đầu **315 lượt, 26 giao dịch, 3.455.000 đ**. Kỳ sau **368 lượt, 28 giao dịch, 3.457.000 đ**. Mỗi giả thuyết kèm phạm vi, giả định, giới hạn và phép kiểm chứng, gồm đối chứng phù hợp nếu cần đo tác động.
- **Dự báo cơ sở.** Mục tiêu là số đơn vị bán trước hoàn mỗi ngày, một quan sát đại diện có thể thấp hơn nhu cầu khi hết hàng. Cần ít nhất 21 ngày UTC liền mạch với dữ liệu đầy đủ. Fixture dùng 21 ngày lịch sử ban đầu và 7 ngày holdout theo thứ tự thời gian. Mỗi dự báo một bước chỉ dùng kết quả đã xuất hiện trước ngày cần dự báo, gồm quan sát holdout của ngày trước khi đã đến ngày kế tiếp. Naive dùng ngày trước, seasonal naive dùng 7 ngày trước và moving average dùng 3 ngày trước. Báo MAE theo đơn vị sản phẩm/ngày, không báo phần trăm accuracy. Dự báo sau kỳ là ước tính mô phỏng và chưa có giá trị quan sát tương lai để chấm.

| Baseline | MAE trên 7 ngày giữ lại | Ước tính 29/01/2026 |
|---|---:|---:|
| Naive | 3,29 | 6 |
| Seasonal naive | 2,14 | 8 |
| Trung bình trượt 3 ngày | 2,00 | 7,67 |

## Chuẩn bị pilot thực

1. Chốt một cửa hàng và quyền nghiên cứu bằng văn bản. Kiểm tra camera cửa vào/ra, lối đi, checkout, vùng bị khuất, khung giờ ghi và camera bị mất. Lưu calibration, sai số ảnh–sàn và độ trôi đồng hồ, cùng mặt bằng, đúng site và revision.
2. Chuẩn hóa nhãn vào/ra có hướng, polygon và phiên bản vùng, bắt đầu/kết thúc hàng đợi khi cần đo thời gian chờ. Tách phiên đánh giá để so đếm tay với camera. Trajectory giữ định danh vô danh theo phiên, trạng thái mất và mốc thời gian. Tạo bảng tổng hợp theo cửa hàng–ngày hoặc khung giờ trước khi so với POS.
3. Yêu cầu POS xuất biên lai, dòng SKU, trạng thái, mốc UTC hoặc offset xác minh được, tiền tệ, chương trình giảm giá và tham chiếu hoàn. Kèm coverage và định nghĩa thuế. Quy định đối soát các khoản hoàn cho đơn trước cửa sổ trước khi bật KPI.
4. Yêu cầu master SKU có nhóm, thời gian SKU–vùng có hiệu lực, snapshot đầu kỳ, phiếu nhập, điều chỉnh, đơn đang về, ghi nhận đã nhận và ngưỡng đặt lại. Đối chiếu sổ kho với snapshot cuối kỳ. Đánh dấu ngày hết hàng khi dùng số bán làm biến đại diện cho nhu cầu.
5. Chốt quyền đọc, thời hạn giữ raw và dữ liệu dẫn xuất, quy trình làm mờ, lọc thông tin khách hàng trong POS và trách nhiệm đối soát. Chỉ lưu khoá giao dịch để xử lý kế toán. Không tạo khoá nối với trajectory. Ghi thiết kế can thiệp, biến gây nhiễu và nguồn outcome trước khi đo tác động.

Nguồn thực cần phê duyệt riêng trước khi thu thập hoặc chạy inference. [Điều kiện camera và mặt bằng](SMARTSTORE_DASHBOARD_02.md) · [Quyền riêng tư](PRIVACY_AND_SECURITY.md)

## Tái lập

```powershell
$env:SMARTSTORE_FORBID_MODEL_INFERENCE = '1'
node --test tests/retail_commerce.test.mjs tests/retail_simulation.test.mjs tests/retail_dashboard.test.mjs
```

Với bundle nghiên cứu đã xác minh cục bộ, đặt `SMARTSTORE_RETAIL_EVIDENCE=1` để chạy thêm các kiểm tra Site03. Để kiểm tra UI, trỏ `SMARTSTORE_REPLAY_PLAYWRIGHT` tới module Playwright có sẵn và chạy `node --test --test-concurrency=1 tests/retail_commerce_browser.test.mjs tests/retail_product_browser.test.mjs` trên máy có Chrome. Các tập tập trung chạy riêng vì runner `all` dùng danh sách cố định.

Ngày 2026-12-05, Dashboard 03 đạt `PASS_WITH_WARNINGS`. Kiểm thử tập trung 15/15, Chrome desktop/mobile PASS và cả năm manifest qua kiểm tra semantic với cảnh báo nguồn đã biết. Full model-free regression đạt 601 PASS, 0 FAIL, 0 SKIP, gồm security 98/98 và Site03 Replay 17/17. Hai file yêu cầu inference bị chặn theo phạm vi. SHA-256 của kết quả commerce tái lập là `38c62ecf328bbc5b2893f776680866fae5fb523eb445e5f7aa3d2971b05b3526`. Digest Dashboard 02, 204 entry Replay Site03 và các pin manifest, seal, scoring Scene041 đều khớp. [Tổng hợp nghiệm thu](../reports/generated/smartstore-dashboard-03-acceptance-35cb6204ce6f4c6897c65b963c2cbb16/acceptance-summary.json)

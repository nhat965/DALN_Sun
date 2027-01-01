# Mở và kiểm tra SmartStore Inventory v1

## Trên máy Windows đã chuẩn bị

Mở **D:\SmartStore_Demos\Mo_SmartStore_Inventory_v1.cmd**. Trình mở sử dụng worktree `D:\SmartStore_Worktrees\inventory-digital-twin-v1`. Giữ cửa sổ lệnh mở trong lúc xem và nhấn Ctrl+C trong chính cửa sổ đó khi kết thúc. Cổng mặc định là 18809. Nếu cổng bận, dùng địa chỉ mới được in ra. Không cần tắt dịch vụ khác.

- **Xem nhanh trong 3 phút**. Chọn **Tình huống**, xem một số tồn âm và một trường hợp thiếu bản ghi. Mở **Bằng chứng nguồn**, **Công việc** và **Phát lại**. Sau đó chọn ca Set C ở mục 5 để thử thời gian giao.
- **Xem video có chú thích tiếng Việt**. Mở `D:\SmartStore_Demos\Xem_SmartStore_Inventory_v1.lnk`. Bản quay ngày 01/01/2027 dài 4 phút 59 giây, Full HD, từ giao diện đang chạy trên dữ liệu công khai. Bản quay có trước chức năng lưu phiếu và hậu kiểm cả buổi. Xem ảnh hoặc mở ứng dụng để thử những thay đổi sau đó.
- **Xem thao tác kiểm tra và chia hàng**. Mở `D:\SmartStore_Demos\Xem_SmartStore_Inventory_v1_VanHanh.lnk`. Video Full HD thứ hai dài 2 phút 32 giây, có 23 chú thích tiếng Việt. Ứng dụng gọi API cục bộ 31 lần trong lúc quay. Bản này quay trước khi tối ưu chỉ mục tuần và sửa bộ chọn cửa hàng LT. Video không minh họa LT.
- **Xem ảnh**. Thư mục `D:\SmartStore_Runs\inventory-digital-twin-v1\output\playwright\2027-01-01T18-21-52-161Z` có 88 tệp ảnh từ 89 lần chụp, tên `weekly` dùng hai lần. Bắt đầu với `overview.png`, `negative.png`, `missing.png`, `simulation-means.png`, `lost-opportunity.png`, `morning.png`, `flows.png` và `capacity-review.png`. Ảnh và video ở máy cục bộ.

Trong PowerShell có thể kiểm tra và mở bằng lệnh sau.

```powershell
Set-Location -LiteralPath 'D:\SmartStore_Worktrees\inventory-digital-twin-v1'
npm run retail:inventory:doctor
npm run retail:inventory:dev -- --open
```

Trên bộ chỉ mục đã đo, tổng quan đầu tiên là Set C, STR-016, ngày 20/04/2026. Trong 133 mã từng xuất hiện, 62 mã có số tồn kỳ này, 9 mã báo 0 và 71 mã có thông tin cũ. 121 việc đang mở, 35 việc đến kỳ, hiển thị 10 lượt đề xuất. Bấm vào từng chỉ số để xem phạm vi tương ứng. Số việc mở có thể lớn hơn số lượt đề xuất trong ngày.

Các lựa chọn có thể lưu bằng địa chỉ hiện hành. Đổi cửa hàng sẽ bỏ lựa chọn mã cũ. Với nguồn theo tuần, chọn Chủ nhật. Nếu URL sai phạm vi, dùng thao tác phục hồi trên màn hình. **Hậu kiểm** cho phép đọc kết quả sau mốc chốt. Tắt chế độ này trước khi đánh giá quyết định tại mốc cũ. Không có lệnh đặt hàng, giao việc thật, gửi thông báo hay xác nhận tồn kệ thật.

## Giữ danh sách cần đối chiếu

1. Mở Set C, STR-016 ngày 20/04/2026. Chọn **Công việc**, 5 lượt và **Đến hạn, chưa có lượt**.
2. Chọn PROD-0000059, mở **Vì sao xếp việc này?** và chọn **Cần đối chiếu**. Đánh dấu **Đã đọc** cho PROD-0000060.
3. Bấm **Xem phiếu kiểm tra** rồi **Lưu phiếu**. Tệp JSON chỉ giữ liên kết tới công việc và dấu trên cùng kỳ. Tải lại trang, mở **Phiếu kiểm tra** rồi chọn **Mở phiếu**.
4. Kết quả đã kiểm tra trên Chrome là hai dấu được khôi phục, hai mã vẫn ở hạng 6 và 7. Mở lại cùng phiếu không thêm dòng trùng. Sai cửa hàng, chỉ mục, bằng chứng, trạng thái đóng việc hoặc dấu mâu thuẫn đều bị từ chối. Không có thao tác xác nhận đã kiểm đếm.

Phiếu gom cả các việc đang bị bộ lọc ẩn. Nếu chưa lưu ra tệp, dấu sẽ mất khi tải lại. Ảnh `inspection-sheet.png` ở lần kiểm tra `2027-01-01T13-29-52-374Z` trong thư mục Playwright trên máy cục bộ.

## Xem lại công việc sau tối đa bảy ngày

```powershell
npm run retail:inventory:dev -- --open followup
npm run retail:inventory:case -- followup --review
```

Mở **Hậu kiểm 7 ngày của công việc**. Tại STR-1006, Set D, PROD-100435, CH-1 ngày 16/01/2026, việc kiểm tra nguồn tồn xếp đầu. Cần thấy thiếu số cả sáu ngày sau đó. Ngày 23/01, nguồn lần đầu báo lại 1. Đã xác minh trên sổ và bằng lệnh. Kết quả không chứng minh nguồn đã được sửa hoặc đã nhập một đơn vị. Bỏ `--review` để xem lại riêng mốc gốc.

- Trong **Tình huống → Tồn âm**, PROD-138995 ở hạng 30 ngày 21/03/2026. Cả tuần sau vẫn là −2 từ cùng một dòng, trùng việc đến hạn cả bảy ngày. Chọn ngày để mở đúng bản phát lại khi đó, với hậu kiểm tắt.
- Chọn **Công việc → Hậu kiểm 7 ngày sau đề xuất** ở cùng ngày và K = 10. Toàn bộ mười lượt đầu đều trỏ tới cùng dòng tồn của từng mã ở ngày 1, 3 và 7. Thử thay đổi mã trong danh sách. Nếu đã ghi dấu, chọn một dòng trên phiếu để xem cả các việc ngoài hạn mức.
- Ở Set C, STR-016 ngày 20/04/2026, hai dấu trên phiếu ở ví dụ trước đều vượt cuối kỳ hậu kiểm. Các ngày chưa được quan sát không được tính là 0. Đã thử các đường đi này trong Chrome. Ảnh `work-followup.png`, `followup-320.png` và `negative-followup.png` nằm dưới `output/playwright/2027-01-01T16-01-39-730Z` tại vùng kết quả. Không có bước tự đóng công việc.

## So sánh khi nhiều mã cùng cần kiểm tra

```powershell
npm run retail:inventory:dev -- --open priority
npm run retail:inventory:case -- priority
npm run retail:inventory:replay -- priority
```

Trong **Tình huống → Luân phiên việc đồng hạng**, mở **So sánh ưu tiên mã có bán**. Nguồn Set D, STR-1006, CH-1, từ thứ Hai 16/03 đến 21/03/2026. Chọn 10 lượt. Đã kiểm tra trên trình duyệt và bằng lệnh.

1. Ngày 21/03 có 92 việc đến hạn. Trong sáu trường hợp có bán và tồn âm, bằng 0 hoặc thiếu, có thể dành hai lượt cho PROD-165956 hạng 46, tồn −1 và PROD-166362 hạng 52, tồn 0. Cả hai đều bán 1 theo nguồn.
2. Mở **Vì sao có thể đổi lượt 2?** để thấy PROD-100364 trong danh sách gốc. Khi ưu tiên có bán, các mã luân phiên PROD-141953 và PROD-143377 bị dời. Cả hai đều giữ cùng khoảng tồn 0 qua hai ngày. Có thể bỏ lỡ một lần kiểm đếm quan trọng.
3. PROD-138995 hạng 30 đã có lượt trong mô phỏng ngày 19/03 khi tồn −1. Ngày 21/03, tồn −2, cùng lý do kiểm tra. Mở mã để xem số mới, hoặc bấm **Xem 19/03/2026** để đối chiếu mốc trước. Chưa biết đã có người xử lý hay chưa.
4. Chọn **Chỉ thiếu số tồn**. Hai đề xuất chuyển thành PROD-168855 và PROD-175923, hạng 63 và 70. Mở mã đầu tiên. Việc cần làm là kiểm tra nguồn. Không coi tồn bằng 0. Nút **Công việc đang mở** quay về phương án đang xem. Hạng gốc và danh sách phân bổ thực tế của ứng dụng không đổi.

Nếu chưa có chỉ mục tùy chọn, chạy `npm run retail:inventory:queue` sau khi xây dựng chỉ mục nguồn. Lệnh `npm run retail:inventory:priority` đo cả ba ngân sách trên tất cả cửa hàng. Chỉ mô phỏng đề xuất, không có xác nhận hoàn thành.

## Tình huống có thể mở lại

Mỗi lệnh `dev` mở một phiên. Có thể dùng menu **Tình huống** trong phiên hiện tại hoặc đóng phiên này trước khi chạy lệnh kế tiếp. Để kiểm tra ngay trên dòng lệnh, thay `dev -- --open` bằng `case --`. Thêm `--review` ở các ca hỗ trợ hậu kiểm. Kết quả dưới đây được đối chiếu với lần chạy thực tế. Các ca được chọn sau khi xem lịch sử nên chỉ dùng để kiểm tra cách đọc hệ thống.

### 1. Kiểm đếm khi số dư âm

```powershell
npm run retail:inventory:dev -- --open negative
```

Set D, **STR-1006 · PROD-138995 · CH-1**, chốt 21/03/2026. Xem biểu đồ, số dư, dòng khoảng và công việc liên quan. Cần thấy yêu cầu đối chiếu phiếu nhập, xuất, hoàn hàng trước khi cân nhắc bổ sung. Kết quả đã đọc là **−2**, bán **1**, `REVIEW_NEGATIVE_INVENTORY`, ưu tiên cao. Số âm là giá trị sổ. Không suy ra nguyên nhân, số thiếu thực tế hay trách nhiệm cá nhân.

### 2. Có bán nhưng chưa biết số tồn

```powershell
npm run retail:inventory:dev -- --open missing
npm run retail:inventory:case -- gap --review
```

Set D, **STR-1006 · PROD-100353 · CH-1**, ngày 19/01/2026. Mở lịch sử, dữ liệu còn thiếu và mô phỏng. Cần thấy số tồn chưa biết và bị chặn lập kế hoạch. Đã đọc **2 đơn vị bán**, tồn `null`, `UNKNOWN_INVENTORY` và `REVIEW_MISSING_COVERAGE`. Lệnh thứ hai kiểm tra một khoảng thiếu khác của PROD-100435 vào 16/01/2026. Dữ liệu bổ sung ở những ngày sau chỉ dùng để hậu kiểm.

### 3. Phân biệt nguy cơ thiếu với hiện tượng chốt sổ

```powershell
npm run retail:inventory:dev -- --open risk
npm run retail:inventory:case -- closing
```

Set C, **STR-006 · PROD-0000202**, đối chiếu 26/01 và 04/02/2025. Mở chi tiết ngưỡng, lịch sử, dữ liệu dùng dự báo và dòng chưa giải thích. Ngày 04/02 có số dư **2**. 28 ngày có số bán, 3 ngày có khả năng bị giới hạn bởi tồn, tốc độ 2,36 mỗi ngày. Có 22 đoạn dài 7 ngày. Phân vị 90% là **63**. Kết quả `MONITOR_STOCKOUT_RISK` yêu cầu kiểm tra tồn. Phép so sánh giả định đơn vị 1:1. Không có xác suất hết hàng đã hiệu chỉnh.

Ở mốc 26/01, số dư chuyển **1.698 → 28** trong khi bán 0. Đối chiếu lịch chốt và nguồn gốc trước khi diễn giải phần dư −1.670. Không dùng biến động này để ước lượng thất thoát. Ca `volatile` ở STR-010, PROD-0000148 ngày 26/07/2025 bổ sung ví dụ sàng lọc hàng dư trên cùng nguồn.

### 4. Tranh chấp lượt kiểm tra và một cơ hội bị mất

```powershell
npm run retail:inventory:dev -- --open allocation
npm run retail:inventory:case -- allocation --review
npm run retail:inventory:case -- lastslot --review
```

FreshRetailNet-LT, tuần bắt đầu 14/10/2024, cấp lượt ở cuối các ô 06–18, theo dõi tới hết ô 21. Chọn K = 10 ở **Phân bổ kiểm tra**, xem số lượt còn và lý do giữ lượt ở ô 11. So sánh P0, P3, P5, sau đó mới bật hậu kiểm. Đổi K = 5 hoặc 20 để xem độ nhạy. Giờ là ô tổng hợp của nguồn.

| Mốc và mã | Cần kiểm tra | Kết quả đã đọc |
|---|---|---|
| 17/10, cửa hàng 16, SKU 156 | Giữ cơ hội buổi sáng | P0 và P5 dùng lượt 5 ở ô 11, sớm hai ô giờ. P3 cấp ở ô 12, sát lần chuyển cờ ở ô 13. |
| 19/10, cửa hàng 358, SKU 376 | Giá của việc giữ lượt cuối | P0 dùng lượt 10 ở ô 11, sớm ba ô giờ. P3 và P5 bỏ lỡ. P5 cấp lượt 10 cho SKU 241 ở ô 15 và báo sai. Mở với `dev -- --open lastslot`. |

Đây là hồi cứu trên cờ theo giờ của LT. Chưa đủ bằng chứng chuyển mặc định từ P0.

**Kiểm tra mốc thời gian của danh sách.** Tắt hậu kiểm và chọn tuần 21/10/2024. Ngày 21, cửa hàng 723 chưa đủ điều kiện ở ô 06. Đổi sang ngày 22, chọn 723 rồi quay về ngày 21. Đã kiểm tra trên Chrome rằng ô chọn để trống, có giải thích và các quyết định ngày 22 biến mất. Danh sách toàn tuần chỉ dùng trong hậu kiểm.

### 5. Đổi thời gian nhận hàng và phát lại ba phương án

```powershell
npm run retail:inventory:dev -- --open simulate
npm run retail:inventory:simulate -- --compare-leads
```

Set C, **STR-026 · PROD-0000116**, chốt 28/10/2024. Mô phỏng 21 ngày tiếp theo, 29/10–18/11, cùng lịch sử đầu vào.

1. Ở **Mô phỏng nhập hàng**, đặt A là **Theo điểm đặt lại**, giao sau 3 ngày, lượng 10, điểm đặt lại 3, tồn an toàn 1. Dùng lịch sử và để trống nhu cầu.
2. Với B và C chọn **Tự chọn chính sách và ngày giao**, giữ quy tắc theo điểm đặt lại, lần lượt 1 và 7 ngày. Mở **Chu kỳ, giới hạn, độ trễ và chi phí giả định**, chọn 100 lần, hạt giống 2601, trễ thêm 0. Giữ chu kỳ 7, tối thiểu 1, đích tối đa 20, để trống chi phí và sức chứa.
3. Bấm **So sánh 3 phương án**, xem trung bình các mẫu. Dùng **Lưu kịch bản**, **Khôi phục**, **Mở kịch bản**, **Phát lại và đối chiếu**. Mã đầu vào và kết quả phải khớp. Biểu đồ đường đi của một mẫu có thể khác bảng trung bình.

| Phương án | Thời gian giao | Lượng thiếu trung bình | Tồn trung bình |
|---|---:|---:|---:|
| A | 3 ngày | 0,69 | 6,835 |
| B | 1 ngày | 0 | 8,717 |
| C | 7 ngày | 3,80 | 4,025 |

Đã đối chiếu `unchanged=true`, `realOrders=false`. Giao sớm giữ nhiều hàng hơn trong lần mô phỏng này. Chưa có chi phí và lead time thực để chọn phương án tối ưu. Mỗi mẫu lấy lại mức bán lịch sử của ngày có số tồn dương. Chưa xác minh tỷ lệ quy đổi từ đơn vị bán sang đơn vị tồn.

<a id="so-lich-giao"></a>
### 5b. Lịch nào đủ đáp ứng số bán thực sự được ghi?

```powershell
npm run retail:inventory:dev -- --open delivery
npm run retail:inventory:simulate -- delivery
npm run retail:inventory:simulate -- delivery --review
npm run retail:inventory:simulate -- delivery-gap --review
```

Chọn **Tình huống → Giao hàng trong tuần** trong một phiên đang mở. Nguồn Set C, **STR-016 · PROD-0000307**, chốt 07/07/2025. Cần chỉ mục dự báo Set C. Các ca này được chọn sau khi xem kết quả.

1. Chọn **Dùng mẫu giao sau 1, 3 và 7 ngày**. Hệ thống đặt lại thông số cho bảy ngày, chu kỳ bốn ngày, dự trữ một đơn vị. Lần đầu giữ nguồn lịch sử bán. Chọn **So sánh 3 phương án**. Lúc này chỉ có số liệu chốt đến ngày 07/07 và các giả định.
2. Mở **Hậu kiểm lịch giao với số bán sau mốc**. Từ 08 đến 14/07 đã ghi 0, 0, 0, 1, 1, 1, 0. Cả ba lịch bắt đầu từ 1. Giữ nguyên các đợt nhận đã mô phỏng. Số dư quan sát nhảy từ 1 lên 217 ngày 09/07. Chưa xác định được đây là luồng nghiệp vụ nào hay đơn vị bán và tồn có trùng nhau không.
3. Đổi **Nguồn nhu cầu** sang trung bình dự báo, sau đó phân vị 90%. Mỗi lần đổi cần tính lại và chủ động mở hậu kiểm. Đã đối chiếu bảng dưới trong Chrome và bằng lệnh.

| Nguồn | Thiếu A · 3 ngày | Thiếu B · 1 ngày | Thiếu C · 7 ngày | Đơn vị-ngày tồn A / B / C |
|---|---:|---:|---:|---|
| Lịch sử | 0 | 0 | 2 | 17 / 25 / 8 |
| Trung bình dự báo | 1 | 1 | 2 | 5 / 7 / 4 |
| Phân vị 90% | 0 | 0 | 2 | 10 / 16 / 6 |

4. Bấm tên lịch C để xem từng ngày. Chọn 13/07 để mở đúng ngày trong sổ, với hậu kiểm tắt. Các mức thiếu chỉ phản ánh giả định mô phỏng. Chưa biết cửa hàng thực nhận bao nhiêu hay có người mua không được phục vụ.
5. Đối chứng với **Tồn giảm chưa rõ → Mô phỏng nhập hàng** ở Set D, STR-1198, PROD-159674, CH-1 ngày 03/04/2026. Đặt thời gian 7 ngày và nhu cầu giả định 1 mỗi ngày. Từ 04 đến 10/04, tồn báo lần lượt 1, 1, 1, 1, 1, 1, 2 nhưng thiếu cả bảy bản ghi bán. Kết quả đã kiểm tra là 0/7 ngày đủ điều kiện, không có bảng so sánh hậu kiểm. Ở Set C, **Nguy cơ thiếu**, dùng phân vị 90% ngày 04/02/2025. Bảy ngày sau đều ghi bán 0, cho phép tính cả ba lịch.

Ảnh `delivery.png`, `delivery-320.png` và `delivery-gap.png` nằm trong thư mục `output/playwright/2027-01-01T16-51-04-258Z` tại vùng kết quả. Có thể kiểm tra lại ba nguồn dự báo và trường hợp thiếu ngày bằng `npm run retail:inventory:replay -- delivery delivery-gap --review`.

### 5c. Bổ sung nhiều hơn có giúp đáp ứng số bán cả tuần?

```powershell
npm run retail:inventory:dev -- --open book
npm run retail:inventory:simulate -- book
npm run retail:inventory:simulate -- book --review
npm run retail:inventory:simulate -- book-extra --review
```

Test-shop, cửa hàng ẩn danh `SHOP`, tuần chốt 06/03/2022. Dùng lịch sử từ 12/12/2021 đến ngày chốt. Ngày tháng đã dịch. Số dư sổ chưa được kiểm đếm và có thể được giữ từ kỳ trước.

1. Chọn **Bổ sung theo tuần**, mã `A101554`. Số dư 65, bán cộng dồn 3.347. Chọn 100%, cỡ lô 1, dự trữ 0. Xác nhận giả định rồi chọn **So sánh theo tuần**. Tùy chọn mức bán thử chỉ đổi phép thử, không đổi lượng bổ sung.
2. Mở **Hậu kiểm với số bán tuần kế tiếp**. Quan sát đã xác minh qua Chrome và dòng lệnh ở tuần chốt 13/03 là bán 279, sổ còn 186. Với giả định hàng đến trước khi bán, dự báo trung bình bổ sung 133, thiếu 81. Phân vị 90% bổ sung 281, không thiếu và còn 67. Nếu đến trễ, cả hai thiếu 214. Đây là kết quả theo giả định. Sổ tăng dù có bán, chưa xác định nguyên nhân của dòng ròng +400.
3. Đổi phần dùng được sang 50% và cỡ lô 6. Hậu kiểm cũ phải biến mất. Tính lại để thấy trung bình dự báo bổ sung 168. Dùng **Khôi phục** để xóa kết quả và bỏ xác nhận.
4. Mở **Dư sau khi bổ sung**, mã `A100303`, cùng mốc và cấu hình ban đầu. Hậu kiểm ghi bán 4 trong lúc số dư đầu là 6. Trung bình dự báo và phân vị 90% lần lượt bổ sung 1 và 3, cùng không thiếu, còn 3 và 5. Ngay cả khi không bổ sung vẫn còn 2. Chọn ngày dưới bảng để mở sổ với hậu kiểm tắt.

Ảnh `weekly.png`, `weekly-320.png`, `weekly-review.png` và `weekly-review-320.png` nằm trong `output/playwright/2027-01-01T17-23-21-759Z` tại vùng kết quả. Có thể đối chiếu các ca bằng `npm run retail:inventory:replay -- weekly book book-extra --review`. Lệnh `weekly` từ trước vẫn mở dữ liệu VN2.

Muốn đo đủ 39 tuần Test-shop, sau khi có dự báo hãy chạy `npm run retail:inventory:weekly` rồi `npm run retail:inventory:weekly:verify`. Phép đối chiếu độc lập đọc Parquet gốc và điểm mô hình đã cố định, không huấn luyện lại.

<a id="chia-hang-theo-han-muc"></a>

### 5d. Mã nào được cấp thêm khi số lô và số mã bị giới hạn?

```powershell
npm run retail:inventory:dev -- --open capacity
npm run retail:inventory:simulate -- capacity --review
npm run retail:inventory:simulate -- capacity-cost --review
```

Test-shop, cửa hàng `SHOP`, từ 12/12/2021 đến chốt 06/03/2022 trên lịch đã dịch. Hậu kiểm dùng số bán của tuần chốt 13/03. Lệnh đầu mở giao diện. Hai lệnh còn lại có thể chạy từ cửa sổ khác.

1. Trong **Chia hàng khi có giới hạn**, chọn tối đa 3.000 đơn vị và 125 mã, lô một đơn vị, dùng 100% số dư. Xác nhận giả định, chọn **So sánh cách cấp hàng**. So hai dòng **Phân vị 90%** và **Chia lô theo 90%**. Lượng yêu cầu từng mã giống nhau. Mở danh sách mã chưa nhận, xem lý do và đổi trang.
2. Mở **Hậu kiểm cả cửa hàng theo số bán tuần sau**. Đối chiếu với kết quả đã chạy trong bảng dưới. Chỉ thay đổi việc phân bổ trước khi bán. Số bán và tồn quan sát được giữ nguyên.
3. Mở lại bằng `npm run retail:inventory:dev -- --open capacity-cost` để xem mã bị giảm lượng cấp. Đổi giới hạn hoặc cỡ lô để kiểm tra kết quả cũ được ẩn. Chọn **Khôi phục** để bỏ xác nhận.

| Phạm vi | Cấp theo yêu cầu lớn trước | Chia lô theo lịch sử |
|---|---:|---:|
| A118582, lượng cấp và lượng thiếu | 0 và 140 | 80 và 60 |
| A101554, lượng cấp và lượng thiếu | 281 và 0 | 157 và 57 |
| Số mã nhận hàng cả cửa hàng | 8 | 56 |
| Lượng thiếu cả cửa hàng | 2.748 | 2.412 |

Mức giảm 336 đơn vị của cửa hàng đi kèm thiếu thêm 57 ở A101554. Ngay cả khi biết trước số bán, với hai giới hạn trên vẫn thiếu ít nhất 1.762 đơn vị. Cận này chỉ dùng để giải thích sau khi biết kết quả. Chưa có bằng chứng nhu cầu đầy đủ, thời gian nhận thực tế hay chi phí. Xem [đối chiếu cả 39 tuần](weekly_capacity.json) và ảnh `capacity-review-320.png` trong thư mục ở đầu trang.

Khi đã có sổ Test-shop và chỉ mục dự báo đúng phiên bản, lệnh đầu dưới đây dựng chỉ mục phân bổ. Ba lệnh tiếp theo dành cho nghiên cứu, kiểm độc lập và đo HTTP khi đã có bản dựng giao diện. Trình mở ứng dụng không tự chạy các bước này.

```powershell
npm run retail:inventory:capacity:build
npm run retail:inventory:capacity
npm run retail:inventory:capacity:verify
npm run retail:inventory:capacity:http
```

### 6. Xem vị trí khi có quyền gắn kệ

```powershell
npm run retail:inventory:dev -- --open spatial
npm run retail:inventory:case -- shelf
```

**Chỉ minh họa tổng hợp**. Chọn cửa hàng `r12-synthetic-store`, vùng `product-featured`, mã `VN-BANH-01` trong kịch bản theo giây. Xem sơ đồ 2D rồi 3D, chọn kệ, bật tín hiệu kiểm tra, xem cảnh báo và công việc. Từ giây 42 đến 233 có bốn dòng bán, tổng 6. Sổ có 4 đầu kỳ và nhận 4. Cần giữ số dư cấp cửa hàng riêng với bằng chứng ở từng vị trí. Đã thấy yêu cầu giữ để kiểm tra khi tín hiệu kệ mâu thuẫn.

Mở `dev -- --open shelf` để xem khung `tray-apple` của AgriShelf. Đã đọc bốn điểm chú thích theo pixel. Không có cửa hàng, SKU nghiệp vụ hay ngày giao dịch tương ứng. Trạng thái `UNBOUND` là kết quả đúng cho ảnh này và các sổ công khai.

### 7. Kiểm tra một số dư theo phút, cả cảnh báo đúng và sai

```powershell
npm run retail:inventory:dev -- --open intraday
npm run retail:inventory:case -- intraday --review
npm run retail:inventory:case -- intraday-miss --review
npm run retail:inventory:case -- intraday-gap
```

Cơ sở NHI Đài Loan đã thay mã, **MASK-A** ngày 28/03/2020, 09–11 giờ Đài Bắc. Vị trí `step` trong API bắt đầu từ 0. Giao diện đếm bản tin từ 1. Chọn **Nhịp đọc**, đối chiếu giờ lưu và giờ nguồn, xem các yếu tố giải thích. Chỉ sau đó mở **Hậu kiểm sau 5 bản tin**.

| Ca | Cơ sở và vị trí | Kết quả đã thấy |
|---|---|---|
| Phát hiện đúng | TW-DB85B762D3F7DA, 41 | 27 → 3, mô hình 69,57%, hạng 1/9.827. Bản tin thứ năm sau đó báo 0. Thử đọc thưa để thấy nguy cơ dùng số cũ. |
| Báo sai | TW-C338900CB09965, 17 | Điểm 73,16% nhưng sau năm bản vẫn còn 3. |
| Vắng dòng | TW-977084CDE4167C, 48 và 49 | Chưa biết tồn, lần đăng lại vẫn thiếu. Tuổi quan sát gần nhất lên 318 giây. |

Giờ lưu trữ là đại diện cho thời điểm có thể đọc. Không suy ra lượng bán, lượng nhập hoặc tình trạng kệ. Khoảng năm bản tin không cố định chính xác mười phút.

**Thử giảm số lần nhắc.** Cũng trong `--open intraday`, vào **Chọn cơ sở khác hoặc mở tình huống**. Chọn một bản dưới đây, mở **Danh sách kiểm tra → So sánh cách nhắc lại**. Cả hai ca là MASK-A trong buổi 28/03/2020. Có thể chọn lượt bị ẩn để đọc chi tiết và lưu tệp so sánh. Chỉ bật hậu kiểm sau khi đã xem quyết định.

- **Bản 28 · Số dư vừa đổi**, TW-01838DDC95F139. Hạng 99 giảm từ 15 về 12 chiếc. Cách chỉ giữ cặp mới trong năm bản giữ 46/100, ẩn cả 33 lượt số dư vừa đổi, gồm hạng 99. Nhắc mỗi năm bản giữ 83/100, gồm hạng 99. Đã đối chiếu trên Chrome và kiểm tra mã tệp xuất. Hậu kiểm bản 33 ghi 0.
- **Bản 53 · Nhắc lại**, TW-03B0BE582CB56E. Hạng 61 vẫn là 21 chiếc. Khi bỏ nhắc lúc đăng lại, giao diện giữ 15 và ẩn 82, gồm hạng 61. Kết quả nghiên cứu xác nhận số dư bản 58 bằng 0. Lượt ở bản 52 nằm ngoài cửa sổ năm bản được tính cho đợt này. Bỏ nhắc lặp có thể làm mất cơ hội trong cửa sổ chấm.

Chạy `npm run retail:inventory:reminders` sau khi đã có hai chỉ mục NHI đúng phiên bản để đối chiếu toàn buổi. Đây là mô phỏng số lượt hiển thị. Không thay đổi thứ hạng, gửi nhắc hoặc đánh dấu nhân viên đã kiểm tra.

### Theo dõi độ tin cậy của một lần nhắc

```powershell
npm run retail:inventory:dev -- --open intraday-transfer
npm run retail:inventory:case -- intraday-transfer --review
```

Mở NHI Đài Loan, ngày 25/04/2020, 09–11 giờ Đài Bắc, **TW-24F48F0D58430B · MASK-C**. Có thể chọn **25/04 · Bản 41 · Điểm tăng** trong danh sách tình huống theo phút. Các thao tác dưới đây đã chạy trên Chrome.

1. Giữ tắt hậu kiểm. Bản 41 đăng lại cùng số dư 2 chiếc. Điểm tăng từ 6,33% lên 7,41%, đứng thứ 68. Trong **Danh sách kiểm tra → So sánh cách nhắc lại**, bỏ nhắc khi đăng lại sẽ ẩn lượt này. Chọn **Nhắc thêm khi điểm tăng** để giữ lại. Tệp xuất có mã đối chiếu bắt đầu bằng `8b9e6a6d`.
2. Bật **Hậu kiểm sau 5 bản tin**. Kết quả mong đợi và quan sát ở bản 46 là 0. Mở **Đối chiếu dự báo cả buổi**. Trên 61 bản có 45 dự báo chấm được, 10 lượt được chọn, 1 báo đúng, 9 báo sai và 4 mốc bỏ lỡ. Nhiều dòng có thể cùng liên quan đến một đợt. Một số dư công bố bằng 0 chưa xác nhận tình trạng tại kệ.
3. Lọc **Báo đúng**, chọn bản 41 hoặc mở nhóm báo sai và chọn bản khác. Hậu kiểm tắt, trạng thái trở lại đúng mốc được chọn. Đổi sang ngày huấn luyện 23/03 sẽ bỏ cơ sở cũ và danh sách dự báo.

### 8. Đối chiếu khi có số nhập và xuất thực

Trong **Tình huống**, chọn **Đối chiếu nhập xuất**. Hoặc mở một trong ba ví dụ dưới đây. Chọn **Mở hậu kiểm nhập xuất** để đọc bản cuối vụ. Tải lại trang sẽ tắt hậu kiểm.

```powershell
npm run retail:inventory:dev -- --open flows
npm run retail:inventory:case -- flows --review
npm run retail:inventory:case -- flows-dates --review
npm run retail:inventory:case -- flows-combined --review
```

Dữ liệu **Canadian Grain Commission · 2024–2025** ở tỉnh Manitoba, mã `CA-MB`, lúa mì `WHEAT`. Nguồn tổng hợp theo tỉnh và mặt hàng, không có mã cửa hàng hay SKU. Chỉ dùng cho nghiên cứu phi thương mại. Cả ba kết quả dưới đây đã đối chiếu trên Chrome và dòng lệnh.

| Mã mở | Thao tác | Kết quả mong đợi và đã thấy |
|---|---|---|
| `flows` | Tuần 20, 16–22/12/2024. Mở **Thử bỏ một nguồn nhập hoặc xuất**, xem các dòng gốc và ô đối chiếu. | Tồn từ 226.300 xuống 224.700 tấn, nhập 101.000, xuất 104.000, còn +1.400 tấn chưa giải thích. Mô phỏng thiếu số nhập cho +102.400, thiếu số xuất cho −102.600. Sổ gốc giữ nguyên. |
| `flows-dates` | Chọn **Lệch ngày chốt**, xem tuần 48 rồi sang tuần 49. | Tệp năm ghi 07/06/2025, lịch tuần ghi 06/07/2025. Giữ việc xác minh, không tính phần dư. Tuần 49 thiếu tồn đầu đã xác minh. |
| `flows-combined` | Xem **Hoãn cập nhật** tuần 51, sang tuần 52 và bật **Xem riêng kỳ gộp 11 ngày**. | Tuần 51 bị hoãn. Khoảng 21–31/07/2025 chồng với tuần 51. Khi xem riêng, dùng tồn cuối tuần 50 làm đầu kỳ, phần dư −8.000 tấn. Tắt lựa chọn để trở lại trạng thái chờ xác minh. |

Biên ±200 tấn chỉ mô tả ảnh hưởng có thể có khi bốn khối lượng đều được làm tròn đến 100 tấn gần nhất. Không dùng phần dư để suy ra hao hụt, lượng nhập còn thiếu hay thiếu hàng ở kệ.

### Các ca bổ sung

Dùng `npm run retail:inventory:dev -- --open` kèm một mã ở cột đầu. Với kịch bản VN2 hoặc Bhagwati, dùng thêm `npm run retail:inventory:simulate -- orders --review` và thay `orders` bằng mã cần kiểm tra.

| Mã | Nguồn và ngày | Thao tác và kết quả đối chiếu |
|---|---|---|
| `interval` | Set D, STR-1198 · PROD-159674 · CH-1, 03/04/2026 | Đọc khoảng đầu, cuối và sổ. 3 → 1, bán 1, dư −1, thiếu bảy loại luồng. Mô phỏng bằng `simulate -- interval` dùng giả định một đơn vị mỗi ngày. |
| `transition` | Set D, STR-1222 · PROD-100805 · CH-1, 02/04/2026 | Số dư 1, điểm về 0 ngày sau 19,57%. Bật hậu kiểm để thấy 0 ngày 03/04. Điểm nghiên cứu không tự đổi hàng đợi. |
| `rotation` | Set D, STR-1006, 16–21/03/2026, toàn bộ mã | Xem 60 lượt ở K = 10. Luân phiên các ưu tiên bằng nhau tăng số việc khác nhau từ 10 lên 40. Giả định chưa có việc nào được xử lý. |
| `stale` | Set C, STR-016 · PROD-0000310, 20/04/2026 | Đối chiếu lần báo cuối với các mã cùng ngưng báo. Giữ trạng thái cũ, số dư hiện tại để trống. |
| `weekly` | Set A, 45 · 17, 19/02/2023 | Chọn tuần kết thúc Chủ nhật. Có một đơn vị bán và chưa có số tồn. |
| `orders` | Set A/VN2, 61 · 23, 14/04/2024 | Kiểm tra đầu kỳ 96, đang chuyển 0 và 96. Sau hậu kiểm, quy tắc phân vị lịch sử giảm điểm chi phí từ 23.520 xuống 8.460 nhưng thiếu thêm một đơn vị. |
| `orders60` | Set A/VN2, 60 · 126, 14/04/2024 | Cùng luật cuộc thi, điểm chi phí lại tăng từ 1.780 lên 5.980. Đơn vị là cent trong bài toán. |
| `service` | Set A/VN2, 63 · 124, 14/04/2024 | Đối chiếu số dư ban đầu 83 và lượng đang chuyển 0, 83. Thử mục tiêu phục vụ theo sản lượng và theo kỳ có cầu. |
| `cycle` | Bhagwati, BHAGWATI · B01, 31/10/2022 | Giả sử tồn đầu 10 và chuyến đầu sau 5 ngày. Với mức bán tháng sau, giao chậm 2 ngày làm lượng thiếu mô phỏng tăng từ 0 lên 3. |
| `ledger` | Test-shop, SHOP · A159343, 21/02/2021 | Số bán tuần là 4, số tồn chưa biết. Không kéo lùi số dư từ cuối chuỗi. |
| `pickup` | RestockCheck, R032 · MK1E4LL/A, 17/11/2026 13:45:22 UTC | Bật hậu kiểm để thấy cửa sổ 27 giây và thử thay nhịp đọc. Trạng thái nhận hàng trên kênh này không cho biết số dư. |
| `apparel` | Áo khoác, A-69734DB71B9115, 18/08/2026 | Xem từng cỡ và thử quy tắc tính dòng mua khả nghi. Thiếu số dư và ngày nhận. Chỉ nghiên cứu phi thương mại. |

## Chuẩn bị trên một bản làm việc mới

Dùng nhánh `feature/inventory-digital-twin-v1` của [Draft PR #19](https://github.com/nhat965/DALN_Sun/pull/19). Các lệnh bên dưới dành cho worktree mới. Nếu đã có dữ liệu và bản dựng, ưu tiên `doctor`. Trình mở không tự tải, xây dựng hay huấn luyện lại.

**Môi trường đã đo** gồm Windows x64, Node.js 24.16.0 với `node:sqlite`, Python 3.12.10 x64, các gói từ tệp khóa. Cài gói trong môi trường riêng. Chạy lần lượt trong thư mục chứa `package.json`.

```powershell
npm ci
npm --prefix frontend ci
npm run frontend:build
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install --only-binary=:all: -r requirements/retail-intelligence.lock.txt
```

Dùng lại các thư mục đã có. Đường dẫn tùy chỉnh phải tuyệt đối, tách biệt, bên ngoài Git, không qua liên kết, giữ nguyên tên thư mục cuối. Trên Windows đây là các giá trị mặc định.

```powershell
$env:SMARTSTORE_V3_ROOT = 'D:\SmartStore_Datasets\SmartStore-v3'
$env:SMARTSTORE_INVENTORY_ROOT = 'D:\SmartStore_Runs\inventory-digital-twin-v1\study'
$env:SMARTSTORE_PUBLIC_RETAIL_ROOT = 'D:\SmartStore_Datasets\FreshRetailNet-50K'
$env:SMARTSTORE_PUBLIC_LT_ROOT = 'D:\SmartStore_Datasets\FreshRetailNet-LT'
$env:SMARTSTORE_POLICY_ROOT = 'D:\SmartStore_Runs\retail-alert-policy-v2\replay\study'
```

Trước khi tải thêm, kiểm kê các thư mục cũ bằng [hướng dẫn lưu trữ](storage.md). Nếu số byte cũ tăng, đặt `SMARTSTORE_INVENTORY_PRIOR_BYTES` theo mức mới. Lệnh chuẩn bị chỉ tải nguồn công khai theo danh mục đã khóa. Lệnh xây dựng tạo SQLite và các phép đối chiếu. Chạy một tác vụ ghi tại một thời điểm.

```powershell
npm run retail:inventory:prepare
npm run retail:inventory:build
npm run retail:inventory:doctor
npm run retail:inventory:dev -- --open negative
```

`doctor` liệt kê từng chỉ mục tùy chọn còn thiếu. Trên Windows, `npm run retail:inventory:launcher` cài trình mở nếu vị trí đích chưa có tệp khác. Dùng `SMARTSTORE_INVENTORY_WORKSPACE` để chọn một worktree khác đã kiểm tra. Khi cổng bận, launcher thử cổng trống trên loopback. Khi thiếu bản dựng hoặc toàn bộ chỉ mục, launcher báo lỗi cụ thể và dừng.

### Dựng thêm các nghiên cứu

- **Kiểm tra nguồn và hồi phục**. Chạy `npm run retail:inventory:originals -- --fetch` để xác minh bản công bố gốc C/D nếu cần. Dùng `npm run retail:inventory:experiment` cho sổ, phân tích nguồn và mô phỏng. `retail:inventory:recovery` gây lỗi có kiểm soát trong thư mục thử tách biệt. `retail:inventory:resilience` và `retail:inventory:staleness` đánh giá quyết định và khoảng ngưng báo.
- **Dự báo ngày và tuần**. `npm run retail:inventory:forecast` chạy Set C, Set A, test-shop, thử chuyển tập và Set D. Có thể chạy riêng `npm run retail:inventory:balance` cho Set D, sau đó `npm run retail:inventory:bounds` để đối chiếu nghiên cứu đã khóa. Khác môi trường có thể không trùng kết quả số. Giữ bằng chứng cũ nếu đối chiếu thất bại.
- **Hàng đợi**. Chạy `npm run retail:inventory:queue` rồi `npm run retail:inventory:rotation` để dựng trước danh sách và đo luân phiên. Nếu bị ngắt, chạy lại `npm run retail:inventory:queue`. Lệnh dùng lại tiền tố các cửa hàng đã ghi xong nếu mã băm và phiên bản còn khớp. Chạy với `$env:SMARTSTORE_INVENTORY_BUILD_WORKERS = "1"` để giới hạn một luồng đọc. Mặc định tự chọn tối đa ba, độc lập với luồng phục vụ HTTP. Khi không có chỉ mục phụ, máy chủ có thể tính lại tối đa một tuần cho cửa hàng đang chọn.
- **Bản tin theo phút**. Chạy `npm run retail:inventory:intraday -- prepare` rồi thay `prepare` lần lượt bằng `build`, `study`, `replay`. Bản chiếu dùng mã thay thế và bỏ thông tin liên hệ cơ sở.
- **Nhập xuất theo tỉnh**. Nếu mục đích phù hợp với [giấy phép CSV](https://open.canada.ca/en/open-government-licence-canada) và [điều kiện sao chép phi thương mại](https://www.canada.ca/en/transparency/terms.html), chạy `npm run retail:inventory:flows -- prepare`, tiếp theo `npm run retail:inventory:flows -- build`. Dùng `npm run retail:inventory:flows -- study` để tính lại toàn bộ phép đối chiếu. Không phân phối lại các bảng tuần.
- **Sáu buổi bổ sung**. Sau khi đã dựng mô hình 23/03 đúng phiên bản, chạy `npm run retail:inventory:transfer -- prepare` rồi `npm run retail:inventory:transfer -- build`. Hai lệnh này đủ để xem buổi mới, không huấn luyện lại. Muốn tái lập nghiên cứu, tiếp tục theo thứ tự dưới đây. Lệnh cuối ghi báo cáo tổng hợp vào `study/summary/intraday_transfer.json` của vùng chạy. Có thể dùng `replay 2020-04-25` để chỉ kiểm tra lại một buổi.

```powershell
npm run retail:inventory:reminders -- --transfer
npm run retail:inventory:transfer -- study
npm run retail:inventory:transfer -- replay
npm run retail:inventory:transfer -- verify
```

- **Ảnh kệ**. Cài `.\.venv\Scripts\python.exe -m pip install --only-binary=:all: --require-hashes -r requirements/inventory-shelf.lock.txt`. Chạy `npm run retail:inventory:shelf -- prepare` và `npm run retail:inventory:shelf -- build`. Xem [giấy phép từng nguồn](dataset_inventory.json) trước khi dùng lại. Chỉ chạy `npm run retail:inventory:apparel -- --fetch` cho mục đích phù hợp với CC BY-NC-SA 4.0.
- **Phân bổ theo giờ**. Dùng lại dữ liệu và mô hình [v1](../real_retail_intelligence_v1/overall_report.md), [v2](../retail_alert_policy_v2/morning_report.md) và [v3](../retail_morning_v3/README.md). Cần đúng d77 và các tệp train đã khóa. Không dùng eval cho xác nhận. Chạy lần lượt các lệnh sau.

```powershell
npm run retail:inventory:policy -- diagnose
npm run retail:inventory:policy -- development
npm run retail:inventory:policy
npm run retail:inventory:policy:review
```

Sau khi đủ các nghiên cứu, `npm run retail:inventory:report` xuất bản tổng hợp vào `study\summary` ngoài Git. Lệnh không cập nhật tự động các báo cáo đã khóa trên nhánh. `npm run retail:inventory:benchmark -- --serial` và `npm run retail:inventory:benchmark` đo hai chế độ bằng cùng chuỗi yêu cầu.

### Khi cần xác minh lại

Chạy `npm run retail:inventory:replay` để đối chiếu các ca tồn âm, thiếu kỳ, rủi ro và mô phỏng với mã SHA-256 đã ghi. Có thể chọn ca cụ thể bằng `npm run retail:inventory:replay -- negative missing`. Thêm `--all` thay cho tên ca để dùng mọi nguồn tùy chọn đã chuẩn bị. Chỉ khi thêm `--review` mới đọc cả kết quả sau thời điểm chốt.

Trên máy nghiên cứu, `npm run retail:inventory:replay -- --all --review` đã khớp 67/67 đầu ra. Lệnh chỉ đọc chỉ mục cục bộ. Nếu dữ liệu chưa có hoặc khác phiên bản, lệnh báo ca chưa khớp và trả mã khác 0. Kết quả khớp cho biết có thể tái tạo đầu ra trên cùng dữ liệu. Độ đúng thực địa cần bằng chứng riêng.

Lần kiểm tra cuối trên Chrome có 52 nhóm thao tác, 432 yêu cầu và không có lỗi console. Mở lần đầu 426,7 ms, P95 đổi cửa hàng 85,1 ms và đổi mã 133,3 ms trên 20 lượt mỗi loại. Có thể đối chiếu `finalIntegration` trong [nhật ký kiểm tra](test_evidence.json). Lệnh ghi video thứ hai là `npm run retail:inventory:record -- --operations`.

| Dấu hiệu | Việc cần làm |
|---|---|
| Dữ liệu hoặc chỉ mục chưa sẵn sàng | Kiểm tra đúng thư mục và phiên bản trong `doctor`. Dựng lại phân vùng tương ứng, giữ nguyên tệp nguồn và chỉ mục cũ. |
| Phiên bản đã đổi | Tải lại lựa chọn. Khi bảng điểm NHI thay đổi, số dư vẫn có thể xem nhưng cảnh báo cũ không còn hiệu lực. |
| Không thể chạy mô phỏng | Kiểm tra số dư, kỳ, xung đột và mức đủ dữ liệu. Chỉ nhập một giả định khi màn hình yêu cầu, không biến giá trị thiếu thành 0. |
| Kịch bản đã lưu không khớp | Chọn lại đúng nguồn, cửa hàng, mã, kênh, ngày và phiên bản. Không bỏ qua đối chiếu dữ liệu hoặc sửa mã băm. |
| Mất mục giao diện hoặc lệnh báo thiếu chunk | Chạy lại `npm run frontend:build` trong worktree chứa nhánh này. |
| Cần xác minh trình duyệt | Với Chrome và Playwright đã cài riêng, đặt `SMARTSTORE_PLAYWRIGHT_MODULE` đến thư mục gói. Chạy `npm run retail:inventory:browser`, `retail:inventory:browser:open` hoặc `retail:inventory:browser:replay`. Video dùng `npm run retail:inventory:record` với FFmpeg. |

[Đọc kết quả và giới hạn](overall_report.md) · [Đường dẫn API và quy tắc sổ](architecture_decisions.md) · [Kiểm chứng](test_evidence.json)

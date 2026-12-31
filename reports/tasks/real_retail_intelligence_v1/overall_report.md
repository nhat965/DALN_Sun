# SmartStore Real Retail Intelligence Engine v1

**Báo cáo thực nghiệm ngày 01/01/2027 · RESEARCH_ONLY · FreshRetailNet-50K**

[Ứng dụng cục bộ](http://127.0.0.1:18769/app/?source=RESEARCH#intelligence) · [Cách chạy](#chay-lai) · [Kết quả kiểm thử](checks.json) · [Giao thức](protocol.md) · [Hậu kiểm trên Chrome](review.png)

**Kết luận cho người quản lý.** Với giới hạn 10 lần rà soát một ngày, mô hình đã báo trước 16.766 trong 132.551 đợt có thể dự báo đầu tiên. Mỗi cửa hàng nhận trung bình 9,72 việc, trong đó 7,05 báo sai. Ngay cả trong số lần báo đúng, 6.752 lần không còn trọn một ô giờ để can thiệp. Kết quả này đủ để nghiên cứu cách ưu tiên kiểm tra SKU. Chưa có căn cứ để tự đặt hàng, giao việc thật hoặc tính lợi ích kinh doanh.

## Thử một trường hợp trong hai phút

Nếu trang trắng hoặc trả HTTP 403 khi bấm liên kết từ GitHub hoặc tệp cục bộ, sao chép địa chỉ liên kết rồi dán vào thanh địa chỉ trình duyệt. Máy chủ chặn điều hướng từ trang ngoài. Trên máy đã cài, có thể mở `D:\SmartStore_Demos\SmartStore_FreshRetailNet_v1.html` để xem video theo chương và sao chép từng mốc. Tệp HTML cùng video nằm ngoài Git.

Mở nhanh [dự báo đúng của SKU 6](http://127.0.0.1:18769/app/?source=RESEARCH&retailAt=v1.0.6.2024-06-26.8.3.10.d11e9ab56b56c8edf33d4e72e7baf958ec3e51d7cb78cb0ef784df13cb6cd759#intelligence) hoặc [dự báo sai của SKU 118](http://127.0.0.1:18769/app/?source=RESEARCH&retailAt=v1.0.118.2024-06-26.21.16.10.d82c9fb31abc41d550177964af4fe9caed098d3c859cff43b482ebae8c3518ec#intelligence) sau khi khởi động máy chủ. Cả hai đều mở ở thời điểm lập dự báo. Bật **Hậu kiểm** để xem điều đã xảy ra. Ở mục bối cảnh cửa hàng, **Liên kết phát lại** cho phép mở mốc đang chọn trong thẻ mới hoặc lưu địa chỉ.

Bản demo lưu ngoài Git tại `D:\SmartStore_Demos\SmartStore_FreshRetailNet_v1.mp4`. Bốn chương bắt đầu ở giây 0, 25, 49 và 73. Video 1920 × 1080, 25 khung/giây, dài 96,6 giây, có chú thích tiếng Việt và không có âm thanh. Xem checksum và phép kiểm tra giải mã trong [checks.json](checks.json).

1. Trong **Rủi ro hết hàng**, chọn **cửa hàng 0, SKU 6, 26/06/2024**, kỳ 3 giờ. Tua về ô **08–09h** hoặc bấm dòng SKU 6 trong hàng đợi ở mốc mặc định 16–17h.
2. Lúc kết thúc ô 08h, nhãn là có hàng, mức bán chuẩn hóa lũy kế 0,4. Mô hình cho 26,45% so với ngưỡng 20%. Mở **Vì sao mô hình dự báo** hoặc **Lý do**. Mốc này chỉ biết dữ liệu đến 09h. Bản ghi gốc là `eval:413:8`.
3. Bấm **Phát lại**. Cột xanh lục biểu diễn mức bán, đường xanh lam là điểm rủi ro. Từ 11–12h đến hết 14–15h, bốn ô liên tiếp mang nhãn hết hàng. Ô 15–16h ghi nhận có hàng lại. Đợt kéo dài không sinh thêm một việc mỗi giờ.
4. Tua về 08h và chọn **Hậu kiểm**. Xem ba ô 09h, 10h, 11h, bấm ô hết hàng để mở quan sát, sau đó quay về dự báo gốc. Thử giới hạn 5, 10, 20 hoặc chỉ theo ngưỡng và đối chiếu số báo sai ở cuối trang. Việc được cấp hạn mức theo cửa hàng, bộ lọc nhóm hàng chỉ thu hẹp danh sách xếp hạng.
5. Để thấy một dự báo sai, chọn SKU 118 của cùng cửa hàng, ô 21h ngày 26/06, kỳ **Ngày kế tiếp**. Điểm 48,9% nhưng cả 16 ô ngày 27/06 đều có hàng. Tại ô 21h ngày 02/07, SKU 6 vẫn có điểm ngày sau nhưng thiếu nhãn đối chiếu. Màn hình giữ trạng thái chưa có ngày sau.
6. Để tìm nguyên nhân bỏ sót, quay về SKU 6, hạn mức 10, bật **Hậu kiểm**. Trong mục **Đợt hết hàng của SKU 6**, bấm **Xem cả tuần đánh giá** nếu chưa ở cuối tuần. Chọn dự báo 14–15h ngày 30/06. Tín hiệu đạt 22,95% và đứng ở lượt 72 sau lọc trùng nếu bỏ hạn mức. Nhãn hết hàng đầu tiên ở ô 17h. Bấm **Bằng chứng** để kiểm bản ghi `eval:417:14`, rồi **Về danh sách đợt hết hàng**. Đổi giới hạn thành **Theo ngưỡng** ở bảng công việc để đối chiếu.

[Ảnh desktop](desktop.png) · [Ảnh điện thoại](mobile.png) · [Từng đợt](stockouts.png) · [Bản ghi thao tác và phản hồi](browser.json) · [Kiểm thử truy ngược mốc quan sát](../../../tests/retail_intelligence_api.test.mjs) · [Kiểm thử hai ranh giới ngày](../../../frontend/tests/retail-intelligence.test.mjs)

![Giao diện lịch sử, các ô đã quan sát và hàng đợi nghiên cứu](desktop.png)

## Dữ liệu và giới hạn diễn giải

Đã tải và xác minh hai tệp chính thức từ [Dingdong-Inc](https://huggingface.co/datasets/Dingdong-Inc/FreshRetailNet-50K/blob/c374e85975c82816c495acfa904cc55ab14a47d3/README.md), bản `c374e85975c82816c495acfa904cc55ab14a47d3`, theo [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Nguồn trích dẫn là [Wang và cộng sự, 2025](https://arxiv.org/abs/2505.16319). SmartStore đã chuyển lịch sử theo ngày thành chuỗi giờ, thêm trạng thái, điểm mô hình, giải thích và thống kê. Đây là dữ liệu có nguồn gốc thực tế, đã tổng hợp, dùng trong nghiên cứu công khai. Mã hàng đếm trực tiếp trên tệp là **865**. Mô tả bài báo nêu 863, nên phạm vi thực nghiệm dùng số đếm theo revision đã khóa.

| Tập | Ngày theo lịch nguồn | Dòng ngày | Ô 06–21h | Ô hết hàng | Đợt theo ngày |
| :-- | :-- | --: | --: | --: | --: |
| Huấn luyện | 28/03–25/06/2024 | 4.500.000 | 72.000.000 | 14.311.536 | 2.121.376 |
| Đánh giá | 26/06–02/07/2024 | 350.000 | 5.600.000 | 1.014.031 | 153.008 |
| Tổng | 97 ngày | 4.850.000 | 77.600.000 | 15.325.567 | 2.274.384 |

- Quét 19 trường, **898 cửa hàng, 865 SKU, 50.000 cặp, 18 thành phố**, 7 nhóm quản lý và 32/84/233 nhóm hàng theo cấp. Hai tập có cùng 50.000 cặp theo cùng thứ tự. Không trùng ngày hay khóa cửa hàng–SKU–ngày. Đây là kiểm chứng theo thời gian trên danh mục có lịch sử.
- Hai vector 24 phần tử mỗi dòng tạo **116.400.000** vị trí giờ. Toàn bộ khóa và thứ tự đã qua kiểm tra, không thấy null, nhãn ngoài miền, ngày/giờ thiếu, dòng trùng hoặc chênh tổng bán quá 10⁻⁶. Tỷ lệ hợp lệ cấu trúc 100% không chứng minh độ chính xác ngoài thực địa.
- Mã 0 là có hàng, 1 là hết hàng. Cộng các phần tử 6 đến 21 khớp bộ đếm `stock_hour6_22_cnt` trên mọi dòng. Tính cả ô 22h làm lệch 2.020.515 dòng, đảo nghĩa mã làm lệch 4.730.514 dòng. Ngoài [06h, 22h) có 1.891.495 ô bán dương. Chỉ gắn `NOT_OBSERVED` ngoài cửa sổ phân tích, không kết luận cửa hàng đóng cửa.
- Trong cửa sổ, 19,75% ô hết hàng, 68,85% có mức bán 0. **38.550.462 ô không bán dù nhãn vẫn có hàng**. 448.546 ô có mức bán dương cùng nhãn hết hàng được giữ và đánh dấu để xem lại. Có thể có chuyển trạng thái trong ô, nguồn không cho biết thứ tự chi tiết.
- Mức bán chuẩn hóa theo giờ có trung bình 0,0602, trung vị 0, P95 0,3, P99 0,6, lớn nhất 16,9. Trung vị tổng ngày là 0,7 và P95 là 3,0. Không chuyển thành số sản phẩm, tiền, tồn tuyệt đối hay nhu cầu bị che khuất.
- P10 / trung vị / P90 của tỷ lệ hết hàng lần lượt là 18,51 / 19,79 / 22,32% theo cửa hàng, 12,91 / 16,34 / 26,30% theo SKU và 13,47 / 16,55 / 23,28% theo nhóm cấp ba. Mỗi nhóm có một phiếu khi tính phân vị, mức phổ biến của các nhóm khác nhau.
- Đếm đoạn liên tiếp trong ngày. 1.973.597 lần chuyển có → hết, 300.787 đợt đã hết ở ô đầu, 1.975.124 đợt vẫn hết ở ô cuối. 299.260 lần quan sát có lại trong ngày, tương ứng 13,16% các đoạn. Tỷ lệ hai chiều trên các cặp ô kề nhau là 3,12%. Có 1.867.942 đoạn dài ít nhất 3 ô, 138.940 lần lặp thêm và 135.513 ngày-cặp có nhiều đoạn. Sự kiện có lại phát ngay tại ô có nhãn mới. Độ trễ so với thời điểm bổ sung hàng thật chưa đo được.

Nguồn số liệu gồm [manifest](../../../datasets/manifests/freshretailnet-50k.json), [kiểm tra Parquet](verified.json), [hồ sơ cùng phân bố theo giờ](profile.json) và [đếm độc lập trong Node](stream.json). Chỉ mục lịch sử chứa một khối nén trên mỗi cặp, có địa chỉ dòng bắt đầu từ 0. Không nén hay thay đổi Parquet gốc.

## Kiến trúc và đánh giá PR nền

```mermaid
flowchart TD
  A[FreshRetailNet đã ghim SHA] --> B[PyArrow kiểm tra theo khối]
  B --> C[(Lịch sử chỉ đọc theo cửa hàng và SKU)]
  C --> D[Quan sát RESEARCH_AGGREGATE theo giờ]
  D --> E[State Engine v1 phân vùng thời gian]
  E --> F[Snapshot bất biến và sự kiện]
  B --> G[Train theo thời gian và khóa mô hình]
  G --> H[(Điểm dự báo theo mốc và giải thích)]
  H --> I[Chọn tín hiệu trong giờ và lọc trùng]
  F --> J[Hàm liên kết quyết định dùng chung]
  I --> J
  J --> K[Hàng đợi nghiên cứu không thực thi]
  K --> L[API cục bộ và dashboard React]
  C --> M[Hậu kiểm riêng theo nhãn tương lai]
  H --> M
  M --> L
  N[Site03 phiên 006 hoặc 007] --> O[Chẩn đoán thời gian hình ảnh độc lập]
```

**Vấn đề tái hiện được.** Khi chiếu hai nhãn thật của cửa hàng 0, SKU 38, ngày 29/03, ô 20h và 21h vào bộ so sánh phiên #15, cùng đường dẫn cho hai giá trị mới khác nhau. Kết quả là `SOURCE_VALUE_CONFLICT`, `HOLD_FOR_REVIEW`, không phát hành công việc. Sau khi phân vùng thời gian, có hàng → hết hàng sinh đúng `STOCKOUT_STARTED`. Đây là phép thử bộ so sánh qua bí danh nghiên cứu, không cấp quyền kệ vật lý. [Kết quả hai lần phát](replay.json) và [mã tái hiện](../../../scripts/retail_replay.mjs).

| Phần xem xét | Phát hiện và quyết định |
| :-- | :-- |
| [#15](https://github.com/nhat965/DALN_Sun/pull/15) | `createObservationEnvelope` và xác minh snapshot yêu cầu lineage, clock, mode, kiểm gate khi khôi phục. `sessionGates` dùng thời điểm nhận mới nhất. `compareClaims` và `scopeConflicts` xử lý các khẳng định trong phiên. `selectAction` ưu tiên rà soát, chặn stale, giữ quyền kệ và hai kênh cho hành động nghiệp vụ. ID được nối từ quyết định đến cảnh báo, việc, replay. Giữ nguyên đường này và kiểm thử mô phỏng, API, dashboard, CI. |
| [#8](https://github.com/nhat965/DALN_Sun/pull/8) và [#12](https://github.com/nhat965/DALN_Sun/pull/12) | Mô phỏng dùng số đầu kỳ và mốc hành trình. #12 thêm zone. Ghép thử cây Git #8 với #15 xung đột tại `frontend/src/ProductOverview.tsx`. Việc giữ hành động cũ khi phạm vi truy vấn đổi có thể gây nhầm lẫn. Không lấy runtime của hai PR. |
| [#13](https://github.com/nhat965/DALN_Sun/pull/13) | Cải thiện số cuối kỳ nhưng còn rủi ro vị trí lặp, hiệu chuẩn khác phạm vi và hàng đợi riêng. Đường giữ rà soát có thể kèm nhóm STORE_OPERATIONS và SLA 900 giây. #15 dùng ràng buộc vị trí duy nhất, số cuối kỳ và không tự gán nhóm. Không dùng hai nơi sinh việc. |
| Luồng công khai | Quan sát cho biết trạng thái trong ô. Không tạo số đầu/cuối kỳ, hình học, camera, múi giờ vật lý, quyền zone hay bằng chứng độc lập. Gắn `DIAGNOSTIC` và `BLOCKED_PREFLIGHT`. Truy vấn ghim revision, mô hình, phạm vi và chế độ. Đổi nguồn loại bỏ lựa chọn cũ. |

Tham chiếu [reducer v1](../../../packages/retail_dashboard/evidence_state_reducer.mjs), [facade và linkedWork](../../../packages/retail_dashboard/evidence_state_engine.mjs), [mô phỏng](../../../packages/retail_dashboard/evidence_state_simulation.mjs) và [ADR #15](../../../docs/ADR_EVIDENCE_AWARE_STATE_V1.md). CI trực tiếp của #15 đã đạt ở [run 53007809980](https://github.com/nhat965/DALN_Sun/actions/runs/53007809980/job/164129802593). Trạng thái này chỉ áp dụng cho #15.

### Thời gian, trạng thái và khôi phục

- [Hợp đồng giờ](../../../schemas/retail-hour-1.0.0.schema.json) và [bộ chuyển đổi](../../../packages/contracts/retail_observation.mjs) gắn phiên bản nguồn, split, dòng, ngày, ô giờ, mã gốc, thứ tự nhận, chất lượng và nguồn dẫn xuất. Thời gian hiệu lực [h, h+1) theo lịch nguồn. Giả định biết giá trị khi kết thúc ô, không gán đồng hồ vật lý đã xác minh. Chậm ít nhất 60 phút dẫn đến trạng thái chưa rõ trong hợp đồng nghiên cứu.
- Bộ giảm trạng thái v1 giữ lịch sử và xác minh liên kết trong một phiên tối đa 1.000 quan sát. Việc sắp xếp và kiểm lại một tiền tố n phần tử mỗi lần cập nhật có ít nhất chi phí tuyến tính mỗi lượt và bậc hai khi lặp trên cả chuỗi. Giữ giới hạn 1.000 cho batch. [Phép chiếu theo khoảng](../../../packages/retail_dashboard/temporal_availability.mjs) được gọi qua cùng facade và dùng chung sắp xếp, so sánh và bản ghi xung đột. Trường hợp thường chỉ giữ một khung hiện hành, cập nhật O(1) theo chiều dài lịch sử. Batch có giới hạn sắp theo thời điểm sự kiện, thời điểm nhận, nguồn rồi ID. Chi phí sắp xếp O(b log b).
- Bản trùng không tạo sự kiện. Trong một batch, bất đồng cùng giờ giữ cả hai tham chiếu và chuyển `HOLD_FOR_REVIEW`. Sau khi chốt mốc, dữ liệu đến muộn trả `LATE_REPLAY_REQUIRED`. Có thể khôi phục checkpoint trước đó và phát lại phân vùng. Không sửa ngầm lịch sử, không tự động hợp nhất bản đính chính. Mốc cũ hết hiệu lực ở ô sau. Không nối qua đêm, ô thiếu hoặc nhãn chưa rõ. Kiểm thử đã phát hiện và sửa tình huống mất ô cuối ngày rồi nhảy tới sáng hôm sau.
- Giữ chuỗi checksum cho trạng thái, kiểm chứng claim, clock, replay và conflict khi khôi phục, rollback đúng tiền nhiệm. Checkpoint là đối tượng JSON có thể lưu và nạp lại. Dashboard dựng lại tiền tố trong một ngày từ lịch sử đã kiểm chứng. Chưa có dịch vụ ghi checkpoint sống cho cửa hàng.
- Cùng SKU 38, hai lần đọc 2.328 ô, một lần khôi phục sau mỗi ngày, cho 35 đợt và cùng SHA-256 `f6c612c18502ca68748a26282a43874936ee0f9ac6ebd394f13a26688170ef3b`. Toàn bộ 50.000 cặp khớp phép đếm độc lập của NumPy. Không lấy kết quả tái hiện nhãn làm độ chính xác phát hiện.

## Thiết kế và kết quả học máy

[Thiết kế đã khóa](../../../configs/research/freshretailnet-risk-1.json) và [giao thức](protocol.md) ở commit `47e31f0` trước kết quả cuối. Đọc train riêng. Chọn có seed 23017 đúng 2.048 cặp từ 695 cửa hàng, 390 SKU, loại mã cửa hàng hoặc SKU chia hết cho 11. Bỏ 7 ngày khởi tạo, lấy cách 3 ngày theo cặp lúc fit dự báo trong ngày để giới hạn tài nguyên CPU. Kỳ ngày sau lấy mọi ngày hợp lệ. Kiểm định hai mốc trên 3.978 cặp của 69 cửa hàng. Refit trên phần train theo giao thức, kỳ chính có 622.288 mốc. Không huấn luyện trên cả 50.000 cặp. Chấm toàn bộ mốc eval đủ nhãn.

Dữ liệu đầu vào chỉ gồm giờ hiện tại, các ô đã kết thúc và thống kê lịch sử biết được tại mốc ra quyết định. Nhãn rủi ro lịch sử chỉ đi vào đặc trưng khi đã đủ hạn. Nhãn ngày sau có thêm một ngày cách ly. Mức bán cuối ngày, tổng số giờ hết, thời tiết thực tế, khuyến mãi, giảm giá và ngày lễ không vào mô hình. Hai cột hoạt động và giảm giá chỉ dùng phân nhóm hậu kiểm. Lịch sử trong những ngày eval đã qua được phép sử dụng theo thứ tự thời gian.

**Cải tiến có kiểm chứng.** LightGBM 13 đặc trưng ngắn hạn thua hồi quy logistic có lịch sử. Giả thuyết là tỷ lệ bán so với lịch sử và tính lặp theo giờ ở từng cặp quan trọng. Giữ cấu hình cây, thêm lịch sử 7/28 ngày và rủi ro đã biết thành 26 đặc trưng. Cùng mốc kiểm định cho kết quả sau, các cột mô hình là average precision.

| Ngày đánh giá | Mốc | Hồi quy logistic | LightGBM ngắn hạn | LightGBM có lịch sử | Brier có lịch sử |
| :-- | --: | --: | --: | --: | --: |
| 06–15/06 | 447.754 | 0,2772 | 0,2025 | 0,3176 | 0,0715 |
| 16–25/06 | 439.059 | 0,3216 | 0,2387 | 0,3672 | 0,0801 |

Nguồn [chẩn đoán ban đầu](development.json) và [hai mốc kiểm định](training.json). Chọn AP cao nhất tại mốc thứ hai, hòa dùng Brier thấp hơn. Chọn ngưỡng tối đa F1 từng mô hình trên lưới 0,01, hòa ưu tiên ngưỡng cao hơn. Không chọn lại theo eval. [Mã huấn luyện](../../../packages/retail_dashboard/retail_training.py) và [kiểm tra không dùng tương lai](../../../tests/test_retail_forecast.py).

### Tập đánh giá chính thức

Chỉ dự báo từ mốc đang có hàng, đủ nhãn trong cùng ngày cho 1/3/6 giờ hoặc từ cuối ô 21h sang 16 ô ngày kế. Dương nếu có ít nhất một ô hết hàng. Kỳ ngày sau của ngày eval cuối vẫn có dự báo khi có hàng nhưng không được chấm. Không so sánh trực tiếp AP giữa các kỳ để chọn mô hình vì tỷ lệ dương khác nhau.

| Kỳ | Mốc | Dương | Ngưỡng | AP | P | R | F1 | Brier | FPR | FNR | Trung vị ô² |
| :-- | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: |
| 1 giờ | 4.366.572 | 133.142 | 17% | 0,2357 | 25,74% | 37,98% | 0,3069 | 0,0258 | 3,45% | 62,02% | 1 |
| 3 giờ | 3.904.928 | 364.378 | 20% | 0,3271 | 32,49% | 46,98% | 0,3842 | 0,0729 | 10,05% | 53,02% | 2 |
| 6 giờ | 3.129.233 | 572.417 | 25% | 0,4393 | 40,13% | 56,89% | 0,4706 | 0,1264 | 19,00% | 43,11% | 5 |
| Ngày sau | 191.682 | 59.018 | 25% | 0,4570 | 38,02% | 79,36% | 0,5141 | 0,1974 | 57,55% | 20,64% | 19 |

² P là precision, R là recall. Trung vị đo chênh chỉ số giờ của cảnh báo đúng sớm nhất đến nhãn đầu mỗi đợt, có tính 8 ô qua đêm cho ngày sau. Không suy ra phút có thể can thiệp. Tất cả kỳ đều chọn LightGBM có lịch sử.

### So sánh 8 phương pháp ở kỳ 3 giờ

| Mô hình | Ngưỡng | PR-AUC | ROC-AUC | Precision | Recall | F1 | Brier | ECE | Sai/ngày¹ |
| :-- | --: | --: | --: | --: | --: | --: | --: | --: | --: |
| Không cảnh báo | — | 0,0933 | 0,5000 | — | 0,00% | 0,0000 | 0,0933 | 0,0933 | 0,00 |
| Tần suất chung | 10% | 0,0933 | 0,5000 | 9,33% | 100,00% | 0,1707 | 0,0847 | 0,0092 | 563,24 |
| Theo giờ | 14% | 0,1330 | 0,6278 | 14,40% | 43,82% | 0,2168 | 0,0832 | 0,0095 | 151,00 |
| Cửa hàng và SKU | 12% | 0,1348 | 0,6127 | 13,15% | 41,72% | 0,2000 | 0,0840 | 0,0184 | 159,69 |
| Xu hướng bán | 11% | 0,1206 | 0,6072 | 12,46% | 68,83% | 0,2111 | 0,0836 | 0,0107 | 280,21 |
| Hồi quy logistic | 16% | 0,2747 | 0,7775 | 27,97% | 48,98% | 0,3560 | 0,0763 | 0,0131 | 73,13 |
| LightGBM ngắn hạn | 17% | 0,2137 | 0,7359 | 20,90% | 48,72% | 0,2925 | 0,0794 | 0,0147 | 106,87 |
| LightGBM có lịch sử | 20% | 0,3271 | 0,7999 | 32,49% | 46,98% | 0,3842 | 0,0729 | 0,0037 | 56,59 |

¹ Số tín hiệu sai mỗi cửa hàng mỗi ngày trước lọc trùng. PR-AUC dùng average precision bậc thang. ECE dùng 10 khoảng đều nhau. Phương pháp im lặng không có mẫu số precision. Tần suất chung cho cùng một điểm, tại ngưỡng đã chọn nó báo toàn bộ mốc, không thể xếp ưu tiên. Mô hình ngắn hạn thiếu các đặc trưng lịch sử quan trọng. Mô hình có lịch sử cải thiện AP so với logistic thêm 0,0523, đổi lại recall tại ngưỡng riêng thấp hơn khoảng 2 điểm phần trăm.

Trong 3.904.928 mốc, 364.378 dương. Có 171.195 TP, 355.715 FP, 193.183 FN và 3.184.835 TN. Khoảng 95% từ 200 bootstrap theo 898 cửa hàng cho precision 32,27–32,79%, recall 46,68–47,32%, F1 0,3820–0,3869 và Brier 0,07216–0,07366. Bootstrap phản ánh biến thiên giữa cửa hàng trong 7 ngày, chưa đánh giá mùa khác. Chi tiết và các cột nén theo nhóm ở [evaluation.json](evaluation.json).

![Kết quả mô hình và giới hạn công việc](comparison.svg)

### Nhóm dễ bỏ sót

| Nhóm chồng lấn | Mốc | Dương | Báo sai | Bỏ sót | Precision | Recall |
| :-- | --: | --: | --: | --: | --: | --: |
| Cửa hàng trong fit | 3.281.146 | 308.552 | 301.042 | 163.620 | 32,50% | 46,97% |
| Cửa hàng ngoài fit | 623.782 | 55.826 | 54.673 | 29.563 | 32,45% | 47,04% |
| SKU trong fit | 3.405.870 | 325.847 | 319.418 | 171.748 | 32,54% | 47,29% |
| SKU ngoài fit | 499.058 | 38.531 | 36.297 | 21.435 | 32,02% | 44,37% |
| Ngày có hoạt động | 1.255.537 | 134.500 | 136.771 | 66.680 | 33,15% | 50,42% |
| Không hoạt động | 2.649.391 | 229.878 | 218.944 | 126.503 | 32,07% | 44,97% |
| Hệ số giảm giá < 1 | 1.941.726 | 187.496 | 194.221 | 95.385 | 32,17% | 49,13% |
| Có hàng, mức bán 0 | 2.213.017 | 111.296 | 45.506 | 95.659 | 25,57% | 14,05% |
| Bán nhanh 7 ngày | 628.808 | 65.111 | 76.262 | 33.071 | 29,58% | 49,21% |
| Bán chậm 7 ngày | 471.008 | 46.814 | 41.830 | 25.840 | 33,40% | 44,80% |
| Vừa có hàng lại | 20.179 | 4.230 | 4.296 | 1.352 | 40,12% | 68,04% |
| Mức bán tăng nhanh | 1.011.059 | 137.039 | 160.437 | 57.325 | 33,19% | 58,17% |
| Ô 06h | 330.134 | 8.532 | 1.179 | 8.144 | 24,76% | 4,55% |
| Ô 16h | 274.508 | 41.743 | 51.631 | 14.865 | 34,24% | 64,39% |

Mỗi dòng là một lát cắt riêng tại kỳ ba giờ. Nhóm ngoài fit có lịch sử quan sát của chính SKU tại cửa hàng. Không đo khởi động từ số 0. Mọi cặp eval có đủ 90 ngày bên train, nên chưa thể đo sai số với lịch sử rất ngắn hoặc chuỗi thiếu ngày trên nguồn này. Nhóm bán nhanh và chậm dùng trung bình giờ trong bảy ngày trước, lần lượt từ 0,1 trở lên và tối đa 0,025. Mức bán tăng nhanh yêu cầu cả chênh lệch và sai phân bậc hai dương, lấy 0 cho độ trễ chưa có ở đầu ngày.

Lỗ hổng lớn là các mốc **vẫn có hàng, bán bằng 0**. Mô hình bỏ sót 95.659/111.296 mốc dương trong nhóm này. Phân bố lỗi theo loại hàng cũng rất khác. Trong 98/233 nhóm cấp ba có ít nhất 10.000 mốc, nhóm 218 chỉ báo đúng 3/135 mốc dương (2,22%, n = 23.351), nhóm 157 đạt 5.314/7.867 (67,55%, n = 35.289). Đây là chẩn đoán, chưa dùng để chỉnh ngưỡng riêng theo loại hàng. Không suy ra hoạt động khuyến mãi gây ra hết hàng.

## Từ tín hiệu đến việc cần xem

Ở từng cửa hàng, theo thứ tự thời gian, xếp điểm giảm dần trong **cùng một giờ**, hòa ưu tiên SKU có mã nhỏ hơn. Cần nhãn đang có hàng và điểm từ 20%. Đã cấp lượt cho một SKU thì chỉ xét lại khi thấy hết hàng rồi có lại, hoặc đã hết kỳ dự báo. Không dùng thứ tự của cả ngày khi đứng ở một mốc giữa ngày. Các kỳ 1 giờ, 6 giờ và ngày sau chỉ dùng để so sánh. Chỉ kỳ 3 giờ tạo hàng đợi.

| Hạn mức | Việc | Đúng | P@K | R@K đợt | R mọi đợt | Bỏ sót³ | Việc/ngày | Sai/ngày | Trùng |
| :-- | --: | --: | --: | --: | --: | --: | --: | --: | --: |
| Im lặng | 0 | 0 | — | 0,00% | 0,00% | 132.551 | 0,00 | 0,00 | 0 |
| 5 | 31.162 | 8.267 | 26,53% | 6,24% | 5,40% | 124.284 | 4,96 | 3,64 | 0 |
| 10 | 61.108 | 16.766 | 27,44% | 12,65% | 10,96% | 115.785 | 9,72 | 7,05 | 0 |
| 20 | 113.893 | 32.309 | 28,37% | 24,37% | 21,12% | 100.242 | 18,12 | 12,98 | 0 |
| Theo ngưỡng | 277.887 | 83.282 | 29,97% | 62,83% | 54,43% | 49.269 | 44,21 | 30,96 | 0 |

³ Mẫu số recall theo đợt có thể báo đầu tiên là 132.551 trong 153.008 đợt eval. 20.340 đợt không có mốc đủ điều kiện và 117 đợt chỉ xuất hiện sau một đợt khác trong cùng cửa sổ dự báo. Dòng im lặng không có tỷ lệ trùng vì số việc bằng 0. Số việc/ngày và sai/ngày chia cho **6.286 ngày-cửa hàng**. Nguồn [phép chiếu JS và khoảng tin cậy](policy.json) cùng [phép tính Python độc lập](crosscheck.json) từ Parquet và điểm đã khóa.

- 171.195 tín hiệu đúng quy về 86.922 đợt khác nhau, tức 84.273 tín hiệu lặp trước khi áp dụng chính sách. Ở mức tối đa 10 lượt, trong 132.551 đợt có thể báo lần đầu, 45.629 không đạt ngưỡng, 3.640 mất do thời gian chặn trùng, 66.516 mất do hết lượt, 16.766 được báo. Tổng số bỏ sót nếu tính cả đợt không đủ điều kiện là 136.242.
- Giới hạn 10 việc có 44.342 báo sai, khoảng bootstrap 95% cho số sai mỗi ngày là 7,00–7,10. Trong các cảnh báo đúng, chênh một, hai và ba chỉ số giờ tương ứng 6.752, 4.847 và 5.167 lần. Mốc được biết cuối ô nên 6.752 lần chỉ cách ô hết hàng kế tiếp một ranh giới. Không có bằng chứng can thiệp kịp trong cửa hàng.
- 5.851/6.286 ngày-cửa hàng sử dụng hết 10 lượt. Trung vị mốc dùng lượt cuối là ô 12–13h, 3.173 ngày-cửa hàng dùng hết trước hoặc ngay sau ô này. Đây là lý do thử dàn trải lượt kiểm tra theo giờ.
- [Sự kiện rủi ro](../../../packages/retail_dashboard/evidence_state_engine.mjs) nối quyết định, snapshot, bằng chứng, mô hình, cảnh báo, việc và tham chiếu phát lại. Đề xuất kiểm tra SKU, ưu tiên cao từ 50%, còn lại đề nghị xem xét. Giữ chủ sở hữu trống, không đặt SLA thật. Trạng thái đang chờ kết quả được tính theo mốc phát lại. Nhãn đã xuất hiện làm hết hiệu lực đề xuất, không hề đóng việc nghiệp vụ.
- [Giải thích TreeSHAP](explanations.json) cho đủ 526.910 tín hiệu 3 giờ vượt ngưỡng trước lọc trùng. Mỗi tín hiệu giữ ba đóng góp có độ lớn cao nhất, tổng phần còn lại và giá trị gốc. Sai lệch tối đa khi khôi phục xác suất từ log-odds là 6,38 × 10⁻⁸ hoặc thấp hơn. Tỷ lệ bán so với lịch sử có độ lớn cao nhất ở 397.476 mốc. Với SKU 6 trong ví dụ trên, rủi ro theo giờ 31,5%, tỷ lệ bán 1,427 lần và tỷ phần hết hàng hôm trước 31,3% đóng góp lần lượt +0,793, +0,556 và +0,389 vào log-odds. Các giá trị giải thích điểm của mô hình, không xác định nguyên nhân vật lý.

### Thí nghiệm bổ sung về phân bổ 10 lượt · chỉ trên train

Sau phân tích lỗi, đã ghi [giao thức riêng](pacing_protocol.md) ở `4c3f0e9` trước khi đo. Dùng lại cùng bộ chọn việc của JS và kiểm tra độc lập từng lượt đối chứng từ Python. Hai tuần 23–29/05 và 30/05–05/06 đều trước giai đoạn kiểm định chính. Mỗi tuần dùng mô hình fit trên phần trước tuần tính ngưỡng. Cả hai ngưỡng đều là 21%. Đo 632.769 mốc, 20.697 đợt đủ điều kiện, 69 cửa hàng và 966 ngày-cửa hàng.

| Lịch cấp lượt | Việc | Báo đúng | Đúng và còn ít nhất một ô giờ ở giữa | Precision | Báo sai/ngày |
| :-- | --: | --: | --: | --: | --: |
| Cấp cả 10 lượt đầu ngày | 9.243 | 2.713 | 1.636 | 29,35% | 6,76 |
| Dàn đều theo giờ | 9.242 | 3.703 | 1.825 | 40,07% | 5,73 |
| Theo tổng điểm từng giờ tuần trước | 9.217 | 4.090 | 1.914 | 44,37% | 5,31 |

So với cấp đủ lượt đầu ngày, **theo lịch sử** tăng 278 đợt có ô giờ ở giữa. Chênh lệch bình quân mỗi cửa hàng mỗi ngày là +0,288 [0,191 đến 0,385] và −1,452 báo sai [−1,645 đến −1,266]. Cả hai lịch mới đạt tiêu chí mô tả trong giao thức, với 1.000 mẫu bootstrap ghép cặp theo cửa hàng. [Số liệu từng tuần](pacing.json), [đo lường](../../../packages/dataset_validation/retail_pacing.py) và [bộ chọn](../../../scripts/retail_pacing.mjs).

Đây là kết quả **thăm dò trên train** sau khi đã xem eval. Không thay chính sách trên dashboard, không tính lại thành tích chính thức. Bước nghiên cứu có giá trị nhất là đăng ký trước phép thử trên một khoảng thời gian mới chưa sử dụng, so sánh lịch theo tuần trước với cấp đủ lượt đầu ngày trên cùng ngân sách. Đo thêm thời gian phản hồi sẵn có nếu có dữ liệu được cấp quyền.

## Hiệu năng trên máy Windows

Windows x64, AMD Ryzen 5 6600H, 12 luồng logic, RAM khả dụng cho hệ điều hành 16.312.721.408 byte. Node 24.16.0, CPython 3.12.10, LightGBM 3 luồng, BLAS 1 luồng. Không xóa cache hệ điều hành. Số đo dưới đây mô tả một máy phát triển, không phải cam kết độ trễ triển khai.

### Phát tuần tự toàn bộ cặp

Mỗi mốc là tổng tích lũy của cùng một lượt, gồm mở và kiểm tra chỉ mục, giải nén, adapter, trạng thái, sinh sự kiện và đếm. Tắt cache chuỗi khi quét một lần. Đơn vị MB thập phân.

| Cửa hàng | Cặp | Quan sát | Giây thực | Giây CPU | RSS đỉnh MB | Quan sát/giây |
| --: | --: | --: | --: | --: | --: | --: |
| 1 | 74 | 114.848 | 1,06 | 0,99 | 101,1 | 108.082 |
| 10 | 696 | 1.080.192 | 8,09 | 6,66 | 133,5 | 133.540 |
| 100 | 5.517 | 8.562.384 | 63,21 | 53,05 | 198,1 | 135.470 |
| 898 | 50.000 | 77.600.000 | 594,95 | 518,69 | 313,8 | 130.431 |

[Toàn bộ lượt đo](stream.json) tạo 18.080.255 sự kiện. CPU tương đương trung bình 0,87 lõi. Số lần hết hàng, tiếp diễn, lặp, kéo dài, bán khi báo hết và phục hồi khớp phép đếm bằng NumPy. Chuỗi SHA-256 từ trạng thái cuối các cặp là `3b345143111616f92e576e80d5f105be3060f82a7ec821a8810028eaa9842366`. Lượt thứ hai sau sửa khoảng trống cuối ngày cho cùng tổng sự kiện và chuỗi băm, mất 586,25 giây (513,75 giây CPU), 132.366 ô/giây, RSS đỉnh 309,2 MB. Xem [đối chiếu lượt hai](checks.json).

### Đo thành phần và cải tiến

Đo riêng chuỗi đã giải nén, một SKU có mã nhỏ nhất mỗi cửa hàng, làm ấm 10.000 ô. [Đo ban đầu](baseline_performance.json) cho thấy adapter chiếm khoảng 61% ở một triệu ô. Khi giới hạn thao tác đóng băng đối tượng vào các trường đã kiểm tra và băm các bộ giá trị có thứ tự rõ ràng, trung bình hai lượt giảm từ 10,456 xuống 7,601 giây (**giảm 27,3%**). Trước và sau đều có 236.254 sự kiện, 33.008 đợt, 189.166 ô hết. Hai lượt chưa đủ làm suy luận thống kê. RSS lớn nhất lấy mẫu tăng từ 140,6 lên 189,0 MB, không kết luận đã giảm bộ nhớ.

| Ô đã giải nén | Tổng ms | Adapter ms | Cập nhật và sự kiện ms | Ô/giây |
| --: | --: | --: | --: | --: |
| 1.000 | 9,25 | 6,00 | 3,15 | 108.085 |
| 10.000 | 80,76 | 42,07 | 37,51 | 123.825 |
| 100.000 | 738,54 | 415,58 | 316,36 | 135.402 |
| 1.000.000 lượt 1 | 7.271,38 | 4.075,62 | 3.126,17 | 137.526 |
| 1.000.000 lượt 2 | 7.930,82 | 4.458,52 | 3.407,51 | 126.090 |

| Thao tác | Số mẫu | P50 | P95 | P99 | Đơn vị |
| :-- | --: | --: | --: | --: | :-- |
| Quét 16.384 dòng Parquet, lượt 1 | 297 | 9,21 | 10,78 | 12,47 | ms |
| Adapter | 6.400 | 4,3 | 7,9 | 13,6 | µs |
| Cập nhật frame và sự kiện | 6.400 | 2,7 | 7,2 | 11,4 | µs |
| Sinh lại sự kiện khi có ít nhất một sự kiện | 1.550 | 2,0 | 4,0 | 8,2 | µs |
| Tạo checkpoint kể cả checksum | 400 | 22,8 | 32,4 | 49,8 | µs |
| Chỉ tính checksum checkpoint | 400 | 19,2 | 25,1 | 46,9 | µs |
| Khôi phục sau khi parse JSON | 400 | 104,9 | 153,9 | 246,1 | µs |
| Suy luận theo batch, kỳ 3 giờ | 196 | 14,17 | 19,05 | 19,74 | ms |
| Đọc chuỗi lần đầu | 898 | 110,1 | 152,8 | 198,1 | µs |
| Đọc lặp qua cache | 898 | 0,7 | 1,0 | 3,0 | µs |
| HTTP chọn lại, có giải thích và liên kết | 120 | 3,47 | 5,28 | 7,13 | ms |
| HTTP đổi cửa hàng, hậu kiểm | 120 | 9,91 | 19,31 | 25,59 | ms |
| Chrome đổi giờ đến khi hiển thị | 100 | 66 | 73 | 82 | ms |

- Hai lượt quét 4,85 triệu dòng với tốc độ 1,742 và 1,742 triệu dòng/giây. Lập hồ sơ và chỉ mục mất 15,33 giây. Lượt quét thứ hai chưa phải phép đo ổ đĩa lạnh. Thời gian sinh lại sự kiện nằm trong phép đo cập nhật, không cộng thêm. Nguồn [performance.json](performance.json).
- Fit và kiểm định bốn kỳ mất 63,66 giây, RSS đỉnh 746,8 MB. Chấm eval mất 104,84 giây, 167,52 giây CPU và RSS đỉnh 858,7 MB. Riêng suy luận mô hình được chọn kỳ 3 giờ mất 2,92 giây cho 3.904.928 mốc. Giải thích các tín hiệu thêm 54,56 giây. Các giai đoạn chạy ngoại tuyến.
- [HTTP sau tích hợp giải thích](http.json) có trung vị chọn lại 3,63 ms. [Bản thêm liên kết](checks.json) khởi động listener 49 ms, lần mở overview 356 ms, replay đầu tiên 22,09 ms. Phản hồi đo được lớn nhất 34.734 byte. Cache có 898 lần trượt và 898 lần trúng khi cố ý đọc lặp từng chuỗi, không đại diện lưu lượng thực. [Chrome](browser.json) tải lại đến sẵn sàng 931 ms trên máy chủ đã chạy. Đo từ thao tác đổi giờ đến tiêu đề đúng và hai khung hiển thị. Tách lần đo sau quay có độ trễ nhân tạo 800 ms mỗi thao tác của công cụ ra khỏi số liệu ứng dụng.
- Hai Parquet 114.876.411 byte, chỉ mục quan sát 235.737.088, rủi ro 102.658.048, giải thích 35.049.472, mô hình 1.489.457. Cả thư mục staging FreshRetailNet chiếm 490.050.940 byte tại thời điểm đo, gồm cả JSON phát triển 5.784 byte. Không gồm môi trường Python, dependency Node hay nhánh Site03. Staging nằm ngoài Git và kho canonical, tự giới hạn 2 GB, yêu cầu dự phòng 1,5 GB trống. Không điều chỉnh cách tính ngân sách, không thay cap 40.000.000.000 byte hay cap nghiên cứu 30 GB.

## Dashboard, API và kiểm tra tương tác

Màn **Rủi ro hết hàng** trong không gian nghiên cứu phục vụ tất cả cửa hàng và cặp có trong nguồn. Có thể phát, tạm dừng, tiến/lùi, tua bằng thanh hoặc bấm ô, chọn từ 0,5× đến 4×. Chọn khoảng ngày để đọc lịch sử bán và hết hàng. Biểu đồ chi tiết theo giờ của một ngày giữ kín phần chưa xảy ra. Chuyển giữa dự báo và quan sát ở bảng xếp hạng. Dùng lọc nhóm hàng, mức rủi ro và khuyến mãi theo ngày. Khuyến mãi và các nhãn tương lai chỉ hiện trong **Hậu kiểm**. Điểm dự báo chỉ có ở bảy ngày eval. Trong 90 ngày train, có thể đọc chuỗi đã quan sát. Không chạy suy luận lại trong trình duyệt.

[API](../../../packages/retail_dashboard/intelligence_api.mjs) có tiền tố `/retail/intelligence/`, phiên bản `retail.intelligence.v1`. Chỉ đọc dữ liệu công khai đã kiểm tra từ thư mục cấu hình khi khởi động máy chủ. Client không chọn đường dẫn. Giới hạn 512 ký tự truy vấn, phản hồi tối đa 196.608 byte. Tham số lặp, sai kiểu hoặc ngoài danh sách trả 400. Phạm vi thiếu trả 404, phiên bản thay đổi trả 409, thiếu nguồn hoặc không khớp kiểm chứng trả 503. Giao diện hủy truy vấn cũ khi đổi lựa chọn, không chuyển sang fixture.

| GET | Trả về và tham số |
| :-- | :-- |
| `overview.json` | Danh mục mã cửa hàng, số SKU, lịch, nguồn, ngưỡng theo kỳ và phiên bản. |
| `catalog.json?store=0` | Các SKU của cửa hàng cùng nhóm hàng cấp ba. |
| `replay.json?store=0&product=6&date=2024-06-26&hour=8&horizon=3` | Snapshot đến cuối ô, chuỗi, xếp hạng, thời hạn cảnh báo, công việc, checksum. Có thể thêm `from`, `category`, `risk`, `kind`, `capacity`, `page`, `size` (1–20), `queuePage` (8 việc/trang). Trang bắt đầu từ 0. `view=review` mở đối chiếu và `promotion`. Kỳ 16 chỉ ngày kế tiếp. |
| `evaluation.json?view=review&horizon=3` | Kết quả 8 phương pháp, chính sách công việc và chất lượng. Không cung cấp trong chế độ phát lại. |
| `stockouts.json?view=review&store=0&product=6&from=2024-06-26&date=2024-07-02&hour=21&capacity=10` | Hậu kiểm các đợt của một SKU, chỉ trong 7 ngày eval, tối đa 56 đợt. Cắt đúng tại ô đang xem. Cố định kỳ 3 giờ của hàng đợi. Thiếu chế độ hậu kiểm hoặc vượt cửa sổ trả 400. |

Có thể ghim `revision` và `model` từ overview. Mã mô hình của ứng dụng Windows là `freshretailnet-risk-1-5a1b9a66b8cb`, tính từ giao thức, train, tham số mô hình và ngưỡng đã khóa. Tệp lưu lần huấn luyện gốc có cả thời gian fit, mang mã `freshretailnet-risk-1-c3cae7012d7b`. Bộ đọc xác minh SHA-256 gốc. Các lần huấn luyện mới tách thời gian khỏi định danh. Không hoán đổi trọng số và chỉ mục giữa các lần chạy.

Liên kết `retailAt` giữ cửa hàng, SKU, ngày, giờ, kỳ dự báo, hạn mức và `positionChecksum`. Checksum này ràng buộc mô hình được chọn, trạng thái, điểm và những lượt đã cấp ở mốc đó. Nó độc lập với bộ lọc, trang và nhãn hậu kiểm. Mở sai mốc, sai phiên bản hoặc sai hạn mức sẽ hiển thị lỗi. Liên kết phục vụ đối chiếu và không cấp quyền đọc dữ liệu mới. Các ID và checksum đầy đủ gắn với hiện vật của lần chạy vẫn được bảo toàn.

**Kiểm tra Chrome thực** ở 1440 × 960, 1100 × 800, 390 × 844 và 360 × 800. Đã kiểm tra chọn nguồn và mốc, đổi SKU/nhóm, ngày sau, lọc khuyến mãi, xem hàng đợi, so sánh 5/10 lượt, truy nguồn và chuyển lại chế độ ẩn nhãn. Thử một truy vấn bị hủy giữ mốc để thử lại. Máy chủ tắt quyền đọc nguồn công khai trả 503 và hiện hướng dẫn. Ảnh desktop, điện thoại và hậu kiểm chỉ chứa kết quả tổng hợp công khai đã xử lý. Đây là kiểm tra thao tác, chưa có nghiên cứu với người dùng thực địa.

![Hậu kiểm tín hiệu ở ô 08h và giới hạn hàng đợi](review.png)

### Vì sao một đợt hết hàng không được báo trước?

Trong Hậu kiểm, [danh sách của từng SKU](../../../frontend/src/intelligence/StockoutReview.tsx) dùng lại [trạng thái theo giờ và thứ tự cấp lượt](../../../packages/retail_dashboard/intelligence_replay.mjs). Từng dòng mở được ô dự báo, ô đầu ghi nhận hết hàng và ô đầu có lại nếu đã có nhãn. Bấm xem cả tuần chuyển mốc tới cuối ngày 02/07. Khi trở về Phát lại, giao diện dừng truy vấn danh sách này. Bản ghi video có trước phần bổ sung này.

![Năm đợt của SKU 6, gồm một đợt được báo trước, ba đợt bỏ sót và một đợt thiếu mốc](stockouts.png)

Các giới hạn cứng 5, 10, 20 đều lấy phần đầu của cùng một chuỗi theo thời gian. Hệ thống xét điểm trong từng ô, lọc trùng rồi xác định số thứ tự của tín hiệu khi chưa xét trần. Bảng ưu tiên mốc sẽ được cấp lượt sau lọc trùng. Nếu không có mốc như vậy, bảng lấy điểm cao nhất trong các mốc mà đợt này là lần hết hàng đầu tiên, hòa thì lấy mốc sớm hơn. Đây là cách chọn bằng chứng trong hậu kiểm. Không xếp hạng ra quyết định bằng nhãn tương lai. Tác động của lọc trùng được tính trước phần mất vì hạn mức.

[Kiểm thử toàn bộ đợt](../../../tests/retail_stockout_review.test.mjs) trên 898 cửa hàng đối chiếu hàng đợi gốc, từng khoảng quan sát và thống kê độc lập từ Parquet. [Kết quả](episode_review.json) phân loại đủ 153.008 đợt ở mức 10 lượt, gồm 16.766 được báo, 66.516 vượt hạn mức, 3.640 bị lọc trùng, 45.629 dưới ngưỡng, 20.340 thiếu mốc hợp lệ và 117 là đợt sau trong cùng kỳ. Có 22.405 lần thấy có lại trong ngày. Với cửa hàng 0 và SKU 6, bỏ giới hạn làm số đợt được báo tăng từ 1 lên 3 trong 5 đợt ghi nhận. Phương án này cũng tăng số báo sai trên toàn bộ cửa hàng như bảng chính sách đã nêu.

Chrome thực hiện 20 kiểm tra trên 360 và 1.440 px, gồm xem bằng chứng, chuyển giữa mốc và danh sách, ẩn phục hồi chưa xảy ra, đổi hạn mức, xem chín đợt của SKU 223 và danh sách rỗng của SKU 834. Trong 120 truy vấn bảy ngày luân phiên cửa hàng qua HTTP cục bộ, P50/P95/P99 lần lượt là 10,04 / 21,23 / 36,00 ms. Mỗi cửa hàng chọn SKU có mã nhỏ nhất. Đo sau lượt phát lại, gồm truyền và đọc JSON, phản hồi lớn nhất trong mẫu 2.523 byte.

## Chẩn đoán camera độc lập

Dùng [PRCV Labs / Perceive, Aaron Michaux](https://huggingface.co/datasets/prcvlabs/multiview-retail-tracking/blob/6cf0e1066653f7efe1d0aae5c49860b19ef9a6e5/README.md), revision `6cf0e1066653f7efe1d0aae5c49860b19ef9a6e5`, [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/), chỉ nghiên cứu phi thương mại. Đã xác minh 6 video có sẵn của 007, tải riêng manifest và 6 video 006 vào staging ngoài Git (48.437.531 byte). [Cấu hình](../../../configs/research/site03-replay-continuity-1.json) khóa hai manifest, scene, thứ tự camera, bí danh chữ thường của C0001020_v1 và checksum từng hiệu chuẩn. Hệ tọa độ dataset_world, mặt phẳng z = 0 chỉ là quy ước tính toán.

[Chẩn đoán](../../../scripts/site03_replay_continuity.mjs) dùng lại giới hạn, session và thời gian DT-02 cho 007. Đối chiếu 006 theo độ dài riêng. Video đã xử lý về quyền riêng tư, kích thước 1792 × 672, 15 hình/giây, mỗi khung cách 1.024 nhịp theo đơn vị 1/15.360 giây. Giải mã đầy đủ bằng FFmpeg, đối chiếu với ffprobe và băm nội dung khung.

| Phiên | Camera | Mốc mỗi camera | Giải mã | Mốc đủ 6 camera | Thiếu, trùng, ngược, lệch lưới |
| :-- | --: | --: | --: | --: | --: |
| 007_site03_sparse_tracks | 6 | 500 | 3.000 | 500 | 0 |
| 006_site03_tracks | 6 | 400 | 2.400 | 400 | 0 |

[Chi tiết từng camera](site03.json). Không có khung kề nhau giống hệt trong cùng chuỗi. Loại lần lượt từng camera vẫn giữ đủ các mốc PTS trên năm camera còn lại. Chỉ đo tính liên tục của tệp trên đồng hồ trình chiếu. Chưa kiểm chứng đồng bộ màn trập, độ phủ người, độ chính xác vị trí hay quỹ đạo. Không đọc annotation nhận dạng, không suy luận danh tính, không nối với FreshRetailNet, không sửa ShopMap, hiệu chuẩn, Fusion hay evaluator.

<a id="chay-lai"></a>

## Chạy lại bằng PowerShell trên Windows

Dùng worktree của nhánh `feature/real-retail-intelligence-v1`. Với máy đã chuẩn bị đủ dependency, mô hình và chỉ mục, nếu dịch vụ chưa chạy thì chỉ cần hai dòng sau.

```powershell
Set-Location -LiteralPath 'D:\SmartStore_Worktrees\real-retail-intelligence-v1'
npm run retail:dev
```

Mở [http://127.0.0.1:18769/app/?source=RESEARCH#intelligence](http://127.0.0.1:18769/app/?source=RESEARCH#intelligence). Máy chủ chỉ nghe localhost. Nếu cổng đang dùng cho ứng dụng khác, đặt `$env:SMARTSTORE_FRONTEND_PORT='18779'` rồi mở URL được in. Dừng đúng tiến trình mình mở bằng Ctrl+C. Trước khi tạo lại chỉ mục trên Windows, đóng phiên máy chủ đang sử dụng chỉ mục đó. Có thể dùng một thư mục staging công khai khác để tái lập mà vẫn giữ bản cũ.

### Cài mới trong checkout sạch

Đã dùng Node.js 24.16.0 có `node:sqlite`, npm 11.13.0, Python x64 3.12.10. Có thể thấy cảnh báo SQLite thử nghiệm của Node. Giữ nguyên hai package-lock của JS. [Bản khóa Python CPU](../../../requirements/retail-intelligence.lock.txt) gồm NumPy 2.2.6, PyArrow 20.0.0, SciPy 1.15.3, scikit-learn 1.7.2, joblib 1.5.3, threadpoolctl 3.6.0, psutil 7.1.3, LightGBM 4.6.0.

```powershell
npm ci
npm --prefix frontend ci
py -3.12 -m venv .venv
.venv/Scripts/python.exe -m pip install --only-binary=:all: -r requirements/retail-intelligence.lock.txt
.venv/Scripts/python.exe -m pip check
$env:SMARTSTORE_PUBLIC_RETAIL_ROOT='D:\SmartStore_Datasets\FreshRetailNet-50K'
npm run retail:data:prepare
npm run retail:data:profile
npm run retail:train
npm run retail:evaluate
npm run retail:policy
npm run retail:crosscheck
npm run retail:explain
npm run retail:reproduce
npm run frontend:build
npm run retail:dev
```

Chạy lần lượt, kiểm tra mỗi lệnh trả mã 0 trước khi sang lệnh tiếp theo. `prepare` xác minh tệp sẵn có hoặc tải hai URL đã ghim qua tệp tạm rồi kiểm tra kích thước, SHA-256, schema và số dòng. Nếu dùng biến môi trường, chọn đường dẫn tuyệt đối ngoài mọi Git checkout, tên cuối `FreshRetailNet-50K`, chuyên dụng và không qua liên kết. Dừng khi có lỗi, giữ tệp không khớp để điều tra. `profile` lập thống kê và lịch sử. `train` tạo mô hình, `evaluate` chấm các kỳ, `policy` tạo kết quả theo giới hạn, `crosscheck` kiểm chéo và `explain` lập chỉ mục giải thích. Không commit đầu ra trong staging.

### Tái hiện phép đo

```powershell
npm run retail:replay -- --probe
npm run retail:replay -- --store 0 --product 6 --from 2024-06-26 --to 2024-07-02
npm run retail:stream -- --stores 10
npm run retail:stream -- --all
npm run retail:benchmark
npm run retail:pace
$env:SMARTSTORE_TEST_PUBLIC='1'
$env:SMARTSTORE_TEST_EXPLANATIONS='1'
npm run test:retail-intelligence
node --test tests/retail_stockout_review.test.mjs
.venv/Scripts/python.exe -B -m unittest discover -s tests -p test_freshretail.py
.venv/Scripts/python.exe -B -m unittest discover -s tests -p test_retail_forecast.py
```

`replay` mặc định chọn 0/38, cả 97 ngày. `--probe` thêm so sánh ngữ nghĩa #15. Phạm vi ngày tính cả hai đầu. `stream` mặc định một cửa hàng, chấp nhận từ 1 đến 898, `--all` đối chiếu đủ 50.000 cặp. `benchmark` có thể thêm `-- --quick` để giảm số mẫu hoặc `-- --http` để chỉ đo truy vấn và đọc chuỗi. `pace` tự fit lại hai mốc sớm trong train, không thay các tệp từ mô hình chính. `reproduce` đọc và kiểm lại nội dung qua hai runtime.

Phép đo Site03 tùy chọn cần FFmpeg và ffprobe (đã dùng 9.0.1), cùng thư mục công khai có 007 và hiệu chuẩn đúng manifest. Nguồn Site03 không phải dependency cho dashboard bán lẻ.

```powershell
$publicSite='D:\Đồ án liên ngành\datasets\raw\perceive'
.venv/Scripts/python.exe -B scripts/site03_public_prepare.py --existing $publicSite
npm run retail:site03 -- --existing $publicSite
```

## Tái lập, kiểm thử và bàn giao Git

[PR nháp #16](https://github.com/nhat965/DALN_Sun/pull/16) sử dụng `feature/real-retail-intelligence-v1` trên `feature/evidence-aware-state-engine-v1` tại `1985812670d0a5d66aec9523ebcd6836ae67482b`. Đây là PR xếp chồng, chỉ chứa phần bổ sung từ đầu #15. [Diff để review](https://github.com/nhat965/DALN_Sun/pull/16/files) và [danh sách commit](https://github.com/nhat965/DALN_Sun/pull/16/commits).

| Thành phần | Trạng thái trong lần kiểm tra |
| :-- | :-- |
| `integration-product` | `32c78cdfc66a236cf2d0d4d8377935d7ea9ea9d3` |
| `origin/integration` | `6f894909ea4bd6d92208e6c10dd1cbec0eda6e89`, giữ nguyên |
| `backup/operational-vertical-slice-v1-attestation-5440653` | `54406539768310e56261057b6daac8f3588d79ed`, giữ nguyên |
| #8 → #12 → #13 | Draft, lần lượt 9, 5 và 7 tệp. #8 chưa có check trực tiếp, `PR_OPEN_CI_BLOCKED`. |
| #9 | Draft, CI độc lập đã đạt. Không thay check của #8. |
| #10, #11, #14 | Đã merge trước nhiệm vụ này. |
| #15 → #16 | #15 mở, 2 check thành công. #16 draft, chưa merge. Cần review riêng và đánh giá lại diff sau khi nền được tích hợp. |

Các mốc mã nguồn gồm `1875870` đưa dữ liệu vào, `25dad8b` chuyển trạng thái theo giờ, `47e31f0` khóa mô hình, `a33443a` dự báo và hàng đợi, `66d64c3` API, `ca1e6ec` khôi phục, `f256205` giao diện, `2bac4f6` tối ưu, `1aa9481` Site03, `5f63bad` hậu kiểm, `eccc97c` kiểm chéo, `ccd6774` giải thích, `d3e8b8a` giới hạn thời gian, `0eb07bd` CI, `43ad23b` khoảng trống qua đêm, `4c3f0e9` giao thức bổ sung, `6e6ed9e` phân bổ lượt, `bb5101d` đối chiếu nội dung giữa nền tảng và `03fa710` liên kết mốc. Không sửa lịch sử, tệp nguồn của #8, receipt đã niêm phong hay xác nhận thay người duyệt.

### Kiểm tra tái lập giữa Windows và Ubuntu

1. [Run 53027188350](https://github.com/nhat965/DALN_Sun/actions/runs/53027188350) trên `43ad23b` đạt. Ubuntu và Windows cùng checksum phát lại SKU 38, cùng số cảnh báo và số đợt báo đúng. Tệp mô hình, SQLite và ID gắn với tệp có checksum khác. Chỉ trùng số đếm chưa đủ để kết luận các dự báo trùng nhau.
2. [Run 53028330989](https://github.com/nhat965/DALN_Sun/actions/runs/53028330989) trên `bb5101d` kiểm tra lại từng SHA-256 cục bộ trước khi [đối chiếu nội dung](../../../packages/dataset_validation/retail_reproduction.py). Kết quả `EXACT_LOGICAL_MATCH` cho chuỗi giải nén của cả 50.000 cặp, từng giá trị float32 ở 4 kỳ kể cả dấu thiếu, trạng thái vượt ngưỡng, 526.910 bản ghi giải thích, kết quả mọi hạn mức và nội dung quyết định của 61.108 lượt Top 10. Chuỗi SHA-256 của các lượt là `99618ee17d242c8f7c43ebbaca7086f283497340539e88a98b151ad78beae5f1`.
3. [Bản Windows](reproduction.json) và [chi tiết Ubuntu](checks.json) cho thấy SQLite lần lượt là 3.49.1 và 3.45.1, zlib 1.3.1 và 1.3. Trong 8 thành phần của tệp mô hình kỳ 3 giờ, chỉ tham số hồi quy logistic khác checksum. Hai cây, bao gồm LightGBM được chọn, có cùng checksum. Không kết luận sai lệch hệ số bằng 0 hay mọi hiện vật giống hệt. Giữ riêng checksum tệp, ID nhạy với hiện vật và phép so sánh nội dung theo mốc quyết định. `positionChecksum` tách bộ dự báo được chọn khỏi hệ số của phương pháp đối chứng.
4. [Run 53029823485](https://github.com/nhat965/DALN_Sun/actions/runs/53029823485) trên `03fa710` đạt cả hai mốc liên kết do Windows tạo sau khi dựng lại trên Ubuntu. [Workflow](../../../.github/workflows/retail-intelligence-ci.yml) kiểm tra hai cha của merge ref, cài bản khóa, xây frontend, tải hai tệp ghim phiên bản, tái tạo mô hình theo giao thức cố định, kiểm tra quyết định và API. Không đổi mô hình theo kết quả CI. [Trạng thái hiện hành của #16](https://github.com/nhat965/DALN_Sun/pull/16/checks) áp dụng riêng cho từng head.

### Kết quả kiểm thử

Xem [lệnh và mã thoát](checks.json), [chứng cứ trình duyệt](browser.json) và [SHA-256 các tệp tổng hợp](SHA256SUMS). Các số đếm kiểm thử có phần giao nhau, không cộng tổng.

- `EXECUTED` npm ci hai cây, pip check, frontend build, git diff --check. Hợp đồng 19/19, State Engine 85/85, preflight 6/6, server 2/2, Python 4/4 và 11/11. Cú pháp 23 tệp MJS và 16 tệp Python trong lần kiểm đầu. Kiểm tra đầy đủ ShopMap 10/10 ở checkout nghiên cứu gốc ở chế độ đọc.
- [CI trên ebdde87](https://github.com/nhat965/DALN_Sun/actions/runs/53030846637) đạt trước phần hậu kiểm từng đợt. [Lần kiểm sau bổ sung](episode_review.json) đạt 24/24 retail, 58/58 frontend, 1/1 kiểm toàn bộ đợt, build, 7 tệp MJS và phép đo HTTP. Lệnh kiểm toàn bộ đợt dùng Python để tính lại đối chứng trong bộ nhớ. Xem [check mới nhất của PR](https://github.com/nhat965/DALN_Sun/pull/16/checks) để xác nhận đúng commit.
- `NOT_RUN` trong worktree #16 đối với bộ riêng của #8, #12, #13 và kiểm thử ShopMap ở cây sản phẩm. Các tệp không có tại nền #15. Không lấy mã chéo nhánh để lấp chỗ trống.
- Kiểm tra 5 manifest cũ trả mã 0, 18 cảnh báo và 0 lỗi. Trong đó có 10 cảnh báo chưa đối chiếu metadata, 6 chưa rõ revision hiệu chuẩn, 1 về stereo và 1 về đơn vị tọa độ. Giữ nguyên. Kiểm tra FreshRetailNet riêng. Build vẫn cảnh báo chú thích trong Zod và chunk vượt 700 kB.
- [Danh mục dữ liệu](../../../research_library/DATASET_INVENTORY.csv) và [sổ giấy phép](../../../research_library/LICENSE_REGISTER.csv) bổ sung DS-24 và DS-25. Chỉ mã, cấu hình, hợp đồng, kiểm thử, tài liệu, ảnh giao diện và số liệu tổng hợp nhỏ đi vào Git. Không có video, Parquet, SQLite, mô hình, môi trường, cache hay dữ liệu nghiệp vụ riêng.

### Quay lui

Dừng dịch vụ do mình khởi động. Dùng lại đường khởi động chuẩn không bật `--public-retail` để tắt truy cập bộ dữ liệu. Khi PR còn mở, tiếp tục dùng worktree nền #15 hoặc `integration-product` mà không thay đổi nhánh hiện có. Nếu đã tích hợp, lập PR hoàn tác commit tích hợp theo đúng phương thức merge, xác nhận lại diff và kiểm thử State Engine. Không force-push hay reset. Giữ nguyên dữ liệu công khai, chỉ mục, bản nghiên cứu, hồ sơ và bằng chứng lịch sử. Có thể khôi phục một phân vùng trong phiên bằng checkpoint đã xác minh hoặc phát lại theo ngày từ nguồn đã khóa.

## Phạm vi phát hành

| Phần | Phân loại |
| :-- | :-- |
| Adapter, hợp đồng, reducer theo thời gian, sự kiện, mô hình, giải thích, hàng đợi, API và React | IMPLEMENTED, EXECUTED trên FreshRetailNet-50K |
| `publicDatasetValidation`, `publicResearchReplay` | EXECUTED |
| `retailForecastEvaluation`, `publicBenchmarkStatus` | MEASURED, RESEARCH_ONLY trên nhãn của nhà phát hành |
| `researchDecisionReadiness` | RESEARCH_ONLY, công việc không thực thi |
| Ước lượng thời gian can thiệp và khái quát hóa | PARTIAL, chỉ biết ô giờ, một tuần đánh giá chính và danh mục có lịch sử |
| Hành động vận hành trên lớp sản phẩm | SIMULATION_ONLY, không có lệnh mua hay thay đổi tồn |
| `realDataReplay` cho handoff cửa hàng của chủ dự án | NOT_RUN |
| `groundTruthRelease` | BLOCKED |
| `businessImpactRelease` | CANDIDATE_OR_BLOCKED |
| Nhu cầu tiềm ẩn, tồn tuyệt đối, doanh thu, can thiệp thực địa và liên kết liên nguồn | NOT_RUN, thiếu nhãn, quyền hoặc bằng chứng cùng cửa hàng và đồng hồ |

Đã đọc mã, tài liệu, dữ liệu công khai nêu trên và số liệu dẫn xuất. Không đọc POS, inventory, giao dịch, PII hay thư mục handoff riêng của chủ dự án. Không tạo định danh người, gán nhân viên hay gửi cảnh báo ra ngoài. Giữ nguyên giới hạn của ShopMap, định vị vật lý và Fusion. Không có căn cứ để khẳng định hiệu quả kinh doanh hoặc mở pilot.

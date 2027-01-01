# SmartStore · Phân bổ lượt kiểm tra để báo hết hàng sớm hơn

**Ca 01/01/2027 · PUBLIC_RESEARCH_DATA · RESEARCH_ONLY · K = 10 mỗi cửa hàng mỗi ngày · Kỳ 3 ô giờ**

**Giữ P0 làm mặc định.** P2 giữ lượt theo điểm rủi ro tuần trước. Trong hai tuần hồi cứu, cách này giúp báo sớm thêm **3.012 đợt** và giảm **18.336 báo sai**. Đến tuần mới tháng 7/2025, P2 vẫn giảm **1.452 báo sai** nhưng chỉ thêm **10 đợt báo sớm**. Khoảng tin cậy cho báo sớm chứa 0. Trong 778 đợt bắt thêm ở tuần mới, 768 đợt chỉ cách dự báo một chỉ số giờ. Chưa đủ căn cứ thay đối chứng.

[Ứng dụng cục bộ](http://127.0.0.1:18779/app/?source=RESEARCH&allocation=v2#intelligence) · [Quy tắc đã đăng ký](protocol.md) · [Số liệu](metrics.json) · [Hiệu năng](performance.json) · [Kiểm tra](verification.json) · [Mã kiểm tra tệp](SHA256SUMS)

**Gợi ý cho người xem.** Nếu chỉ có vài phút, chọn cửa hàng 0 ngày 06/06/2024, SKU 500, ô 13–14h. Chuyển từ Phát lại sang Hậu kiểm rồi chọn **Nếu P2 ưu tiên báo sớm khi xếp SKU?** Cùng 10 lượt, P2 theo điểm gốc bắt được đợt này. Cách xếp mới dành lượt đó cho SKU 633 và báo sai. Đây cũng là lý do cần xem cả số đợt bắt thêm lẫn số đợt đánh mất.

## Xem ngay trên máy Windows đã chuẩn bị

Mở `Mo_SmartStore_v2.cmd` trong thư mục demo để khởi động trình duyệt. Hoặc chạy từ thư mục gốc của worktree v2 đã build. Các đường dẫn dưới đây dùng vị trí mặc định công khai của dự án.

```powershell
Set-Location 'D:\SmartStore_Worktrees\retail-alert-policy-v2'
$env:SMARTSTORE_POLICY_ROOT = 'D:\SmartStore_Runs\retail-alert-policy-v2\replay\study'
$env:SMARTSTORE_FRONTEND_PORT = '18779'
npm run retail:allocation:dev -- --open
```

Lệnh chỉ đọc các chỉ mục có sẵn, không huấn luyện. Máy chủ chỉ nghe tại `127.0.0.1` và tự đóng sau hai giờ. Nhấn Ctrl+C để dừng sớm hơn. Nếu điều hướng từ trang khác trả 403, sao chép liên kết rồi dán vào thanh địa chỉ. Giữ nguyên bảo vệ truy cập cục bộ. Có thể xem bản ghi Chrome bằng `SmartStore_KiemTra_v2.html` đặt cạnh `SmartStore_KiemTra_v2.mp4` ngoài Git. Video dài 119,24 giây, 20 chương, 1920 × 1080, 25 hình mỗi giây. Video v1 vẫn ở vị trí cũ.

1. Trong **Rủi ro hết hàng → Phân bổ lượt kiểm tra**, chọn cửa hàng, ngày, sản phẩm, ô giờ và hai chính sách. Dùng phát, tạm dừng, tua hoặc bước từng ô. Đường đứt biểu diễn lượt đã mở, đường liền biểu diễn lượt đã dùng. P3 chỉ biết lượng cấp thực hiện đến mốc đang phát.
2. Bấm một SKU trong các lượt đã cấp hoặc bảng xếp hạng để xem bán hàng chuẩn hóa, trạng thái, rủi ro, ngưỡng, thứ hạng và căn cứ. Bộ lọc nhóm hàng chỉ thu hẹp danh sách hiển thị. Toàn danh mục cửa hàng vẫn dùng chung 10 lượt.
3. Chuyển **Hậu kiểm → Xem tình huống**. Mở **Đợt hết hàng** để biết đợt nào được báo, **Lượt đã cấp** để kiểm tra từng cảnh báo và **Cả kỳ** để truy từ chênh lệch của cửa hàng về đúng SKU, ngày và ô giờ. **Sao chép mốc** giữ liên kết có checksum. Khi tải lại, bộ lọc và tốc độ trở về mặc định.
4. Mở **Vì sao mô hình cho điểm…** ở một dự báo đạt ngưỡng. Xem ba yếu tố quan trọng nhất, mức nền và mốc nguồn. Nếu SKU bị giữ lượt hoặc chặn trùng, bấm lượt liên quan rồi quay về bằng **Về SKU**. Video thứ hai `SmartStore_GiaiThich_v2.mp4` dài 84,32 giây, kèm trình xem HTML cùng tên và 15 chương. Hai bản ghi dùng Chrome thật ở hai mốc phát triển. Ảnh bên dưới bổ sung phần so sánh thứ tự vừa tích hợp sau khi quay.

![Phát lại ô 13–14h, cùng SKU 500 nhưng hai cách cấp lượt](desktop.webp)

### Ba tình huống từ cùng cửa hàng và cùng ngày

Các liên kết mở **Hậu kiểm**. Chuyển về **Phát lại** để kiểm tra hệ thống biết gì tại mốc đã chọn. Chọn bản ghi đầu tiên theo tuần, cửa hàng, ngày, ô bắt đầu đợt và SKU của từng loại trong d70 và d77. Cả ba đều thuộc cửa hàng 0, ngày 06/06/2024, ngưỡng 20%. Không chọn theo kết quả eval v1.

| Mở trực tiếp | Quyết định cuối ô | Nhãn sau đó |
|---|---|---|
| [P2 bắt được · SKU 500](http://127.0.0.1:18779/app/?source=RESEARCH&allocation=v2.0.500.2024-06-06.13.P0.P2.review.0a019a39453a83081c6c8171039c2f3f7b283312b9f246d3aeb4e22d206ed2a6#intelligence) | Ô 13–14h, rủi ro 48,77%. P2 cấp lượt 4. P0 đã dùng lượt 10 cho chính SKU này ở ô 11 và đang chặn trùng ở ô 13. | Hết ở ô 16. Dự báo P0 chỉ bao phủ ô 12–14 nên sai. P2 bao phủ 14–16 nên đúng sớm. |
| [P2 bỏ lỡ · SKU 578](http://127.0.0.1:18779/app/?source=RESEARCH&allocation=v2.0.578.2024-06-06.7.P0.P2.review.d00f3b5687608fc8efe674db144b6ef5d2349211ec581e225f9ffeaea86c4bda#intelligence) | Ô 07–08h, điểm 23,26%. P0 cấp lượt 2. P2 đã dùng hết một lượt đang mở và giữ các lượt khác. | Hết ở ô 08. P0 đúng sát giờ, P2 bỏ lỡ. |
| [Báo sát giờ · SKU 19](http://127.0.0.1:18779/app/?source=RESEARCH&allocation=v2.0.19.2024-06-06.17.P0.P2.review.6caaf49d08084739d47a2495c1ab408b3e8717248147e5be209e6df7e2eb3cb0#intelligence) | Ô 17–18h, điểm 44,78%. P2 cấp lượt 9. P0 đã hết lượt. | Hết ở ô 18. Đổi sang P3 rồi xem ô 15 để thấy một cảnh báo sớm hơn. |

Dùng `npm run retail:allocation:case -- --case saved`, thay `saved` bằng `lost` hoặc `near` để in liên kết phù hợp với chỉ mục đang chạy. Liên kết trên gắn với mô hình đã đo. Khi chỉ mục khác, CLI tạo liên kết mới. Muốn chỉ đọc phần đã biết mà không dùng tình huống chọn qua hậu kiểm, dùng `npm run retail:allocation:case -- --store 0 --product 500 --date 2024-06-06 --hour 13`.

## Câu hỏi, dữ liệu và cách chấm

Mục tiêu là chọn đúng SKU và thời điểm để thêm đợt được báo sớm mà không làm tăng số báo sai. So sánh chính **P2 trừ P0** đã khóa ở [ad9379b](../../../configs/research/retail-alert-policy-v2.json). P1 và P3 là đối chứng phụ. V1 giữ nguyên [kết quả cũ](../real_retail_intelligence_v1/overall_report.md). Các số 7,05 và 5,31 của hai nghiên cứu v1 thuộc các mẫu và ngưỡng khác nhau, không dùng để tính mức cải thiện v2.

- [Dingdong-Inc, FreshRetailNet-50K](https://huggingface.co/datasets/Dingdong-Inc/FreshRetailNet-50K/tree/c374e85975c82816c495acfa904cc55ab14a47d3), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Chỉ dùng train cho thí nghiệm v2, 90 ngày từ 28/03/2024, 898 cửa hàng, 865 SKU, 50.000 cặp. Năm tuần phát lại có 35 ngày, 31.430 ngày-cửa hàng và 19.436.546 dự báo hợp lệ. Mỗi cửa hàng giữ đủ SKU công bố. Những ngày này từng tham gia nghiên cứu v1, gồm d70 và d77 đã dùng chọn mô hình. `RETROSPECTIVE_ONLY`.
- [Dingdong-Inc, FreshRetailNet-LT](https://huggingface.co/datasets/Dingdong-Inc/FreshRetailNet-LT/tree/dcf724623c45d4b0029521297618eff1a95668ec), CC BY 4.0. Tệp train LT có cả thời gian cũ. Chỉ lấy lịch sử **09/06–13/07/2025**, rồi chấm **14–20/07/2025**. Giai đoạn sử dụng không trùng 50K. Chuyển tham số mô hình và giữ hai hệ mã cửa hàng, SKU tách biệt. Chưa xác minh các cửa hàng vật lý độc lập. [Đăng ký LT](../../../configs/research/retail-alert-policy-v2-lt.json) và [khóa trước khi chấm](lt_lock.json).
- Nhãn nguồn `0` là có hàng, `1` là hết. Không bán vẫn có thể còn hàng. Không suy số lượng tồn, doanh thu, lý do hết hay thời điểm nhập. Tổng kiểm tra [06,22) của LT khớp cả 7.869.549 dòng train và 70.000 dòng eval, không trùng khóa. Cả hai nguồn là dữ liệu công khai đã biến đổi thành điểm rủi ro và lịch cấp lượt.
- Ô h bắt đầu lúc h và thông tin chỉ khả dụng khi ô kết thúc. Chỉ dự báo lúc có hàng tại h = 06…18. Ghép với **lần đầu hết** ở h+1, h+2 hoặc h+3 cùng ngày. Chênh 1 là **sát**, chênh 2 hoặc 3 là **sớm** vì còn ít nhất một ô trọn ở giữa. Không quy đổi thành phút can thiệp. Một đợt là một chuỗi nhãn hết trong ngày. Gián đoạn ngắt chuỗi. `PENDING` và `INCOMPLETE` được tách khỏi báo sai.
- Trong từng tuần d, fit LightGBM trên [7,d−7), dùng tuần [d−7,d) để tính lịch theo từng cửa hàng và ngưỡng F1 chung, sau đó phát [d,d+7). Quét 0,01 đến 1 theo bước 0,01 và chọn ngưỡng cao hơn nếu hòa. Mọi nhãn huấn luyện khép lại trong ngày. Có 695 cửa hàng fit trên 2.048 cặp theo quy tắc lấy mẫu v1. Nhóm chọn ngưỡng có 69 cửa hàng, 3.978 cặp. Có 53 cửa hàng thuộc cả hai nhóm ở các giai đoạn khác nhau. Nhóm `store_id % 11 == 0` và `store_id % 13 != 3` có 76 cửa hàng không thuộc cả hai nhóm trên. Họ vẫn có lịch riêng từ tuần trước.
- P0 mở đủ 10 lượt từ đầu. P1 mở dần theo trần của 10 × i / 13. P2 cộng 1 vào tổng điểm đạt ngưỡng cùng giờ của bảy ngày trước, rồi lấy trần của 10 lần tỷ trọng lũy kế. P3 giữ lượt theo điểm lớn thứ 7r của các cực đại muộn hơn trong từng cặp ngày và SKU của tuần trước, r là lượt còn lại. Tính lại sau mỗi lần cấp. Thiếu bậc thì dùng ngưỡng tuần. Thiếu lịch sử thì trở về P1 với cờ lý do, kể cả khi P3 có dưới 10 cặp ngày và SKU đạt ngưỡng.
- Cùng điểm float32, cùng ngưỡng, xếp giảm dần rồi tăng mã SKU. Chỉ chặn sau khi cấp, xét lại từ h+3 hoặc sau quan sát hết rồi có lại. Không chuyển lượt qua đêm. Bỏ vì giữ lượt chỉ được tính nếu không có lần cấp sau đó bắt được đợt. Quy tắc quy mỗi đợt bị bỏ sót vào một nguyên nhân duy nhất được mô tả trong [protocol](protocol.md) và [bộ chấm](../../../packages/dataset_validation/allocation_events.py).

## Kết quả hồi cứu trên FreshRetailNet-50K

Hai tuần 06–19/06/2024 có **12.572 ngày-cửa hàng**, **7.813.756 mốc hợp lệ** và **314.509 đợt**. Trong đó 35.894 đợt đã hết ở ô mở cửa, 837 không có mốc dự báo hợp lệ, 241 xảy ra sau đợt đầu trong cửa sổ. Còn 277.537 đợt có thể báo đầu tiên. Không có việc thiếu nhãn hay đợt chưa phân loại. Giữ 15 ngày không cấp việc trong mẫu số của mỗi chính sách.

| Cách cấp | Ngày-CH | Việc | Sớm | Sát | Sai | Sai mỗi ngày | Precision | Recall đủ điều kiện | Recall mọi đợt | Bỏ vì hết lượt | Trùng | Ô hết lượt¹ |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| P0 | 12.572 | 121.757 | 21.431 | 14.842 | 85.484 | 6,800 | 29,79% | 13,07% | 11,53% | 153.341 | 0 | 11 |
| P1 | 12.572 | 121.701 | 22.807 | 26.128 | 72.766 | 5,788 | 40,21% | 17,63% | 15,56% | 21.665 | 0 | 17 |
| P2 | 12.572 | 121.302 | 24.443 | 29.711 | 67.148 | 5,341 | 44,64% | 19,51% | 17,22% | 19.519 | 0 | 17 |
| P3 | 12.572 | 119.812 | 25.929 | 31.681 | 62.202 | 4,948 | 48,08% | 20,76% | 18,32% | 20.575 | 0 | 18 |
| SILENT | 12.572 | 0 | 0 | 0 | 0 | 0,000 | — | 0,00% | 0,00% | — | 0 | — |

¹ Trung vị chỉ số ô dùng lượt cuối trong các ngày dùng đủ 10 lượt. Ô 11 kết thúc lúc 12h. Precision bằng số việc đúng chia số việc đã phát. Recall dùng số đợt riêng biệt được cảnh báo. Đối chứng im lặng `SILENT` không phát việc nào nên precision không xác định, không có báo sai và bỏ sót toàn bộ đợt. Tất cả các mức tính theo ngày dùng mẫu số ngày-cửa hàng.

| Cách cấp | Việc mỗi ngày | Sớm mỗi ngày | Dùng đủ K | Đủ K đến ô 12 | Ngày im lặng | Tỷ lệ im lặng | Bỏ đủ điều kiện | Dưới ngưỡng | Chặn trùng | Giữ lượt | Hết lượt |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| P0 | 9,685 | 1,705 | 91,98% | 6.821 | 15 | 0,12% | 241.264 | 87.304 | 619 | 0 | 153.341 |
| P1 | 9,680 | 1,814 | 91,58% | 0 | 15 | 0,12% | 228.602 | 87.304 | 1.545 | 118.088 | 21.665 |
| P2 | 9,649 | 1,944 | 89,59% | 0 | 15 | 0,12% | 223.383 | 87.304 | 1.988 | 114.572 | 19.519 |
| P3 | 9,530 | 2,062 | 83,18% | 2 | 15 | 0,12% | 219.927 | 87.304 | 1.734 | 110.314 | 20.575 |

**Cách đọc.** P2 phát ít hơn 455 việc nhưng bắt thêm 17.881 đợt. Trong 11.263 ngày-cửa hàng mà cả hai cùng dùng đủ 10 lượt, P2 vẫn tăng 3.094 sớm và giảm 17.938 sai. Đây là phân nhóm hậu kiểm. Không thể suy ra trước ngày nào cả hai sẽ dùng đủ lượt. Con số 19.519 bỏ vì hết lượt của P2 phải đọc cùng 114.572 bỏ vì giữ lượt.

| Trên cùng 277.537 đợt có thể báo | P2 báo | P2 bỏ |
|---|---:|---:|
| P0 báo | 17.942 | 18.331 |
| P0 bỏ | 36.212 | 205.052 |

Trong 17.942 đợt cả hai báo, 7.947 cùng sớm, 6.073 cùng sát, 345 chuyển sát thành sớm và 3.577 chuyển sớm thành sát. Trong các đợt chỉ một bên báo, P2 báo sớm 16.151 đợt và P0 báo sớm 9.907 đợt. Vậy P2 có 16.496 lần thêm sớm và 13.484 lần mất sớm, ròng **+3.012**. Có 13.205 lần mất sớm vì P2 giữ lượt ở đúng mốc P0 đã báo, 279 lần do chặn trùng.

Ở cùng cửa hàng, ngày, SKU và ô dự báo, hai bên cùng báo sai 25.925 lần. P2 tránh 59.559 lần sai cụ thể của P0 nhưng phát sinh 41.223 lần sai mới, ròng **−18.336**. [Đối chiếu 8.329 trang của 898 cửa hàng](review_changes.json) khớp thống kê Python. Trên dashboard có thể chọn cả hai chiều so sánh rồi bấm từng trường hợp để xem quyết định gốc.

![Hậu kiểm từng cơ hội báo sớm và báo sai](review.webp)

## Kiểm tra kỳ mới trên FreshRetailNet-LT

Đã khóa [mô hình chính d77 và lịch LT](lt_lock.json) ở commit `bb6d666` trước khi chấm một lần. SHA-256 của mô hình chính là `5cb0e8837856427c138e71db5e92890709c2cac76b905c780a02d31801e2fde2`. Không fit lại mô hình trên LT. Trong 10.870 cặp hiện diện ở cửa sổ lịch sử, 10.005 cặp đầy đủ được dùng tính lịch, kể cả 5 cặp không xuất hiện ở tuần sau. 865 cặp thiếu lịch sử không được tự điền. Nhóm chọn ngưỡng LT gồm 78 cửa hàng, 791 cặp và 60.496 mốc tuần trước. Ngưỡng chung 23%.

Phát toàn bộ 10.000 cặp, 982 cửa hàng, 287 SKU trong tuần 14–20/07/2025. Có **6.874 ngày-cửa hàng**, **780.756 mốc hợp lệ** và **36.545 đợt**. Loại khỏi mẫu số có thể báo 3.102 đợt đã hết lúc mở cửa, 217 không có mốc hợp lệ và 51 không phải đợt đầu. Không thiếu nhãn. Còn 33.175 đợt đủ điều kiện.

| Cách cấp | Ngày-CH | Việc | Sớm | Sát | Sai | Sai mỗi ngày | Precision | Recall đủ điều kiện | Recall mọi đợt | Bỏ vì hết lượt | Trùng | Ô hết lượt¹ |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| P0 | 6.874 | 44.095 | 9.245 | 5.116 | 29.734 | 4,326 | 32,57% | 43,29% | 39,30% | 5.264 | 0 | 15 |
| P1 | 6.874 | 43.970 | 9.182 | 5.640 | 29.148 | 4,240 | 33,71% | 44,68% | 40,56% | 1.083 | 0 | 17 |
| P2 | 6.874 | 43.421 | 9.255 | 5.884 | 28.282 | 4,114 | 34,87% | 45,63% | 41,43% | 858 | 0 | 17 |
| P3 | 6.874 | 43.041 | 9.268 | 5.912 | 27.861 | 4,053 | 35,27% | 45,76% | 41,54% | 713 | 0 | 17 |
| SILENT | 6.874 | 0 | 0 | 0 | 0 | 0,000 | — | 0,00% | 0,00% | — | 0 | — |

| Cách cấp | Việc mỗi ngày | Sớm mỗi ngày | Dùng đủ K | Đủ K đến ô 12 | Ngày im lặng | Tỷ lệ im lặng | Bỏ đủ điều kiện | Dưới ngưỡng | Chặn trùng | Giữ lượt | Hết lượt |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| P0 | 6,415 | 1,345 | 36,49% | 133 | 381 | 5,54% | 18.814 | 12.724 | 826 | 0 | 5.264 |
| P1 | 6,397 | 1,336 | 34,84% | 0 | 381 | 5,54% | 18.353 | 12.724 | 883 | 3.663 | 1.083 |
| P2 | 6,317 | 1,346 | 30,93% | 0 | 381 | 5,54% | 18.036 | 12.724 | 961 | 3.493 | 858 |
| P3 | 6,261 | 1,348 | 27,00% | 0 | 381 | 5,54% | 17.995 | 12.724 | 920 | 3.638 | 713 |

- Cả hai báo 12.535 đợt, chỉ P2 báo 2.604, chỉ P0 báo 1.826, cả hai bỏ 16.210. Có 194 đợt chuyển sát thành sớm và 830 chuyển sớm thành sát. P2 phát ít hơn 674 việc và bắt thêm 778 đợt. Giảm báo sai gồm cả hai tác động.
- 574 cửa hàng có danh mục ổn định giữa lịch sử và tuần kiểm tra. Trên 4.018 ngày-cửa hàng đó, P2 **giảm 58 sớm** và giảm 462 sai. Chênh lệch sớm/ngày là −0,01444 [−0,02962 đến 0,00075]. Nhóm 408 cửa hàng thay đổi danh mục tăng 68 sớm và giảm 990 sai. Đây là kiểm tra độ nhạy sau khi biết thành phần tuần, không dùng để chọn việc.
- 978/982 cửa hàng LT có tối đa 40 SKU công bố, trong đó 592 có tối đa 10 SKU. Ở 4.144 ngày-cửa hàng có tối đa 10 SKU, P2 giảm 45 sớm và 287 sai. Ở 2.126 ngày-cửa hàng cả hai dùng hết 10 lượt, P2 tăng 122 sớm và giảm 916 sai. Khác biệt về danh mục, thang doanh số chuẩn hóa và tỷ lệ dùng hết lượt hạn chế khả năng chuyển kết quả giữa hai nguồn.
- Có 212 cửa hàng tăng sớm và 231 giảm sớm. LT 756 thêm 10 sớm, giảm 12 sai. LT 951 giảm 8 sớm, tăng 7 sai. Các mã này chỉ có nghĩa trong LT.

## Chênh lệch ghép cặp và mức bất định

Mỗi lần lấy mẫu chọn lại cả cụm cửa hàng cùng mọi ngày, dùng chính các chỉ số đó cho mọi chính sách. Dùng 2.000 lần, seed 23017, khoảng phân vị 95%. Các khoảng đo biến động giữa cửa hàng trong những tuần đã quan sát. Chúng không bao quát biến động của một tuần tương lai. Mỗi tuần 50K gồm 6.286 ngày-cửa hàng. Ba tuần đầu dùng phát triển, hai tuần d70 và d77 đối chiếu hồi cứu. Dòng LT là tuần mới riêng.

| Ngày bắt đầu | d | Ngưỡng | Mốc hợp lệ | Δ sớm | Δ sớm mỗi ngày [95%] | Δ sai | Δ sai mỗi ngày [95%] |
|---|---:|---:|---:|---:|---:|---:|---:|
| 2024-05-02 | 35 | 22% | 3.738.065 | +1.494 | +0,2377 [0,2020 đến 0,2779] | −8.330 | −1,3252 [−1,3837 đến −1,2733] |
| 2024-05-09 | 42 | 20% | 3.902.843 | +2.370 | +0,3770 [0,3395 đến 0,4174] | −9.080 | −1,4445 [−1,5038 đến −1,3840] |
| 2024-05-16 | 49 | 19% | 3.981.882 | +2.632 | +0,4187 [0,3807 đến 0,4585] | −10.325 | −1,6425 [−1,7055 đến −1,5825] |
| 2024-06-06 | 70 | 20% | 3.943.834 | +1.067 | +0,1697 [0,1335 đến 0,2044] | −8.036 | −1,2784 [−1,3349 đến −1,2205] |
| 2024-06-13 | 77 | 19% | 3.869.922 | +1.945 | +0,3094 [0,2700 đến 0,3471] | −10.300 | −1,6386 [−1,6990 đến −1,5765] |
| 2025-07-14 | lt | 23% | 780.756 | +10 | +0,0015 [−0,0159 đến 0,0183] | −1.452 | −0,2112 [−0,2341 đến −0,1885] |

**Hai tuần hồi cứu gộp, 898 cụm**

| Chênh lệch | Δ sớm | Δ sớm mỗi ngày [95%] | Δ sai | Δ sai mỗi ngày [95%] |
|---|---:|---:|---:|---:|
| P1-P0 | +1.376 | +0,10945 [0,08924 đến 0,13005] | −12.718 | −1,01161 [−1,05306 đến −0,97072] |
| P2-P0 | +3.012 | +0,23958 [0,21126 đến 0,26710] | −18.336 | −1,45848 [−1,51273 đến −1,40542] |
| P3-P0 | +4.498 | +0,35778 [0,32636 đến 0,38777] | −23.282 | −1,85189 [−1,91404 đến −1,78976] |
| P0_EARLY-P0 | +215 | +0,01710 [0,01273 đến 0,02171] | −66 | −0,00525 [−0,01034 đến −0,00008] |
| P2_EARLY-P2 | +926 | +0,07366 [0,05854 đến 0,08813] | +569 | +0,04526 [0,03134 đến 0,05870] |

**Tuần LT, 982 cụm**

| Chênh lệch | Δ sớm | Δ sớm mỗi ngày [95%] | Δ sai | Δ sai mỗi ngày [95%] |
|---|---:|---:|---:|---:|
| P1-P0 | −63 | −0,00916 [−0,02080 đến 0,00233] | −586 | −0,08525 [−0,10111 đến −0,06983] |
| P2-P0 | +10 | +0,00145 [−0,01586 đến 0,01833] | −1.452 | −0,21123 [−0,23407 đến −0,18853] |
| P3-P0 | +23 | +0,00335 [−0,01295 đến 0,01848] | −1.873 | −0,27248 [−0,30230 đến −0,24484] |

Để đạt tiêu chí, cận dưới của chênh lệch đúng sớm/ngày phải lớn hơn 0 và cận trên báo sai/ngày phải không dương, đồng thời không vượt K, không trùng, khớp kiểm chéo và không rò rỉ trong các phép thử. P2 đạt **CANDIDATE_RETROSPECTIVE** trên 50K. Kỳ **TEMPORAL_TRANSFER** trên LT chưa đạt. P3 có số báo sớm cao nhất và số báo sai thấp nhất trong bốn cách trên cả hai mẫu. Đây là so sánh phụ, khoảng sớm của P3 trên LT cũng chứa 0. Giữ nguyên so sánh chính.

## Khi nào giữ lượt có lợi và khi nào làm mất cơ hội?

### Từ dự báo đầu tiên đến cả hai tuần

Đối chiếu đầu tiên dùng lại `selectWork` với cùng điểm thật ở cửa hàng 3, ngày thứ 56 (23/05/2024), ngưỡng 21%. Tại ô 08, P0 và P1 cấp SKU 468 và 201. P2 đã dùng hết một lượt đang mở nên chưa cấp. Sang ô 09, P0 chọn 655, 728, 599. P1 chọn 655. P2 chọn 468 vì mã này chưa bị chặn và giờ có điểm cao nhất. Hết ô 09, ba bên đã dùng lần lượt 6, 4 và 2 lượt. Hai tuần d56 và d63 [tái lập đúng v1](verification.json) chỉ dùng cho kiểm tra tương thích.

**Chênh lệch P2 trừ P0 theo ô phát cảnh báo, 06–19/06/2024**

| Ô phát | Δ việc | Δ sớm | Δ sát | Δ sai |
|---|---:|---:|---:|---:|
| 06–12 | −56.473 | −9.440 | −3.633 | −43.400 |
| 13–18 | +56.018 | +12.452 | +18.502 | +25.064 |

P0 dùng hết 10 lượt đến hết ô 12 ở 6.821 ngày-cửa hàng. P2 chuyển một phần lớn lượt sang buổi chiều. Riêng ô 08, P2 tránh 16.277 báo sai nhưng mất 4.574 báo sớm. Riêng ô 16, P2 thêm 3.118 sớm cùng 7.988 sai. Kết quả cả ngày phụ thuộc vào việc hai phần này bù cho nhau đến đâu.

![So sánh cả 13 mốc trên cùng tập cửa hàng](hourly.webp)

### Chênh lệch theo cửa hàng và SKU

| Nhóm hồi cứu | Cửa hàng | Ngày-CH | Δ việc | Δ sớm | Δ sát | Δ sai |
|---|---:|---:|---:|---:|---:|---:|
| Đến 40 SKU | 350 | 4.900 | −440 | +655 | +2.818 | −3.913 |
| 41–70 SKU | 275 | 3.850 | −15 | +1.333 | +5.199 | −6.547 |
| Trên 70 SKU | 273 | 3.822 | 0 | +1.024 | +6.852 | −7.876 |
| Không fit và không chọn ngưỡng, theo quy tắc chia 11 | 76 | 1.064 | −40 | +317 | +1.207 | −1.564 |
| Lịch sử ít hơn 13 tín hiệu trong tuần | 1 | 7 | 0 | 0 | 0 | 0 |

Các nhóm có thể chồng lấn. Nhóm 76 cửa hàng ngoài cả hai tập tăng +0,2979 [0,2067 đến 0,3938] sớm/ngày và thay đổi −1,4699 [−1,6429 đến −1,3026] sai/ngày. Chỉ một cửa hàng có tuần lịch sử thưa trong hai tuần hồi cứu, không đủ để suy rộng. LT có 39 cửa hàng lịch sử thưa, không đổi số sớm hoặc sai.

602 cửa hàng tăng sớm mà không tăng sai. 231 cửa hàng giảm sớm, 8 cửa hàng vừa giảm sớm vừa tăng sai. **Cửa hàng 580** tăng 25 sớm và giảm 46 sai. **Cửa hàng 65** thêm 6 nhưng mất 12 sớm, tránh 44 nhưng thêm 51 sai. Ròng giảm 6 sớm và tăng 7 sai. Mở **Cửa hàng 65 → 06/06/2024 → Hậu kiểm → Cả kỳ → Mất báo sớm**.

- SKU 50 được P0 báo ở ô 14. P2 giữ đến ô 16, chỉ còn cách nhãn hết ở ô 17 một chỉ số.
- SKU 317 được P0 báo ở ô 16, P2 giữ lượt rồi bỏ lỡ nhãn hết ở ô 18.
- SKU 73 là ví dụ báo sai. P2 báo ở ô 16, chỉ chấm 17–19. Nhãn hết xuất hiện ở 21 không thay đổi kết luận.

<img src="mobile.webp" alt="Cửa hàng 65 trên khung 390 px. Chọn một đợt mất báo sớm để xem mốc gốc." width="300"/>

**Các lát cắt theo nhãn có sẵn của nhà phát hành** được tính sau khi phân bổ toàn danh mục. Các hàng cùng loại tạo một phân hoạch, không cộng hai loại cờ với nhau. Tổng hợp đủ 233 nhóm hàng ở tệp có checksum `retrospective-slices.json` ngoài Git. Dưới đây là bốn nhóm có mẫu số đợt đủ điều kiện lớn nhất.

| Lát cắt | Δ việc | Δ sớm | Δ sát | Δ sai |
|---|---:|---:|---:|---:|
| Cờ hoạt động 0 | +1.483 | +2.496 | +8.831 | −9.844 |
| Cờ hoạt động 1 | −1.938 | +516 | +6.038 | −8.492 |
| Không giảm giá | +66 | +1.241 | +6.082 | −7.257 |
| Hệ số giảm giá dưới 1 | −521 | +1.771 | +8.787 | −11.079 |
| Nhóm 60 · 21.208 đợt | +4.155 | +1.704 | +1.880 | +571 |
| Nhóm 81 · 12.293 đợt | −267 | +134 | +416 | −817 |
| Nhóm 113 · 10.276 đợt | −966 | −57 | +24 | −933 |
| Nhóm 103 · 10.219 đợt | +635 | +201 | +865 | −431 |

Ví dụ nhóm 60 thêm 1.704 sớm nhưng cũng thêm 571 sai. Kết luận toàn bộ cửa hàng không áp dụng đồng đều cho từng nhóm hàng. Cờ hoạt động và hệ số giảm giá chỉ dùng mô tả nhóm, không chứng minh khuyến mãi gây hết hàng.

## Khi nào thiếu lượt và khi nào cần đổi thứ tự?

**EXPLORATORY_RETROSPECTIVE_ONLY.** Các phân tích bổ sung dưới đây dùng các bản ghi đã khóa của 50K train. Câu hỏi từng phân tích được ghi trước khi tính bảng tương ứng, sau khi đã biết kết quả chính. Không chấm lại LT, không chọn lại lịch hay ngưỡng.

### Trước khi mở cửa sổ dự báo

Đếm mỗi SKU tối đa một lần mỗi ngày nếu đã có điểm đạt ngưỡng trong tuần trước. Chia tổng cho 7. Đây là thông tin có thể biết trước khi phát lượt. [Phân nhóm theo lịch sử](prior_load.json) tính lại mỗi tuần. Có 93 cửa hàng đổi nhóm, vì vậy không cộng số cửa hàng giữa các hàng.

| SKU đạt ngưỡng mỗi ngày tuần trước | Cửa hàng | Ngày-CH | P0 dùng đủ lượt | Δ sớm/ngày P2−P0 [95%] | Δ sai/ngày P2−P0 [95%] |
|---|---:|---:|---:|---:|---:|
| Tối đa 10 | 169 | 2.065 | 57,92% | +0,042 [0,004 đến 0,081] | −0,459 [−0,512 đến −0,407] |
| Trên 10 đến 20 | 275 | 3.199 | 95,78% | +0,198 [0,148 đến 0,246] | −1,061 [−1,125 đến −0,995] |
| Trên 20 | 547 | 7.308 | 99,95% | +0,313 [0,274 đến 0,354] | −1,915 [−1,965 đến −1,864] |

Mức tăng báo sớm của nhóm cao hơn nhóm thấp 0,271 đợt/ngày-cửa hàng [0,217 đến 0,326]. Chênh lệch mức thay đổi báo sai là −1,456 [−1,527 đến −1,383]. Đây là liên hệ với số tín hiệu trong lịch sử. Các cửa hàng khác nhau cả về danh mục và nhu cầu. [Ảnh phân nhóm](load.webp)

### Cơ hội báo sớm trong một ngày

[Đối chiếu mốc sớm](timing.json) cho thấy trong 277.537 đợt đủ điều kiện có 135.858 đợt từng đạt ngưỡng với ít nhất một ô trọn ở giữa. Trong 29.711 đợt P2 báo sát giờ, 1.074 không có cửa sổ sớm, 8.173 chưa đạt ngưỡng ở mốc sớm, 3.048 bị chặn trùng và 17.416 bị giữ lượt. Chỉ tính một nguyên nhân ở mốc sớm theo [thứ tự đã quy định](../../../configs/research/retail-alert-policy-v2-timing.json). Không đánh đồng với nguyên nhân bỏ sót trong cả ba ô. [Xem trên dashboard](opportunities.webp)

Ngay cả nếu biết trước nhãn, [giới hạn 10 lượt](capacity.json) chỉ cho phép bao phủ tối đa 89.479 đợt sớm. 5.122 ngày-cửa hàng có hơn 10 cơ hội, 362 ngày-cửa hàng không có cơ hội nào. Khi xét thêm thời điểm mở lượt, trần P1 là 88.533 và trần P2 là 85.986. Riêng lịch P2 làm trần giảm thêm 3.493 đợt trên 2.271 ngày-cửa hàng. Phép tính dùng hạn cuối của từng cơ hội và bỏ qua xếp hạng, chặn trùng, cấp tự động và bất định. Không thể lấy trần trừ số đã báo để dự đoán số sẽ cứu được. [Biểu đồ giới hạn trong ngày](capacity.webp)

Trong 67.148 báo sai của P2, 1.609 phát ở ô 18 nên không có nhãn thứ tư trong khung nghiên cứu. Với 65.539 lượt còn lại, 7.985 lần hết ngay ở ô +4, 16.931 ở các ô muộn hơn và 40.623 không hết đến cuối khung. Tất cả vẫn là báo sai theo kỳ ba ô. [Xem các lần hết sau kỳ dự báo](later.webp)

### Những SKU cùng tranh một lượt

[Bảng cùng ô](contention.json) đếm ở lần cuối P2 giữ lượt tại mốc đủ sớm. Có 38.559 đợt báo sát hoặc bị bỏ sót trùng ô với ít nhất một báo sai. Chỉ có thể ghép 20.316 cặp nếu mỗi đợt và mỗi báo sai trong ô chỉ được dùng một lần. Thay thứ tự còn làm thay đổi chặn trùng và ngân sách ở các ô sau.

[SKU 19 ở ô 16–17h](http://127.0.0.1:18779/app/?source=RESEARCH&allocation=v2.0.19.2024-06-06.16.P0.P2.replay.8c8944e9ef32a97011ff68587cf593e3627344395a8792f4ab87d807fce5c04e#intelligence) có điểm 22,8%. P2 đã cấp lượt 7 và 8 cho SKU 300 và 190. Bấm **Xem 2 lượt đã cấp cùng ô** để thấy hai điểm cao hơn. Chuyển sang Hậu kiểm mới biết cả hai báo sai. SKU 19 lên từ hạng 10 đến hạng 8 khi đổi cách xếp, vẫn chưa được cấp ở ô 16.

<img src="peers.webp" alt="Hậu kiểm hai lượt cạnh tranh với SKU 19" width="310"/>

## Thử mô hình phụ nhắm riêng báo sớm

Giữ tập ứng viên, ngưỡng, lịch, định nghĩa đúng trong 3 ô và K bằng nhau. Huấn luyện thêm LightGBM cho lần hết đầu tiên ở +2 hoặc +3. Hiệu chỉnh logistic trên điểm ngoài thời gian fit của tuần trước. `EARLY` chỉ đổi thứ tự trong giờ bằng trung bình điểm gốc và xác suất sớm đã hiệu chỉnh. So sánh dưới đây dùng **cùng nhãn sớm** cho cả ba loại điểm.

| d | Điểm | Mốc | Nhãn sớm | AP | Brier | ECE 10 nhóm |
|---|---:|---:|---:|---:|---:|---:|
| 70 | Điểm 3 ô | 3.943.834 | 237.694 | 0,14803 | 0,05882 | 0,03629 |
| 70 | Điểm sớm đã hiệu chỉnh | 3.943.834 | 237.694 | 0,16733 | 0,05350 | 0,00470 |
| 70 | Điểm xếp hạng trung bình | 3.943.834 | 237.694 | 0,15775 | 0,05503 | 0,02049 |
| 77 | Điểm 3 ô | 3.869.922 | 283.711 | 0,17940 | 0,06724 | 0,02442 |
| 77 | Điểm sớm đã hiệu chỉnh | 3.869.922 | 283.711 | 0,20359 | 0,06336 | 0,01270 |
| 77 | Điểm xếp hạng trung bình | 3.869.922 | 283.711 | 0,19006 | 0,06391 | 0,00591 |

AP cao hơn nghĩa là xếp hạng dương tính tốt hơn. Brier và sai số hiệu chỉnh ECE thấp hơn là tốt hơn. Điểm gốc tối ưu nhãn rộng hơn nên không kỳ vọng hiệu chỉnh đúng cho nhãn sớm. Với nhãn ba ô gốc, AP của mô hình chính là 0,31332 và 0,37961.

| Thứ tự | Việc | Sớm | Sớm mỗi ngày | Sát | Sai | Sai mỗi ngày | Bỏ đủ điều kiện |
|---|---:|---:|---:|---:|---:|---:|---:|
| P0 | 121.757 | 21.431 | 1,705 | 14.842 | 85.484 | 6,800 | 241.264 |
| P0_EARLY | 121.757 | 21.646 | 1,722 | 14.693 | 85.418 | 6,794 | 241.198 |
| P2 | 121.302 | 24.443 | 1,944 | 29.711 | 67.148 | 5,341 | 223.383 |
| P2_EARLY | 121.280 | 25.369 | 2,018 | 28.194 | 67.717 | 5,386 | 223.974 |

Dưới P2, đổi thứ tự giúp thêm 926 sớm nhưng giảm 1.517 sát, tăng 569 sai và bỏ thêm 591 đợt đủ điều kiện. Dưới P0, thay đổi nhỏ hơn, thêm 215 sớm và giảm 66 sai. Đây là nhánh phụ hồi cứu, chưa được chấm ở kỳ mới. Không thay LightGBM chính hoặc dùng LT chọn lại trọng số.

### Đối chiếu toàn ngày sau khi đổi cách xếp

[Đối chiếu P2_EARLY](order.json) dùng lại cả hai thứ tự từ đầu ngày, cùng 13 mốc và toàn danh mục. Trên 12.572 ngày-cửa hàng, 8.614 ngày thay đổi ít nhất một cặp SKU và giờ được chọn. Có 1.198 ngày đồng thời thêm sớm và bớt sai, 1.044 ngày đồng thời mất sớm và thêm sai. 10.330 ngày còn lại gồm cả hòa hoặc đánh đổi. Có 4.428 lần thêm sớm, 3.502 lần mất sớm, 12.117 lần tránh báo sai và 12.686 lần báo sai mới.

| Cùng 277.537 đợt đủ điều kiện | Cách mới sớm | Cách mới sát | Cách mới bỏ |
|---|---:|---:|---:|
| P2 gốc sớm | 20.941 | 1.300 | 2.202 |
| P2 gốc sát | 1.700 | 23.700 | 4.311 |
| P2 gốc bỏ | 2.728 | 3.194 | 217.461 |

Riêng 7.056 đợt báo sát từng bị giữ ở ô có báo sai, cách mới báo sớm 761 đợt, trong đó 604 ngay ở mốc giữ đã chọn. Vẫn còn 5.155 sát và 1.140 bỏ sót. Trong 31.503 đợt bị bỏ ở nhóm cùng điều kiện, cách mới báo sớm 1.185 đợt, báo sát 899 và bỏ 29.419. Đây là hai lát cắt hậu kiểm, không dùng để chọn SKU trước giờ.

Hai liên kết dưới đây mở lượt khác nhau đầu tiên theo giờ rồi SKU của ngày đầu thỏa từng điều kiện, xét tuần rồi cửa hàng rồi ngày theo [quy tắc](../../../configs/research/retail-alert-policy-v2-order.json). Bấm **Nếu P2 ưu tiên báo sớm khi xếp SKU?**. Ngưỡng chỉ xét điểm gốc, điểm kết hợp chỉ quyết định thứ tự.

- [Ngày tốt hơn, 08/06, ô 11, SKU 631](http://127.0.0.1:18779/app/?source=RESEARCH&allocation=v2.0.631.2024-06-08.11.P0.P2.review.49314a303e7759d559b7d63de608d0e16b49701fee8ad43c7c83c0c18657c058#intelligence). P2 đổi từ SKU 638 sang 631, cả hai đều sai. Khác biệt có ích nằm ở ô 13, khi chọn 166 thay cho 38. Cả ngày tăng từ 1 lên 2 sớm và giảm từ 7 xuống 6 sai.
- [Ngày xấu đi, 06/06, ô 09, SKU 104](http://127.0.0.1:18779/app/?source=RESEARCH&allocation=v2.0.104.2024-06-06.9.P0.P2.review.52904ef14823c2306ebc11d9b995f72ab5764fd2b0515d9a01d9ef3de6a7065f#intelligence). Cả hai lựa chọn ở ô 09 đều sai. Ô 13 đổi từ SKU 500 báo sớm sang 633 báo sai. Cả ngày giảm từ 2 xuống 1 sớm và tăng từ 7 lên 8 sai. [Ảnh khung điện thoại](order_loss.webp)

![Hai cách xếp dưới cùng một lịch, cửa hàng 0 ngày 08/06](order.webp)

## Tích hợp sản phẩm

```mermaid
flowchart LR
  A[Parquet công khai] --> B[Kiểm revision và SHA]
  B --> C[Fit tiền tố và tính điểm theo ô]
  C --> D[SQLite tuần đã xác minh]
  D --> E[selectHour dùng chung với selectWork]
  E --> F[State Engine và bằng chứng thời điểm cấp]
  F --> G[Decision → Alert → Work chỉ nghiên cứu]
  G --> H[API chỉ đọc và Phát lại]
  E --> I[Đối chiếu độc lập bằng Python]
  D --> I
  I --> J[Hậu kiểm đợt và ngân sách]
  G --> J
  E --> K[Checkpoint từng giờ]
  D --> L[TreeSHAP theo dự báo đạt ngưỡng]
  L --> H
  E --> M[Xếp theo điểm gốc và theo mô hình phụ]
  M --> J
```

- **Luồng quan sát.** Giữ reducer thời gian, `rank`, quy tắc chặn trùng và liên kết decision → alert → work của v1. `selectWork` và phát lại mới gọi cùng `selectHour`. Điểm train đi vào [bộ đọc riêng](../../../packages/retail_dashboard/allocation_index.mjs), không đi qua `openRiskStudy` hoặc `dayPrefix` chỉ dành cho eval v1. Máy chủ trả điểm và lịch đã biết vào cuối ô, mã lý do, lượt trước và sau, phiên bản cùng liên kết bằng chứng. Hàng đợi không thực thi.
- **Giới hạn.** Một lần xét chỉ nhận một ô của cửa hàng, sắp xếp tối đa S SKU trong O(S log S). Kiểm tra lịch từ 7 ngày trước. P3 giữ bảng 13 × 10 sau khi tổng hợp các cực đại, không nhìn số ứng viên tương lai. Trạng thái ngày có tối đa 13 mốc và 10 việc. Không nâng giới hạn quan sát của State Engine.
- **API.** Dưới `/retail/intelligence/`, `allocation-catalog.json` và `allocation.json` phục vụ danh mục và phát lại. `allocation-explanation.json` giải thích đúng SKU, ô giờ và mô hình theo yêu cầu. `allocation-episodes.json`, `allocation-changes.json`, `allocation-stores.json`, `allocation-findings.json` và `allocation-order.json` yêu cầu `view=review`. Chỉ cho phép tham số đã khai báo. Tối đa 20 dòng mỗi trang kết quả, 128 KiB mỗi phản hồi, 48 phản hồi lưu tạm, 8 kết quả thay đổi và tối đa 3 chỉ mục tuần mở cùng lúc. Yêu cầu cũ bị hủy khi đổi lựa chọn. Sai phiên bản yêu cầu trả 409, chỉ mục chưa sẵn sàng trả 503. Không nhận đường dẫn từ client.
- **Căn cứ của điểm.** TreeSHAP của LightGBM đã được tính trên toàn bộ 2.834.126 mốc đạt ngưỡng trước khi xét lượt. Ba thành phần lớn nhất theo trị tuyệt đối, mức nền và phần còn lại được lưu ở thang log-odds. Sai lệch tối đa sau khi dựng lại xác suất là 8,47 × 10⁻⁸. Yếu tố có đóng góp lớn nhất là mức bán tích lũy so với thông lệ tại 2.208.047 mốc. Đây là cách mô hình tính điểm, không xác định nguyên nhân thiếu hàng. [Ảnh giải thích](factors.webp)
- **Làm tròn.** Nếu chỉ hiện một chữ số thập phân, 10.081 điểm dưới và 10.012 điểm trên ngưỡng sẽ trông như bằng ngưỡng. Có 223 mốc lịch sử mà phần trăm làm tròn gợi sai số lượt được mở. Giao diện tăng số chữ số khi cần hoặc diễn đạt mức trên hoặc dưới ranh giới. Quy tắc so sánh float32 và quyết định gốc được giữ nguyên. Xem `roundedLabels` trong [bằng chứng](verification.json).
- **Phục hồi.** [Cursor](../../../packages/retail_dashboard/allocation_cursor.mjs) lưu tại SQLite riêng dùng WAL, giới hạn 32 MiB. Ghi sau từng ô kèm phiên bản, danh tính nghiên cứu của phiên, con trỏ, lượt còn lại, thời gian chặn, mã công việc và checksum. Khôi phục đọc lại tối đa 13 ô đã biết. Từ chối phiên có lịch, mô hình, dữ liệu, giao thức hoặc lịch sử không khớp. Thử mất luồng dự báo có chủ đích chỉ trên bản phát lại. Khung lặp hoặc đến trễ không được phát thêm việc.
- **Giới hạn màn hình.** Có thể phát theo SKU trên 35 ngày train 50K. LT chỉ hiển thị tổng hợp hậu kiểm riêng. V2 chỉ mở K=10. K=5 và K=20 chưa kiểm chứng cho v2. Giữ nguyên chế độ và liên kết v1.

## Hiệu năng trên Windows

[Phép đo](performance.json) tại `ab6dcf5`, Ryzen 5 6600H, 12 luồng logic, RAM 16,31 GB, Node 24.16.0, SQLite 3.53.0. P2 ở tuần d35 với 898 cửa hàng, 6.286 ngày-cửa hàng và 4.550.000 ô SKU đã có điểm hoặc cờ không dự báo. Một lượt quét có kiểm khôi phục tiền tố đạt **1.478.395 ô/giây** trong 3,078 giây. Không bao gồm đọc Parquet, fit, suy luận LightGBM hay thời gian người xem. Không so trực tiếp với phép đo reducer v1.

| Tác vụ | N | P50 ms | P95 ms | P99 ms |
|---|---:|---:|---:|---:|
| Xét một giờ của một cửa hàng | 81.718 | 0,0086 | 0,0233 | 0,0336 |
| Tạo checkpoint trong bộ nhớ | 6.286 | 0,0251 | 0,0390 | 0,0540 |
| Khôi phục và xác minh tiền tố | 6.286 | 0,1269 | 0,2431 | 0,3617 |
| Ghi bền đến ô 12 | 160 | 14,660 | 17,135 | 20,225 |
| Đọc lại rồi đi tiếp đến ô 18 | 160 | 14,567 | 17,217 | 18,631 |
| HTTP phát lại, vị trí khác nhau | 160 | 2,689 | 4,877 | 6,412 |
| HTTP có sẵn trong bộ nhớ đệm | 160 | 0,619 | 0,874 | 1,727 |
| HTTP hậu kiểm tại một mốc | 160 | 2,576 | 5,393 | 6,364 |
| Hậu kiểm thay đổi cả kỳ của cửa hàng, sau lần đầu | 897 | 7,861 | 15,768 | 20,884 |
| Trang tiếp theo của thay đổi cả kỳ | 7.431 | 0,032 | 0,057 | 0,075 |

- HTTP mở lạnh một lần 131,48 ms. Toàn bộ phép đo Node gồm đọc chỉ mục, quét, lưu, khôi phục và HTTP mất 13,214 giây, CPU 7,421 giây, RSS đỉnh của tiến trình 337.547.264 byte. Tác vụ dự báo tuần d77 lấy mẫu tổng RSS cây tiến trình cao nhất 708.304.896 byte. Mức này phụ thuộc nhịp lấy mẫu và có thể đếm trùng trang chia sẻ.
- Cùng dữ liệu d35, chuyển trang SQLite từ 4 KiB lên 16 KiB giảm từ 259.833.856 xuống 132.169.728 byte. Qua bốn vòng đọc 898 cửa hàng, P95 mỗi lần đọc từ 0,8221 xuống 0,4070 ms. Checksum vector giữ nguyên.
- 160 phiên ghi rồi tiếp tục, cùng checksum công việc, giảm từ 9,798 giây xuống 4,940 giây sau khi tái sử dụng bằng chứng và ghi WAL. Bản kiểm tiền tố đầy đủ đo 4,739 giây. Chi phí bổ sung hiện rõ ở khôi phục trong RAM. P50 từ 0,0577 lên 0,1269 ms và tốc độ quét từ 1.756.442 xuống 1.478.395 ô/giây. Giữ kiểm tra để từ chối lịch sử bị sửa. Đây là các lượt đo đơn trên máy cục bộ.
- Lần đo sau ở `0ea457f` trên cùng 4.550.000 ô đạt **1.490.917 ô/giây**, RSS đỉnh khi quét 312.102.912 byte, thời gian CPU 2,704 giây. HTTP phát lại 160 mốc có P50/P95/P99 lần lượt 3,025/5,236/10,211 ms. Cùng checksum lựa chọn, chênh lệch nhỏ giữa hai lần chạy không đủ kết luận đã tăng tốc.
- HTTP giải thích tại `38287c2` có P50/P95/P99 là 0,574/0,953/1,500 ms. HTTP so sánh thứ tự tại `a5c0fc5` là 0,928/2,157/3,035 ms, kích thước lớn nhất 5.781 byte. Khi truy vấn lại đúng mốc, P50/P95/P99 là 0,481/0,714/1,283 ms cho thứ tự. Mỗi phép đo có 32 mốc khác nhau mỗi tuần, tổng 160 mốc, sau khi đã mở vị trí tương ứng trên localhost. Loại lần đầu mỗi tuần và ghi nó riêng.
- Chrome 126 trên Windows tại `fae584b`. Với khung 1440 px, P50/P95 đổi cửa hàng là 38,40/50,03 ms và đổi giờ 37,80/39,52 ms. Khung 390 px lần lượt 37,25/51,88 và 37,30/39,53 ms. Mỗi cỡ có 6 lần mở ngữ cảnh mới, 36 lần chuyển cửa hàng, 39 lần đổi giờ và 39 lần quay lại. Đo đến lúc vị trí khớp và biểu đồ hiển thị qua hai khung vẽ. Khung hẹp là mô phỏng kích thước trên desktop.
- Tổng thư mục nghiên cứu v2 tại lúc bàn giao là **1.141.093.300 byte** với 176 tệp, trong đó SQLite chiếm 850.358.272 byte. Năm chỉ mục giải thích chiếm 163.790.848 byte trong tổng này. Thư mục so sánh chỉ mục cũ riêng 260.194.089 byte. Hai tệp Parquet LT 317.408.002 byte. Dữ liệu 50K dùng lại. Không thay trần 40.000.000.000 byte hoặc cách tính dung lượng. Các con số này không bao gồm môi trường cài đặt, cảnh quay tạm hoặc nhật ký.

## Các bước tái lập

Dùng Node 24.16.0 x64, Python 3.12.10, [khóa thư viện](../../../requirements/retail-intelligence.lock.txt) với LightGBM 4.6.0, NumPy 2.2.6, PyArrow 20.0.0, SciPy 1.15.3, scikit-learn 1.7.2. Dùng hai lockfile npm hiện có. Chỉ cài khi chuẩn bị checkout mới. Các lệnh nghiên cứu sau tách riêng với lệnh mở màn hình ở đầu báo cáo.

```powershell
npm ci
npm --prefix frontend ci
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install --only-binary=:all: -r requirements/retail-intelligence.lock.txt
npm run frontend:build
$env:SMARTSTORE_PUBLIC_RETAIL_ROOT = 'D:\SmartStore_Datasets\FreshRetailNet-50K'
$env:SMARTSTORE_POLICY_ROOT = 'D:\SmartStore_Runs\allocation-reproduction\study'
npm run retail:allocation -- prepare
npm run retail:allocation -- forecast --fold 35 42 49
npm run retail:allocation -- compare --group development
npm run retail:allocation -- forecast --fold 70 77
npm run retail:allocation -- compare --group retrospective
npm run retail:allocation -- summary --group retrospective
npm run retail:allocation:dev -- --open --case saved
```

Chỉ cần chuẩn bị các bảng bổ sung dưới đây khi muốn tái tạo chi tiết giải thích và hậu kiểm trên máy mới. Trên máy đã bàn giao chúng đã có sẵn. Các lệnh dùng dự báo đã khóa, ghi theo tuần và dừng khi gặp đầu vào khác phiên bản. Mở lại máy chủ sau khi tạo bảng.

```powershell
foreach ($group in 'development','retrospective') {
    npm run retail:allocation -- pressure --group $group
    if ($LASTEXITCODE) { throw "pressure $group" }
}
foreach ($d in 35,42,49,70,77) {
    foreach ($step in 'explain','timing','capacity','contention','order','prefix') {
        npm run retail:allocation -- $step --fold $d
        if ($LASTEXITCODE) { throw "$step d$d" }
    }
    node scripts/check_allocation_explanations.mjs --fold $d
    if ($LASTEXITCODE) { throw "explanations d$d" }
}
node scripts/benchmark_allocation_explanations.mjs --samples 32
node scripts/benchmark_allocation_explanations.mjs --samples 32 --order
```

Tra nguồn phân tích tại [tần suất tuần trước](../../../configs/research/retail-alert-policy-v2-pressure.json), [mốc đủ sớm](../../../configs/research/retail-alert-policy-v2-timing.json), [giới hạn lượt](../../../configs/research/retail-alert-policy-v2-capacity.json), [tranh lượt trong ô](../../../configs/research/retail-alert-policy-v2-contention.json) và [thứ tự SKU](../../../configs/research/retail-alert-policy-v2-order.json). Năm tệp bổ sung không sửa [giao thức trước khi chấm](protocol.md).

- Dùng thư mục `study` ngoài Git, không phải liên kết và không nằm trong nguồn. `prepare` chỉ tải train 50K nếu thiếu và kiểm SHA-256. `forecast` nhận một hoặc nhiều d đã đăng ký, lưu mô hình và từng batch. Chạy lại lệnh bị ngắt với cùng tham số. Khi đầu vào đã đổi, dùng thư mục khác. `compare` phát theo từng mốc, đối chiếu Python với Node và công bố các tuần đã kiểm. `check --fold 35` giới hạn kiểm chéo vào một tuần. `publish --group retrospective` kiểm lại chỉ mục đã chấm. `summary` không chấm lại mô hình.
- LT đã có biên nhận một lần `lt-once.json`. Trong thư mục nghiên cứu đã chuẩn bị, dùng `npm run retail:allocation -- summary --group transfer` để đọc tổng hợp. `transfer-lock` và `transfer` là các bước của nghiên cứu đã khóa cho runtime Windows và đúng mô hình d77. Không cần chạy khi dùng dashboard. Không xóa khóa hoặc dùng kết quả kỳ mới để hiệu chỉnh.
- `npm run retail:allocation:benchmark -- --fold 35 --stores 898 --rounds 4 --samples 160` đo trên chỉ mục phát triển. Chỉ thêm `--previous` khi đã chỉ định `SMARTSTORE_PREVIOUS_POLICY_ROOT` trỏ đến chỉ mục cùng d35, cùng vector và chữ ký. `node scripts/check_allocation_episodes.mjs --group retrospective` và `node scripts/check_allocation_changes.mjs --group retrospective` đối chiếu các trang hậu kiểm với bảng cửa hàng đã xác minh.
- Dùng các lệnh sau để thử gián đoạn trong ngày ở cửa hàng 0, ngày mặc định 06/06/2024, P2. Mỗi lần thử mới dùng tên phiên chưa tồn tại. Lệnh `--continuous` không ghi. So sánh trường `checksum` cuối ngày. `--simulate-gap` chỉ thay đổi kênh đưa dự báo vào bộ cấp lượt trong bộ nhớ.

```powershell
$session = 'demo-' + (Get-Date -Format 'yyyyMMddHHmmss')
npm run retail:allocation:stream -- --session $session --through 12
npm run retail:allocation:stream -- --session $session --through 18 --resume
npm run retail:allocation:stream -- --continuous
npm run retail:allocation:stream -- --simulate-gap 11
$env:SMARTSTORE_TEST_ALLOCATION = '1'
$env:SMARTSTORE_TEST_ALLOCATION_EXPLANATIONS = '1'
$env:SMARTSTORE_TEST_ALLOCATION_TIMING = '1'
$env:SMARTSTORE_TEST_ALLOCATION_CAPACITY = '1'
$env:SMARTSTORE_TEST_ALLOCATION_CONTENTION = '1'
.\.venv\Scripts\python.exe -B -m unittest discover -s tests -p test_retail_allocation.py
npm run test:retail-allocation
```

## Kiểm chứng, giới hạn và quay lại phiên bản cũ

| Trạng thái | Phạm vi |
|---|---|
| IMPLEMENTED · EXECUTED | Cấp lượt P0–P3, phát lại, API, liên kết quyết định và khôi phục giữa ngày trên 50K. |
| MEASURED | Chấm ghép cặp trên 50K và một tuần LT mới theo thời gian. Đo tốc độ trên chỉ mục và phản hồi Chrome riêng. |
| RESEARCH_ONLY | Cảnh báo và việc kiểm tra đều là mô phỏng. Các phân tích thêm về cơ hội, cạnh tranh và thay đổi thứ tự chỉ dùng train 50K. |
| PARTIAL | LT chỉ có kết quả tổng hợp trên dashboard. Chưa xác nhận hai nguồn độc lập về cửa hàng vật lý. Site03 006 chỉ có phép đo tín hiệu và miền chiếu. |
| NOT_RUN | K = 5, K = 20 trong v2 và mô hình xếp sớm trên LT. Không mở lại eval v1 để chấm v2. Không chạy dữ liệu cửa hàng riêng. |
| BLOCKED | Chưa có bằng chứng độc lập để xác nhận hành vi thực hoặc lợi ích kinh doanh. Không đổi chính sách mặc định. |

**EXECUTED · MEASURED.** Bắt đầu 03:47:14 ngày 01/01/2027, giờ Việt Nam, hạn 10:00 cùng ngày. Lần đầu thấy ba cách cấp khác nhau ở 03:55:12. Hoàn tất bảng phát triển lúc 04:12:36, hồi cứu lúc 04:15:20, khóa kỳ LT lúc 04:18:59 và chấm một lần xong lúc 04:19:35. [Dấu thời gian và chữ ký](verification.json) và [metrics.json](metrics.json) ghi SHA-256 dữ liệu, protocol, mô hình, tuần và dấu vết quyết định. Bản giao diện `fae584b58003075515f495a417a7042757949adc` được kiểm trên Chrome và build lúc 08:39. Mã đo chi tiết ở `a5c0fc588f0b51d95686b6126da41d701624ccc3`. Các commit tài liệu và bằng chứng theo sau.

- **Kiểm thử cuối trên mã giao diện.** 48/48 Node, 16/16 Python, không bỏ qua. TypeScript và Vite thành công với cảnh báo kích thước chunk và chú thích Zod. Đã thử chặn phản hồi hậu kiểm trong Chrome, chuyển sang phát lại hoặc cửa hàng khác, rồi thả phản hồi. Không có dữ liệu cũ hiển thị. Không tràn ngang trên các khung 320, 390, 1.040, 1.280 và 1.440 px. Nên tải lại tab cũ sau khi đổi bản build vì tên tệp JS có mã băm.
- **Kiểm tra dữ liệu tương lai.** Thay nhãn, mức bán và cờ hoạt động sau mốc đã chọn trong bộ nhớ ở cửa hàng 0 và 18. 30 trường hợp trên năm tuần, 21.821 mốc có điểm và 2.730 phản hồi so từng trang không đổi trong tiền tố. Không truy cập nhãn tương lai trong bộ cấp lượt. Không dùng kết quả mô hình phụ để cấp việc chính.
- **Hậu kiểm thứ tự.** Đối chiếu 219.860 mốc SKU và ô giờ có cấp lượt theo ít nhất một trong hai cách trên nhóm phát triển và 143.889 trên nhóm hồi cứu. So cả thứ hạng, điểm, lý do, số lượt trước khi cấp và khoảng đến đợt hết đầu tiên với bản ghi đã kiểm chéo, không sai lệch. Không chấm lại tuần LT cho phân tích này.
- Trình chấm độc lập Python dựng lịch, xếp hạng, mô phỏng chặn trùng rồi so sánh mã lý do và số lượt với Node cho từng cửa hàng, ngày, ô, SKU và nhánh. Năm tuần 50K có tổng cộng 136.500.000 ô so sánh trên sáu nhánh, LT có 3.640.000 ô trên bốn nhánh, **0 sai lệch**. Đây là các ô kiểm tra bao gồm cả mốc không thể dự báo. Số dự báo hợp lệ được nêu riêng. Không có đợt ghi công hai lần, không ngày nào vượt 10 lượt.
- Đối chiếu truy vấn đợt hết hàng của toàn bộ 12.572 ngày-cửa hàng với sáu cột ghép cặp độc lập được 0 sai lệch. Kiểm tra thay dữ liệu sau mốc t giữ nguyên đặc trưng, điểm, thứ tự, lịch, quyết định và phản hồi phát lại đến t. Mô phỏng mất tín hiệu, gói đến trễ, tắt rồi khôi phục và phát liên tục không sửa bản ghi gốc. Các phép thử này giới hạn trong các trường hợp được kiểm tra.
- `2b9c9b6` có 7/7 kiểm thử Python, 24/24 hồi quy retail v1, 85/85 State Engine, 19/19 contracts, 2/2 máy chủ, 2/2 mặt nạ camera. Năm manifest hợp lệ về schema với 18 cảnh báo hiện hữu. `pip check` không phát hiện xung đột. `666a4cb` có 27/27 kiểm thử phân bổ Node với dữ liệu bật, không bỏ qua. `ab6dcf5` chỉ sửa cách đọc ô giờ và đã kiểm tra build TypeScript/Vite cùng ba liên kết trong Chrome. Build có cảnh báo chunk lớn và chú thích Zod. 26 tệp lịch sử theo SHA256SUMS v1 giữ nguyên.
- [PR nháp #17](https://github.com/nhat965/DALN_Sun/pull/17) dùng nhánh `feature/retail-alert-policy-v2` trên [#16](https://github.com/nhat965/DALN_Sun/pull/16), base `73572e00b2abd577b0b8a1e635c06999ea69b345`. PR #16 dựa trên [#15](https://github.com/nhat965/DALN_Sun/pull/15). [Workflow v2](../../../.github/workflows/retail-alert-policy-v2-ci.yml) chỉ dành cho PR cùng repo đúng cặp nhánh, kiểm tra hai cha của bản ghép và ba tuần phát triển trên CPU. Nó không chấm lại LT hay eval v1. Đối chiếu `gh pr checks 17` với `gh pr view 17 --json headRefOid,baseRefOid,isDraft,url` để xác nhận đúng SHA. Kết quả CI của bản trước không xác nhận bản mới.
- **Quay lại v1.** Chuyển sang **Diễn biến và dự báo** trong Rủi ro hết hàng. Để dùng nguyên mã v1, đóng riêng phiên 18779 bằng Ctrl+C. Mở [ứng dụng cũ ở cổng 18769](http://127.0.0.1:18769/app/?source=RESEARCH#intelligence) nếu còn chạy hoặc dùng `npm run retail:dev` trong worktree `real-retail-intelligence-v1` với cổng 18769 khi trống. Không đổi nhánh dùng chung, không cần xóa dữ liệu hay hoàn tác cơ sở dữ liệu.
- **RESEARCH_ONLY.** Tất cả lượt cấp, cảnh báo, thay đổi mức ưu tiên và thời điểm báo là mô phỏng sử dụng nhãn công khai. Không đặt hàng, giao việc hoặc gửi thông báo. Không đọc POS, tồn kho, PII, giao dịch hoặc handoff riêng. Không đồng nhất dữ liệu công khai với ShopMap. `realDataReplay = NOT_RUN` cho handoff riêng, `groundTruthRelease = BLOCKED`, `businessImpactRelease = CANDIDATE_OR_BLOCKED`. Hiệu quả tại cửa hàng và giá trị kinh doanh chưa được đo.

## Thí nghiệm camera độc lập

[Phép đo Site03](site03_mask.json) dùng [PRCV Labs, Perceive / Aaron Michaux](https://huggingface.co/datasets/prcvlabs/multiview-retail-tracking/tree/6cf0e1066653f7efe1d0aae5c49860b19ef9a6e5), CC BY-NC 4.0, chỉ nghiên cứu phi thương mại. Kiểm riêng manifest, camera, đồng hồ metadata, cảnh và hiệu chuẩn trước khi giải mã video đã xử lý quyền riêng tư. Lấy 34 mốc phiên 007 và 27 mốc phiên 006 trên sáu camera mỗi phiên, cách 15 khung. Kiểm tra miền chiếu của tâm lưới ở z=0 và cửa sổ 9 × 9 pixel trên sensor0. 407/468 tâm có tín hiệu ở mỗi phiên, 61 ngoài miền. Che C0001055_v4 còn 362 tâm, mất 45.

Chỉ phiên 007 có gói DT-02 đã niêm phong. Khi che 1055, còn 497 trong 795 cặp ô-khung có điểm chiếu. 298 cặp mất điểm nhưng còn tín hiệu từ camera khác. Che 1056 làm 19 cặp mất tín hiệu và 204 cặp mất điểm dù còn tín hiệu khác. Tín hiệu ảnh có thể tồn tại dù không có điểm quan sát. Không diễn giải thành số người, vùng trống hoặc độ chính xác định vị. Đồng bộ vật lý chưa xác minh. Phiên 006 chỉ đo tín hiệu và miền chiếu. Không thay detector, tracker, evaluator hay hiệu chuẩn. Không nối dữ liệu này với FreshRetailNet.

Để tái lập khi có đúng nguồn, đặt `$perceive` trỏ đến thư mục công khai `perceive`, `$stage` là `Perceive-Site03` đã chuẩn bị, `$dt02` là gói DT-02 phiên 007 có seal phù hợp. Dùng FFmpeg (đã chạy 9.0.1) trên PATH rồi chạy `npm run retail:site03:mask -- --existing $perceive --stage $stage --bundle $dt02`.

## Việc đáng làm tiếp theo

Đăng ký một phép thử điều chỉnh số lượt mở sớm theo số SKU đạt ngưỡng mỗi ngày trong tuần đã kết thúc. Đặt trước giới hạn mất báo sớm buổi sáng bên cạnh hai chỉ số cả ngày. Chấm một lần trên kỳ mới chưa xem, có đủ cửa hàng ít và nhiều SKU. Giữ P0 cho đến khi tăng báo sớm và giảm sai cùng có bằng chứng.

# Kiểm định gom nguồn và Fusion

**Kết luận đến K13** · Nhóm trên đồ thị chung giảm lẫn trên phiên phát triển Retail 1. Hai phiên còn lại tăng lẫn. Đổi mã sau khi gom nhóm có thể cải thiện Spatial IDF1 rất nhiều dù một nguồn trong nhóm vẫn thuộc người khác theo phiếu. Vì thế chưa được dùng thay mô hình vận hành hay suy rộng thành chất lượng hành trình.

## Phép đo

- Trước support, [sổ quan sát](../../../packages/core2/observations.py) đòi mọi nguồn phải được phân vào đúng một nhóm hoặc có lý do tạm giữ. [Bộ chấm](../../../scripts/core2/score.py) kiểm lại hợp tất cả nguồn có phép chiếu với A01, tập nhóm sau khi lọc và tập nguồn trong dự đoán. [Kiểm cặp](../../../scripts/core2/pairs.py) cấm dùng lại nguồn và hai hộp từ cùng camera. Các điểm sàn và hộp tham chiếu đều là reconstructed.
- Sau support, cặp dương là hai nguồn khác camera, cùng nhóm và cùng có phiếu D16. TP nếu hai phiếu cùng nhãn, FP nếu khác. FN là số cặp cùng nhãn trong toàn bộ tập có phép chiếu trước support trừ TP. Loại nguồn có phiếu có thể làm tăng FN. Recall là TP/(TP+FN). Các cặp thiếu bằng chứng không tính như đúng. Tỷ lệ lẫn là số nhóm có ít nhất hai phiếu khác nhãn chia số nhóm có ít nhất hai phiếu. Tỷ lệ tách là số người–khung xuất hiện ở ít nhất hai nhóm còn giữ chia số người–khung có ít nhất hai nguồn đủ phiếu trước lọc. Hai tỷ lệ có mẫu số khác nhau.
- Đối chiếu với Duel ở đúng tầng. Trong số cặp cũ biến mất, đo phần từng khác phiếu. Đo thêm trường hợp vẫn giữ cả hai nguồn ở hai nhóm. Báo cả cặp khác phiếu mới, nguồn còn và nguồn có phiếu. Những ước lượng này chưa đủ chứng minh false merge hoặc false split tuyệt đối trên cả video. Phiếu hộp không phải nhãn trực tiếp về đường đi.
- [Fusion](../../../packages/core2/graph.py) dùng tâm trọng số làm điểm đầu. Nhánh bền vững chạy ba lượt bình phương tối thiểu có trọng số, dùng nghịch đảo hiệp phương sai với ảnh hưởng Huber hữu hạn. Ma trận đầu ra cộng phân tán giữa góc. Đầu vào mạng support cũ dùng tâm trung bình gốc để hạn chế sai khác phân bố. K13 vẫn dùng tâm đã làm trơn tại bước gán. Không đồng nhất logit, độ chênh điểm gán hay bán kính ellipse với xác suất đúng.

## Retail 1 trên cùng 90.823 nguồn chiếu, 55.283 nguồn có phiếu

| Nhánh sau support | Lẫn / đủ phiếu | TP cặp | FP cặp | FN cặp | Tách | Tổng giữ | Giữ có phiếu |
|---|---:|---:|---:|---:|---:|---:|---:|
| G04 Duel | 1.079 / 17.455 | 38.880 | 1.538 | 9.893 | 11,91% | 72.822 | 52.332 |
| T50 | 986 / 17.534 | 39.091 | 1.445 | 9.682 | 10,89% | 72.822 | 52.332 |
| G02R joint_causal | 775 / 17.686 | 41.814 | 1.297 | 6.959 | 7,10% | 74.038 | 53.017 |
| K01R split | 736 / 17.664 | 41.655 | 1.248 | 7.118 | 7,17% | 73.943 | 52.962 |
| K03R time | 698 / 16.676 | 37.900 | 1.086 | 10.873 | 11,56% | 70.784 | 51.503 |
| K04R-b signed_time | 717 / 17.173 | 40.652 | 1.184 | 8.121 | 8,10% | 72.177 | 52.340 |
| K12 strict | 775 / 17.686 | 41.808 | 1.297 | 6.965 | 7,11% | 74.038 | 53.017 |
| K13 stable | 775 / 17.686 | 41.814 | 1.297 | 6.959 | 7,10% | 74.038 | 53.017 |

G04 có 1.140 nhóm lẫn trước lọc và 1.079 còn lại. Trên G02R cùng cửa sổ, 809 nhóm lẫn trước lọc còn 775. Cải thiện phần lớn ở phân hoạch trước support. Sau lọc, 491/1.538 cặp sai cũ biến mất, thêm 250 cặp sai khác, kết quả còn 1.297. Chỉ 39,92% cặp cũ biến mất thuộc loại sai đã biết. Khi đòi cả hai đầu vẫn tồn tại, tỷ lệ này là 64,33%. Không cộng lặp cặp với nhóm. K03R có ít nhóm lẫn nhưng ít TP hơn Duel, tách nhiều hơn T50 và đổi ID nhiều hơn T50. Không lựa chọn chỉ theo một cột.

## Kiểm tra hồi quy theo phiên

| Phiên | Đối chứng | Lẫn đối chứng | Lẫn K13 | Cặp sai cũ biến mất | Cặp sai mới | Tỷ lệ tách trước → sau |
|---|---|---:|---:|---:|---:|---:|
| Retail 0 C | Duel | 200 / 6.018 | 216 / 6.055 | 80 | 123 | 5,77% → 4,58% |
| Retail 1 | Duel | 1.079 / 17.455 | 775 / 17.686 | 491 | 250 | 11,91% → 7,10% |
| Retail 3 hồi cứu | Duel | 1.439 / 21.673 | 1.748 / 21.638 | 760 | 1.491 | 9,83% → 8,57% |

K13 và K07 peer_duel giữ nguyên thành viên của G02R joint_causal. Hồi cứu có nhiều cặp sai mới hơn cặp sai đã giải quyết. Với hai khách đứng sát một kệ, một mã duy nhất có thể làm thiếu số người dù mã đó liên tục. Chưa dùng dữ liệu này để đổi nhân sự, đo hiệu quả trưng bày hay quy đổi thành thanh toán.

## Truy vết

Từ `EXPERIMENT_RESULTS.csv` dùng run, arm, session, seal và prediction để tìm đúng bản ghi. Mỗi dòng bằng chứng nằm tại `<run>/<session>/<arm>.jsonl.gz`. Nhóm có điểm âm vẫn lưu thành viên. Mở [báo cáo đồ thị](ASSOCIATION_GRAPH_REPORT.md) để xem phép kiểm phiếu D11 và [báo cáo ID](GLOBAL_IDENTITY_REPORT.md) để xem hậu quả trên nhiều khung. Bảng tóm tắt cặp nằm ở cột `d16_*`. Lấy cả trước và sau trong `<run>-score-metrics.json` của thử nghiệm có đồ thị, trường `association`.

## K15 · Chuyển sai từ vùng tranh chấp sang nhiều cặp khác

Chạy năm đầu vào trên ba phiên, mỗi ô có luồng nhân quả từ điểm đã lưu và một lượt sửa mã sau khi kết thúc phiên. Đối chứng khớp K01R và K14R trên cả ba phiên. Lượt ngoại tuyến dựng lại chính G04, liên kết đoạn và quyết định chủ từ nhóm của từng phương án. Cùng tập nguồn trước support, tập được giữ có thể khác. Mọi nguồn đã không chiếu được vẫn rỗng, giữ nguyên trọng số, checkpoint, độ bất định, ngưỡng, đồng hồ và bộ chấm.

- `geometry` giữ quy tắc suy vị trí, bỏ mạng.
- `visible` dùng đáy khi được phép đổi, bỏ mạng trên mọi nguồn.
- `recompute` như visible nhưng tính lại mạng, gồm các đầu vào mới khác phân phối lúc học.
- `targeted` chỉ thay điểm của nhóm được phép bằng đáy, giữ nguyên đầu ra mạng cũ ở nhóm còn lại.

| Phiên | Nhánh | TP cặp | FP cặp | FN cặp | Lẫn nhóm | Mất nguồn cũ có phiếu | Thêm nguồn có phiếu |
|---|---|---:|---:|---:|---:|---:|---:|
| R0 | control | 13.696 | 311 | 1.558 | 216 | 0 | 0 |
| R0 | geometry | 11.697 | 498 | 3.557 | 369 | 681 | 361 |
| R0 | visible | 12.667 | 222 | 2.587 | 155 | 731 | 379 |
| R0 | recompute | 12.577 | 496 | 2.677 | 361 | 879 | 264 |
| R0 | targeted | 12.837 | 335 | 2.417 | 286 | 681 | 215 |
| R1 | control | 41.814 | 1.297 | 6.959 | 775 | 0 | 0 |
| R1 | geometry | 31.584 | 3.788 | 17.189 | 2.384 | 1.870 | 1.243 |
| R1 | visible | 37.994 | 3.031 | 10.779 | 1.849 | 2.289 | 1.360 |
| R1 | recompute | 36.753 | 3.417 | 12.020 | 1.980 | 3.319 | 1.303 |
| R1 | targeted | 39.603 | 2.986 | 9.170 | 1.731 | 2.127 | 1.299 |

Mỗi cặp có hai phiếu D16 được đếm một lần tại mỗi mốc. Chỉ có phiếu một phần, số FP phản ánh mâu thuẫn đã quan sát được. Mẫu số TP + FN không đổi. Nguồn có phiếu được giữ ở đối chứng R0 là 17.668, R1 là 53.017. D14 chia trường hợp mất cặp thành tách cả hai, mất một, mất hai ở hai nhóm hoặc giữ nguyên cặp trong nhóm bị chặn. Mỗi FP liên quan hai quỹ đạo, mỗi TP và FN được gán cho một quỹ đạo. Không cộng các cột theo camera làm số người.

**Ví dụ R1 targeted**. Trong 557 mốc khác phiếu chưa từng tách ở đối chứng, 323 mốc có đủ hai nguồn tách riêng, 169 vẫn chung nhóm, 63 mất một, 1 mất cả hai riêng và 1 mất cả nhóm. Trên toàn phiên, 758 FP cũ biến mất, chỉ 547 còn đủ hai nguồn. Có 2.447 FP mới, 5.485 TP cũ mất và 3.274 TP mới. Kiểm tổng 1.297 − 758 + 2.447 = 2.986. Ở R0 visible giảm FP nhưng 32/46 mốc lẫn chưa tách đã mất ít nhất một nguồn, chỉ 12/46 đạt tách riêng có đủ nguồn. Đây là lý do bác bỏ dù một số kết quả riêng lẻ có vẻ tốt.

### D14R · Phản biện R19

D14 so theo tổng ròng, nguồn bổ sung từng che mất trên 2% tập cũ ở 5/8 ô phát triển. D14R kiểm thêm tỷ lệ mất tính trên đúng tập nguồn cũ, tất cả 8 ô đều trượt. Bộ chấm gốc không đổi. D14R xác nhận từng phiếu theo D13R, thành phần tập mốc D11R, tập cạnh mới và cạnh bị bỏ, chủ, hai đối chứng và giao từng điểm đầu của 150 pha. Trên đúng các điểm đầu chung pha chính, K14R so targeted R1 có 99 → 542 nhầm và 823 → 1.603 mất. So với đúng đối chứng ngoại tuyến, cả bốn can thiệp R1 đều trượt 150/150 pha. Bác bỏ tất cả cho mục đích cải thiện mô hình.

Hồ sơ gốc [K15](../../../.cache/core2-20261222-0313/K15/seal.json) `f90e8d06…`, [điểm](../../../.cache/core2-20261222-0313/K15-score-metrics.json) `ccb23259…`, [cặp](../../../.cache/core2-20261222-0313/D14-report.json) `b56a7298…`, [hậu kiểm](../../../.cache/core2-20261222-0313/D14R-report.json) `d53b4a2d…`. Tên phiên trong hồ sơ xác định dữ liệu, các mã P01–P07 chỉ có ý nghĩa trong cùng phiên.

## K16R · Định vị tốt hơn nhưng ghép sai nhiều hơn

Dùng một ước lượng nằm trên đoạn giữa điểm mạng cũ và đáy hộp, áp dụng trước đồ thị, bộ lọc và Fusion. [Đánh giá sai số điểm](CAMERA_DIAGNOSTICS.md) và đánh giá ghép người dùng hai mẫu số khác nhau. Bảng lấy cùng tập nguồn có phiếu ở đầu vào, cột mất và thêm so với đúng tập được giữ của control. Hai luồng nhân quả và sau phiên giữ chung thành viên của từng nhóm ở đây. Cột cuối so nhánh ngoại tuyến với K14R stable trên giao điểm bắt đầu của chính hai nhánh.

| Phiên | Nhánh | TP / FP cặp | Nhóm lẫn | Mất / thêm nguồn có phiếu | Spatial IDF1 sau phiên | Pha xấu / 150 |
|---|---|---:|---:|---:|---:|---:|
| R0 | control | 13.696 / 311 | 216 | 0 / 0 | 90,78% | 0 |
| R0 | midpoint | 13.704 / 265 | 206 | 272 / 149 | 84,35% | 150 |
| R0 | mono | 13.815 / 247 | 208 | 171 / 126 | 84,19% | 150 |
| R0 | views | 13.933 / 206 | 162 | 152 / 138 | 84,72% | 150 |
| R0 | history | 13.927 / 203 | 160 | 155 / 137 | 84,40% | 150 |
| R1 | control | 41.814 / 1.297 | 775 | 0 / 0 | 72,75% | 0 |
| R1 | midpoint | 42.644 / 1.788 | 1.066 | 878 / 1.160 | 59,76% | 150 |
| R1 | mono | 43.454 / 1.646 | 953 | 455 / 1.021 | 70,71% | 140 |
| R1 | views | 43.600 / 2.335 | 1.271 | 396 / 1.179 | 50,18% | 150 |
| R1 | history | 43.628 / 2.356 | 1.276 | 394 / 1.188 | 50,19% | 149 |

**Có bằng chứng lỗi ngay trước bộ lọc.** Ở R1, trước support đã có 1.332 → 2.374 cặp sai và 809 → 1.309 nhóm lẫn trong nhánh views. Sau lọc, 486/557 mốc lẫn kéo dài vẫn chung nhóm, 37 tách đủ hai nguồn, 32 mất một và 2 mất hai. Ở R0, chỉ 2/46 mốc được tách đủ hai, 32 mất một và một bị chặn cùng nhóm. Cải thiện FP gộp trên R0 chưa chứng minh được xử lý đúng các ca kéo dài. Ở hồi cứu R3, views giảm FP 3.224 → 3.008 nhưng vẫn có 136 pha xấu so với K14R.

**Không dùng riêng số lần đổi liền để ra quyết định.** R1 views sau phiên giảm từ 139 xuống 134 lần đổi. Trên giao điểm đầu ở pha chính, nhầm tăng 100 → 391, thiếu tăng 994 → 1.152. Mỗi quỹ đạo đều có thể bị gán sai bền vững. IDTP của P05 giảm 4.011 → 1.753 trong khi đổi liền giảm 15 → 7. Chỉ P03 tăng IDTP trên R1. Đánh giá lại điểm sau khi khóa phân hoạch, khóa bộ lọc và khóa đường gán là bước chẩn đoán tiếp theo.

[D16K](../../../.cache/core2-20261222-0313/D16K-report.json) 19139290… và [D16KR](../../../.cache/core2-20261222-0313/D16KR-report.json) a43acca5… đối chiếu đầu vào K16R. Tất cả can thiệp trên tập phát triển qua điều kiện riêng về mất nguồn cũ không quá 2%. Không có can thiệp qua cả điều kiện ghép cặp và danh tính. Số pha trong bảng không dùng T50 làm đối chứng, khác với cột phaseWorse của bảng toàn chương trình.

## K17R · Tách riêng cạnh, lọc và tâm

Chỉ thay tọa độ tại tầng đã đăng ký. G thay phép tính cạnh và lịch sử cạnh, S thay đầu vào bộ lọc support, F thay tâm robust và đầu vào gán ID. Cùng nguồn A01, không thay đồng hồ. R0 C và R1 là hai lát phát triển. R3 chỉ xem hồi cứu. Tám tổ hợp có cả nhánh nhân quả và xử lý sau phiên. Đầu gốc lặp đúng K01R và K14R. Đầu bật hết trùng K16R views. D19S kiểm từng tập, nguồn, đổi liền và các mốc đủ điều kiện khởi động chung ở 150 pha. D21 phân rã hiệu ứng biên bằng trung bình có dấu trên bốn cặp giữ hai yếu tố khác cố định.

| Phiên | Δ FP cặp G / S / F | Δ điểm phần trăm Spatial IDF1 ngoại tuyến G / S / F | Δ số lần đổi G / S / F |
|---|---|---|---|
| R0 C | −107 / +2 / 0 | −6,48 / +0,14 / +0,27 | +14,5 / −0,5 / −0,5 |
| R1 | +1.063 / −25 / 0 | −22,04 / +1,66 / −0,95 | −2 / −81,5 / +50 |
| R3 hồi cứu | −210,5 / −5,5 / 0 | +3,36 / +0,57 / −0,36 | −47 / −10,5 / −7 |

Trên R1, chỉ bật G làm FP 1.297 → 2.345, chỉ bật S còn 1.257. F không thay đổi cặp. Bật S+F cho 110 lần đổi mã so với 139 nhưng lỗi nhầm tăng 100 → 144, mất 996 → 1.085 trên giao các mốc bắt đầu chính. Có 148/150 pha có ít nhất một chỉ tiêu này xấu hơn đối chứng ngoại tuyến. Tín hiệu tọa độ tốt hơn trên tập đủ điều kiện không bảo đảm đúng quan hệ người giữa camera. Không dùng lại hiệu chỉnh ở tầng liên kết nếu chưa có bằng chứng tương thích theo phiên. Không chọn một cấu hình chỉ vì làm ít đổi mã hơn.

### Tái lập và kiểm định

- [K17R](../../../.cache/core2-20261222-0313/K17R/seal.json) tại e37696c, điểm 00462216…, pha ea87924c…. [D19](../../../.cache/core2-20261222-0313/D19-report.json) 270b21e6… và [D19R](../../../.cache/core2-20261222-0313/D19R-report.json) 4199a15f…. R24 phát hiện điều kiện cục bộ ở D19R thiếu số đổi liền. [D19S](../../../.cache/core2-20261222-0313/D19S-report.json) 38525dce… bổ sung điều kiện tại 79a2421. Mọi trường chung trùng D19R. Không ô nào đạt. Bộ chấm chính và ngưỡng được giữ.
- [D21](../../../.cache/core2-20261222-0313/D21-report.json) ở f20ff8b khớp từng byte sau hai lượt cb5d1d80…. Tệp chứa từng tương tác và quỹ đạo. Dùng chênh lệch theo cặp để kiểm điều kiện, không dùng trung bình hiệu ứng để đề cử.
- Điểm vào admission kiểm cả hai đối chứng, từ chối pilot hoặc thiếu phiên trước khi mở nhãn. R24 chấm lại đạt mã thoát 0, mọi giá trị trùng sau khi chuẩn thứ tự tên nhánh ở cấu hình quét pha. Không suy diễn bằng chứng từ số phép kiểm thử.

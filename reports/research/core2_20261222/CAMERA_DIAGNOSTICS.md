# D01–D03 · Miền chiếu, sai số và đồng hồ

**Không mở toàn bộ bộ lọc C6 và không dịch C4.** Gần như toàn bộ trường hợp C3 mất tọa độ không có phiếu đối chiếu. Cơ hội kiểm tra phục hồi rõ hơn nằm ở các nhóm còn tọa độ nhưng logit hỗ trợ âm. Phân biệt nguồn bị loại, khách không có khớp sàn và ID bị mất sau ghép.

## Retail 1

| Góc | Quan sát | Ngoài miền | Logit âm | Đưa vào Duel | N có phiếu và vị trí | MAE trước hiệu chỉnh | MAE điểm nguồn | P95 nguồn | MAE tâm |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| C1 | 16.017 | 52 | 822 | 15.143 | 10.522 | 0,454 | 0,251 | 0,622 | 0,196 |
| C2 | 15.031 | 67 | 1.391 | 13.573 | 11.409 | 0,384 | 0,259 | 0,666 | 0,230 |
| C3 | 16.217 | 3.985 | 2.544 | 9.688 | 7.009 | 0,576 | 0,298 | 0,729 | 0,243 |
| C4 | 12.022 | 26 | 1.460 | 10.536 | 9.349 | 0,378 | 0,259 | 0,614 | 0,197 |
| C5 | 17.069 | 49 | 1.292 | 15.728 | 10.830 | 0,448 | 0,219 | 0,542 | 0,188 |
| C6 | 18.646 | 0 | 10.492 | 8.154 | 6.164 | 0,487 | 0,327 | 1,018 | 0,245 |

Tọa độ theo mét danh định của dữ liệu tái dựng. Sai số so vị trí của phiếu hộp hai chiều D16, **không cắt theo ngưỡng 0,5 m**. Mỗi quan sát có phiếu đóng góp một lần, kể cả khi logit âm. Tâm một nhóm nhiều góc có thể được đối chiếu nhiều lần theo các nguồn của chính nó. Các cột không đánh giá riêng lỗi thiết bị. Đã phân tầng 4 × 3 vùng theo đáy giữa hộp. Phiếu có thể thiên lệch khi nhiều người gần nhau hoặc bị khuất.

### C3

Tất cả 3.985 tia vẫn giao mặt phẳng. 3.923 điểm có X âm ở miền kiểm đầu tiên, 62 ngoài biên hiệu chuẩn Retail ở bước tiếp theo. 3.834 hộp chạm mép trên. Bốn mốc có phiếu đều còn góc khác qua lọc, cả bốn sai số chân trên 0,5 m, một mốc không có khớp sàn. Không ép về biên. Ba đoạn nhiều lần ngoài miền nhất chiếm 1.220, 993 và 442 quan sát, không có phiếu. Cần dữ liệu hiển thị và mốc sàn đã xác minh để phân biệt vật thể ngoài vùng với hộp sai.

Trong 2.544 điểm logit âm ở C3, 453 có phiếu, 360 có phiếu góc khác và 330 có góc khác qua lọc. 111 điểm trong 0,5 m của tham chiếu còn thiếu khớp sàn. Đây là **ứng viên chẩn đoán**, không phải số người hay số khớp chắc chắn khôi phục được. MAE chân ban đầu của 453 điểm là 0,510 m, sau quy tắc thay điểm đầu hoặc chân là 1,064 m, sau mạng hiệu chỉnh còn 0,704 m. Đang có lý do để so sánh hai giả thuyết vị trí trong vùng che. Không dùng kết quả tham chiếu chọn trực tiếp giả thuyết lúc chạy.

### C6

10.038/10.492 trường hợp logit âm là nhóm một nguồn. 9.228 đã dùng chân suy từ đầu, 5.923 có điểm detector dưới 0,45. Ba đoạn chiếm 2.861, 2.160 và 1.122 mốc, không có phiếu nghiêm ngặt. Đoạn lớn nhất trải qua cả phiên, khoảng phân vị 5–95% của đáy giữa chỉ 4,84 × 3,92 pixel. Một vật thể tĩnh hoặc một người ít di chuyển đều có thể tạo mẫu này. Chưa kết luận là dương tính giả.

623/10.492 điểm có phiếu. 611 có góc khác bỏ phiếu, 601 còn góc khác sau lọc, 601 có khớp sàn. Hai tập 601 không mặc nhiên trùng. 482/623 điểm xa hơn 0,5 m, chỉ 7 trong số 22 mốc không có khớp sàn cách tham chiếu tối đa 0,5 m. MAE các điểm có phiếu bị loại là 0,854 m so với 0,268 m ở nguồn giữ lại. Hồi cứu Retail 3, C6 chỉ bị lọc 570/12.111 và có 81 mốc gần tham chiếu chưa khớp. Không dùng hệ số tin cậy cố định theo tên camera hay cửa hàng.

## Hình học và đồng bộ

Tái dựng tia theo `d = R K⁻¹ [u,v,1]ᵀ`, giao sàn `C + (h−Cz)d/dz`. R xoay từ camera về thế giới, trừ min UVW và chuyển mm sang m. Sàn dữ liệu là min W 100 mm. Nhãn topdown dùng thứ tự U từ y, V từ x theo helper đã khóa. So với hàm cũ trên tất cả nguồn, vòng giao sàn và chiếu lại sai dưới 10⁻⁷ pixel. Đây là kiểm tra số học. Chưa có điểm đo độc lập để kết luận đúng pose, méo ống kính hay độ cao thực. Không áp thêm khử méo khi không có bộ hệ số và quy ước raster xác nhận.

Dịch **tham chiếu trong chẩn đoán** từ −5 đến +5 khung, dùng cùng các phiếu còn đủ cả 11 mốc và dịch chuyển ít nhất 0,25 m giữa hai đầu. Trên Retail 1, MAE trung bình nhỏ nhất ở +1, 0, +1, 0, −2, +1 tương ứng C1…C6, với 999, 848, 790, 1.083, 1.009, 714 mẫu. C4 lần lượt 0,316/0,255/0,301 m ở −5/0/+5. Không đủ tách bias hình học và đồng bộ vật lý. Không sửa clock. Cần sự kiện đồng bộ độc lập nhìn thấy cùng lúc và kiểm ở nhiều thời điểm.

## Kiểm chuẩn sai số

Kiểm vi phân giải tích bằng sai phân trung tâm. Mô hình hỗn hợp ước lượng bằng bình phương tối thiểu không âm trên Retail 0 với các biến `tr(JJᵀ), 2, 2×chạm biên, 2×thay đầu` để dự đoán bình phương phần dư. Đo chuẩn hóa `eᵀΣ⁻¹e/2` và tỷ lệ trong ellipse `eᵀΣ⁻¹e ≤ 4`. Theo Gaussian hai chiều mục tiêu lần lượt là 1 và 86,47%. Đây là kiểm chéo trên phiên đã thấy. Mô hình fit bằng nhãn chỉ nằm trong bộ chẩn đoán.

| Góc | NEES/2 đồng nhất | Chỉ pixel | Hỗn hợp | Độ phủ 2σ hỗn hợp |
|---|---:|---:|---:|---:|
| C1 | 1,187 | 7,751 | 0,789 | 90,9% |
| C2 | 1,323 | 12,941 | 1,011 | 85,6% |
| C3 | 1,935 | 8,851 | 1,371 | 88,9% |
| C4 | 1,244 | 5,780 | 1,383 | 79,7% |
| C5 | 1,059 | 1,795 | 0,933 | 91,7% |
| C6 | 2,135 | 5,326 | 2,263 | 75,0% |

C3, C4 và C6 trượt NEES. C5 cũng vượt biên độ phủ 5 điểm phần trăm. **Không có mô hình nào đạt trên mọi camera**. Dùng thang kỹ thuật độc lập trong đồ thị, ghi rõ đây là trọng số. Không dùng độ tin cậy chưa kiểm chuẩn để xác định khách vào một vùng kệ.

D03 tách phiếu ở mọi góc khỏi phiếu còn sau lọc theo phản biện R03. Các số liệu khác khớp D01/D02. [Mã](../../../scripts/core2/diagnostics.py) · [D03 và các bảng vùng](../../../.cache/core2-20261222-0313/D03/seal.json) · [Giao thức](PROTOCOL.md).

## D08 · Kiểm riêng phần giao của các cơ hội phục hồi

Một quan sát được tính vào bảng khi logit nhóm âm, có phiếu D16 và điểm đã hiệu chỉnh cách vị trí cùng người không quá 0,5 m, nhưng người đó chưa được ghép sàn. Cột khác góc chỉ tính các nguồn cùng phiếu **còn qua lọc**. Lịch sử trước và sau là cùng mã camera và cùng đoạn liên tục, trong tối đa ba giây **mỗi phía**. Việc có đoạn qua lọc chưa đảm bảo mã toàn cục giống nhau hay nối an toàn.

| Retail 1 | Góc | Ứng viên | 0 góc khác | 1 góc khác | ≥2 góc khác | Còn hai phía |
|---|---|---:|---:|---:|---:|---:|
| Duel | C3 | 111 | 105 | 5 | 1 | 103 |
| Duel | C6 | 7 | 6 | 1 | 0 | 6 |
| K01R control | C3 | 116 | 103 | 13 | 0 | 109 |
| K01R control | C6 | 12 | 7 | 5 | 0 | 12 |

C3 có 330/453 lượt có phiếu và còn góc khác trong tất cả các lần bị lọc. Sau giới hạn vào 111 ứng viên thực sự gần người chưa khớp, chỉ còn **6/111**. Trên sáu camera gộp và khử trùng theo cặp mốc–người, Duel có 36 ứng viên ở Retail 0, 184 ở Retail 1 và 345 ở hồi cứu. K01R control lần lượt có 64, 185 và 357. Không cộng theo camera để suy số hành trình. Các mốc trên cùng tracklet có thể phụ thuộc mạnh.

So ba giả thuyết điểm trên các quan sát bị loại có ít nhất hai góc khác được giữ và cùng phiếu. Tại C3, 231 lượt có MAE điểm đã hiệu chỉnh 0,756 m và P95 2,254 m. Chọn tia gần trung vị các camera **khác** nhất cho MAE 0,498 m và P95 0,892 m, có 25 lượt xấu hơn. Tại C6, 562 lượt có MAE 0,886 → 0,714 m, P95 1,224 → 0,873 m, có 13 lượt xấu hơn. Đây là oracle chọn các góc bằng nhãn, trên một tập khác với các trường hợp cần phục hồi. Không chọn chân dựa trên nhãn khi phát lại. Tạm ưu tiên lịch sử của hộp thật được lọc trong một đoạn liên tục.

[Báo cáo D08](../../../.cache/core2-20261222-0313/D08-report.json) · [Mã](../../../scripts/core2/camera_holdout.py) · [Kiểm thử](../../../tests/core2/test_camera_holdout.py).

## D09 · Mã bền có đảm bảo người còn ở đó?

Đọc sau khi khóa K10, nhánh isolated. Điểm khớp là nhóm mới được phép ghép sàn tại bán kính 0,5 m, gồm cả trường hợp thay một khớp có sẵn. Số TP tăng ròng lấy từ bộ chấm riêng. Hai đầu là hai vị trí được giữ gần nhất của mã trước và sau điểm. Cột 0, 1, 2 đếm số đầu có nhiều camera. Ghi khớp/tổng, không cộng các camera thành người.

|Phiên|0 đầu|1 đầu|2 đầu|Có ít nhất hai phiếu mâu thuẫn mới|
|---|---:|---:|---:|---:|
|Retail 0 C|4/21|19/24|29/34|2|
|Retail 1|66/869|21/89|144/281|19|
|Retail 3 hồi cứu|35/99|49/78|98/155|3|

**Retail 1** có 231/1.239 nhóm thêm khớp sàn, chỉ 226 TP tăng ròng. S81 đã có 1.556/1.775 điểm khớp trước khi thêm, vẫn phát sinh 357/1.008 điểm mới không khớp và cả 19 nhóm mới lẫn phiếu. Trong 380 điểm thêm của S81 chỉ 23 khớp sàn. Hai đầu cùng mã, thậm chí ở hai đầu đa camera, không bảo đảm tính liên tục của người trong khoảng trống. S91 và S102 chỉ có góc C6, thiếu phiếu, biên độ dịch đáy hộp tính từ mốc đầu khoảng 5 và 9 px. Đã xem ảnh biên giảm chi tiết tại các khung thuộc dải 1742–4087, trong đó 1981, 2550 và 3330 có nhiều hộp gần vị trí cũ. Chưa phân biệt được khách đứng yên, người ngoài vùng tham chiếu, phản xạ và vật thể.

Trên C3, trung vị tỷ lệ ngang/dọc là 0,622 ở 92 nguồn có nhóm khớp so 1,570 ở 410 nguồn không khớp. Trên C6, hai tỷ lệ đều khoảng 0,76. Trung vị điểm detector là 0,783 và 0,423 nhưng chỉ có 3 nguồn thuộc nhóm khớp ở C6 so với 420 nguồn còn lại. Không đủ cơ sở để lọc bằng độ rộng hộp, camera hoặc chuyển động nhỏ. Hộp nhãn của [MMPTRACK](https://arxiv.org/abs/2111.15157) được dựng từ hình hộp 3D có đáy 100 × 100 cm rồi kiểm tra thủ công. Thiếu phiếu D16 có thể do điều kiện hình học của nhãn. Không coi phiếu và sàn là hai phép đo độc lập.

Dấu băm D09 và D09b trùng `43795b178e1d0f26e1816b6ad305a32c95cf913580f33039eedf7ad04995981e`. Ba ca kiểm tra phân biệt chuyển động đáy, tên trùng giữa camera và từ chối neo tự tham chiếu qua. Ảnh biên chỉ lưu cục bộ trong `D09-view`.

## K11 · Trục chiếu và bằng chứng ngoài đoạn

Thêm điều kiện cho nhánh isolated của K10. Giữ mọi điểm gốc, cộng đúng nhóm quan sát từng bị từ chối khi đủ điều kiện. Kiểm chứng hình học trục thẳng đứng bằng camera đã ghim, xét biên trục và đáy hộp. Bài thử không ước lượng chiều cao thật, không loại người được đường cơ sở giữ lại. Xem [giao thức](PROTOCOL.md) và `packages/core2/corroboration.py`.

| Phiên | Nhánh | ΔTP | ΔFP | Δđổi | Δnhầm | Δthiếu | Δlẫn |
|---|---|---:|---:|---:|---:|---:|---:|
|Retail 1|isolated|226|1013|−3|24|−106|19|
|Retail 1|external|51|92|−1|−1|−37|0|
|Retail 1|axis|151|386|1|26|−52|5|
|Retail 1|axis_motion|56|22|1|2|−58|3|
|Retail 1|verified|85|26|1|2|−64|3|
|Retail 1|axis_external|48|9|0|0|−27|0|
|Retail 0 C|axis_external|10|5|0|0|−7|0|
|Retail 3 hồi cứu|axis_external|51|26|2|8|−49|0|

So với K01R control, dùng mốc nhãn biết trên hồi cứu. Nhánh cuối đạt giả thuyết hẹp ở pha 0 trên hai phiên phát triển. R1 có 48/57 điểm bổ sung khớp sàn và cả hai đầu, 45 điểm có tập phiếu khớp, một có phiếu trái với ghép sàn. Số TP mới chia theo P01, P02, P05, P07 là 36, 4, 4, 4. Nhóm có nguồn C3 góp 29 điểm mới trong đó 27 có phiếu trùng. C6 có 2 trong 3. Không cộng hai cột này thành số người. Ở R1, chỉ giữ 57/1.239 ứng viên bị loại ban đầu nên mức tăng Spatial IDF1 so đối chứng chỉ 0,00585 điểm phần trăm. Lợi ích chính là kiểm soát rủi ro ở bước phục hồi, chưa giải quyết nhầm người khi giao cắt.

Trên 150 pha vẫn còn 30 pha xấu R1 và 150 pha R0 so T50. R3 tăng lỗi cả đổi và nhầm. **Loại với tư cách mô hình**, giữ điều kiện trục và góc bổ sung cho đối chứng. Tệp K11 và K11-repeat trùng dự đoán, bằng chứng, nhật ký quyết định, chỉ khác phép đo thời gian. Dấu băm lần đầu fbf341bd…, chấm 1054b55f…, pha ba12a006…, kiểm 53019136….

## D11R → D13R · Sai lệch bắt đầu trước mạng hiệu chỉnh ở một nhóm mốc

D11R tính lại từng giao hộp từ đầu vào detector, mỗi phiếu phải thắng hai chiều và cách ứng viên kế tiếp tối thiểu 0,1. Tách đoạn khi kích hoạt lại hoặc khuyết quan sát. Tập cần giải thích gồm **cặp đoạn khác phiếu từng được ghép nhưng chưa bao giờ cùng được giữ trong hai nhóm tách rời của đầu ra**. Khác với tất cả cặp mâu thuẫn, tập này được chọn sau khi quan sát kết quả. Một người có thể góp nhiều mốc và nhiều cặp.

D12 so hai người trên sàn tái dựng tại cùng mốc. Mỗi điểm được tính gần đúng khi gần người có phiếu của nó hơn người còn lại. Cả hai đầu phải đúng. Trên R1, số mốc thỏa theo điểm đáy là 321/557, theo đỉnh ở chiều cao giả định 1,70 m là 42/557, theo trục đứng 320/511 có thể so, theo khối chiếu 285/557, sau điều chỉnh 21/557. Cặp cùng phiếu ghép tầng theo góc, ô ảnh và độ lớn hộp chỉ tìm được 195/557 đối chứng không dùng lại. Không áp mức sai khác của 195 cặp lên 362 trường hợp còn lại.

D13 đi qua đúng quy tắc `market_occlusion.OcclusionCamera.observe` rồi `retail640_residual_eval.Adjusted`. Khi hộp nguyên và tia đáy xa tâm hơn tia đỉnh quá 0,40 m, bộ cũ ưu tiên đỉnh ở cao độ 1,70 m và nhân trọng số với 0,35. Góc bị cắt đáy có quy tắc riêng. Lớp mạng chỉ dịch tối đa 0,65 m trên mỗi trục và giữ lại điểm ban đầu nếu ra ngoài miền. Quy tắc thay tia có thể làm mất phân biệt trước khi mạng nhận đầu vào. Đây chưa phải bằng chứng hai người chắc chắn sẽ được gán đúng khi bỏ quy tắc.

| Phiên | Cặp–mốc chưa tách | Cả hai đúng ở đáy | Sau quy tắc | Sau mạng | Cặp đoạn khác nhau |
|---|---:|---:|---:|---:|---:|
| Retail 0 C | 46 | 44 | 0 | 0 | 17 |
| Retail 1 | 557 | 321 | 24 | 21 | 109 |
| Retail 3 hồi cứu | 362 | 234 | 120 | 130 | 113 |

Trên R1 có 296 mốc đúng ở đáy, sai sau quy tắc và sau mạng. 423/440 lượt nguồn C1 của cặp chưa tách dùng đỉnh khi hộp còn nguyên. Ở góc khác có thể gặp chiều ngược lại. Không có cơ sở lập danh sách camera cần bỏ. Khung, phép chiếu và đồng hồ đều giữ nguyên.

### Phản biện R18 và mẫu số đã sửa

R18 tái hiện hai phiếu đổi chỗ làm quan hệ đúng sai theo tọa độ đảo ngược nhưng mã băm quan hệ cũ không đổi. D13R đối chiếu trực tiếp từng nguồn với hai đường tính phiếu, từng trạng thái dịch hộp, sau đó băm cả phiên gồm khung, đoạn, phiếu, sàn và nguồn thiếu phiếu. Kiểm trùng toàn bộ kết quả D12 và D13 trước khi xuất thêm mọi cặp đoạn. D13 chỉ liệt kê 20 đoạn lớn, D13R giữ cả số mốc rời trong một cặp đoạn.

Sai số dưới đây tính theo **nguồn–khung duy nhất trong từng tầng**, chỉ khi quy tắc suy từ đỉnh cho hộp còn nguyên được kích hoạt, đơn vị mét danh định. Một nguồn có thể xuất hiện ở hai tầng khác nhau. Với cặp cùng phiếu ở R1, 17.967 lượt tham gia cặp cho trung vị 0,418 → 0,254 m, có 10.290 nguồn–khung sau bỏ lặp. Hai mẫu số không tương đương.

| Phiên và tầng | Số nguồn–mốc | Trung vị đáy | Sau quy tắc | Sau mạng |
|---|---:|---:|---:|---:|
| R0 cùng phiếu | 2.854 | 0,417 | 0,538 | 0,257 |
| R0 khác phiếu, chưa tách | 45 | 0,302 | 1,278 | 0,743 |
| R1 cùng phiếu | 10.290 | 0,408 | 0,583 | 0,263 |
| R1 khác phiếu, chưa tách | 401 | 0,366 | 1,181 | 0,498 |
| R1 nguồn thuộc cặp chuyển từ cả hai đúng sang có đầu sai, chưa tách | 305 | 0,329 | 1,297 | 0,567 |
| R3 cùng phiếu, hồi cứu | 9.485 | 0,378 | 0,585 | 0,247 |
| R3 khác phiếu, chưa tách, hồi cứu | 213 | 0,317 | 0,869 | 0,506 |

D12 `49b250ed…` và D13 `0cec4eef…` đều lặp trùng byte. D13R `733b15ab…`. Đầu vào phiếu và tọa độ có thể cùng xuất phát từ nhãn 3D. Do đó sai số tương đối này không xác nhận độ chính xác đồng bộ, độ chính xác điểm chân theo đo đạc hay khả năng đếm người tại một cửa hàng mới. Chỉ thử can thiệp bằng dữ liệu đầu vào chưa gán phiếu trong K15.

### D13S · Phía nào của cặp bị đổi hướng

QA-R18 chỉ ra một cặp mất phân biệt vẫn có thể có một đầu gần đúng. Kiểm D13S trên mỗi cặp từ cả hai đúng ở đáy sang ít nhất một đầu sai sau mạng, so với từng trạng thái trong D13. Trên R1, 300/302 mốc chỉ một đầu chuyển sai, 2/302 mốc cả hai đầu. Tính theo lượt có 304 đầu sai, trong đó 289 dùng quy tắc suy từ đỉnh cho hộp nguyên, 8 dùng đáy và 7 cắt đáy. Bỏ lặp còn 290 nguồn–mốc, trong đó **277** dùng quy tắc trên. Trung vị sai số của 277 điểm này lần lượt 0,331 → 1,319 → 0,590 m. Số 305 ở bảng trước vẫn bao gồm điểm của phía đồng hành. R0 có 44 mốc mất phân biệt, 44 lượt sai, 37 nguồn–mốc sai. R3 có 132, 133, 108 tương ứng. Đây là tập đã chọn vì có lỗi đầu ra. Không dùng nó để đo tỷ lệ lỗi toàn camera. [Bảng D13S](../../../.cache/core2-20261222-0313/D13S-report.json) · [Mã kiểm](../../../scripts/core2/endpoint_audit.py).

### P01 và P02 · Tính độc lập với tham chiếu

Ghi riêng bốn giả thuyết cho mỗi quan sát theo mã camera, chỉ số detection, local và mốc. Khóa cả phạm vi phiên, hộp, đồng hồ, điểm gốc, trọng số, hiệp phương sai và thời điểm bắt đầu đoạn. Dấu băm chỉ chứng minh phương án không đổi **sau** khi tính. Để kiểm phép tính trước khi khóa, P02 tính lại hai đường theo quy tắc, đọc checkpoint cũ, rồi so từng phương án với P01 và đầu vào A01. QA kiểm đủ 211.037 bản ghi và 9.847 khung. Có 69.515 điểm được thử giả thuyết thay thế, 4.722 điểm ngoài miền vẫn rỗng. Hai lượt P02 có cùng dấu băm từng nhật ký và thông số. Mọi tham số cố định 640 × 360, 1,70 m, 0,40 m, 0,35 chỉ dùng để tái lập hợp đồng Retail cũ. Phần hình học chung của Core 2.0 không lấy giới hạn mặt sàn V4 cho các cửa hàng khác.

Bộ nạp Retail cũ gọi `market_fusion.on_floor` kiểm [0,16] × [0,14] trước khi kiểm miền địa điểm [0,8,5] × [0,6,54] m danh định. Điều kiện V4 không hẹp hơn miền Retail ở phía dương trong dữ liệu này nhưng có thể loại nhầm ở cửa hàng khác rộng hơn. Đây là ràng buộc kế thừa, cần thay bằng miền theo hồ sơ khi phát triển bộ chiếu mới, không sửa hồi tố bộ đối chứng.

## K16R và D15 · Khi sai số điểm giảm

Sau khi giữ nguyên bản đồ, hộp, mạng hiện hữu, thang nhiễu và đồng hồ, chỉ thử các điểm đã được đăng ký ở P02. Mỗi điểm có phiếu D16 tính một lần mỗi khung, kể cả khi cách xa hơn 0,5 m. Bảng là **sai số tới tọa độ reconstructed**. Hệ số do R0 học cho R1 và ngược lại. Mốc hồi cứu cùng recording R0, chỉ dùng hệ số học trên R1. Hai nguồn phát triển đã từng tham gia nghiên cứu cũ. Không coi đây là kiểm định trên một cửa hàng độc lập.

| Phiên | Phương án | MAE / P95 đủ điều kiện (m danh định) | Số đường giảm MAE | Tất cả điểm có phiếu trong 0,5 m |
|---|---|---:|---:|---:|
| R0 · 3.597 điểm đủ điều kiện | control | 0,352 / 0,767 | — | 16.801 / 18.299 |
| R0 | midpoint | 0,314 / 0,678 | 5/7 | 17.140 / 18.299 |
| R0 | mono | 0,293 / 0,654 | 6/7 | 17.182 / 18.299 |
| R0 | views | 0,269 / 0,571 | 7/7 | 17.343 / 18.299 |
| R0 | history | 0,271 / 0,576 | 7/7 | 17.334 / 18.299 |
| R1 · 14.028 điểm đủ điều kiện | control | 0,368 / 0,918 | — | 48.664 / 55.283 |
| R1 | midpoint | 0,283 / 0,688 | 5/7 | 50.368 / 55.283 |
| R1 | mono | 0,270 / 0,585 | 5/7 | 50.648 / 55.283 |
| R1 | views | 0,268 / 0,565 | 5/7 | 50.733 / 55.283 |
| R1 | history | 0,268 / 0,567 | 5/7 | 50.715 / 55.283 |
| R3 · 12.281 điểm đủ điều kiện | control | 0,363 / 0,915 | — | 63.348 / 68.585 |
| R3 hồi cứu | views | 0,263 / 0,598 | 7/7 | 65.222 / 68.585 |

Trên toàn bộ điểm có phiếu, MAE ở views giảm 0,208 → 0,192 m trên R0 và 0,262 → 0,237 m trên R1. Trong các điểm R1 được phép thay đổi, P01 tăng 0,179 → 0,192 m và P05 tăng 0,241 → 0,277 m. P03 giảm 0,630 → 0,365 m. Mức tăng độ chính xác trung bình không có nghĩa mọi nguồn đều đáng tin hơn. Khi thiếu lịch sử, nhánh history dùng chênh lệch đồng thuận ở mốc hiện tại, nên sai khác so với views còn gồm cả cách mã hóa giá trị thiếu.

Cả hai lần [D15](../../../.cache/core2-20261222-0313/D15-report.json) trùng byte, SHA-256 a33aa0d0…. [Chương trình](../../../scripts/core2/position_score.py) tính lại từng hệ số, đối chiếu theo khóa nguồn, thời điểm và tọa độ trong nhật ký, khớp control và midpoint với O09, kiểm cả hai bộ học bằng [fit_proof](../../../scripts/core2/fit_proof.py). Phương án views qua mục tiêu vị trí riêng. [Bằng chứng Fusion](FUSION_VALIDATION.md) bác bỏ việc đưa các điểm mới thẳng vào phân hoạch hiện tại.

## D17 · Tọa độ hợp nhất và bằng chứng phân biệt hai người

Hai lượt tại `9e2d84e` trùng bằng chứng `53c971dbdf3adcf94070ec2bf6ff3a117815cfe002e513979afde9dbaa943c20`. Đo AUC xếp cặp có hai phiếu hộp khác nhau cao hơn cặp có phiếu giống nhau, tính nửa điểm khi hòa. Các cặp đều được K01R giữ sau lọc, trùng thành viên của K14R. Bảy cách đo đều có đủ mẫu. Đơn vị là cặp camera–mốc có hai phiếu. Mỗi nhóm có thể đóng góp nhiều cặp. Đây là khả năng phân biệt có điều kiện, chưa chuyển được thành xác suất ghép sai hay AUC của toàn bộ cặp có thể tạo.

| Phiên | Số cặp | Khác phiếu | Tọa độ cũ | Đáy | Đỉnh | Giữa | Trung vị 5 cao độ | Cùng cao độ tối ưu | Khoảng cách đường 3D |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| R0 C | 14.007 | 311 | 0,645 | 0,858 | 0,614 | 0,772 | 0,827 | 0,633 | 0,639 |
| R1 | 43.111 | 1.297 | 0,590 | 0,811 | 0,594 | 0,755 | 0,776 | 0,753 | 0,765 |
| R3 hồi cứu | 61.021 | 3.224 | 0,796 | 0,819 | 0,606 | 0,777 | 0,786 | 0,723 | 0,753 |

Đáy, giữa và trung vị qua ngưỡng tín hiệu trên hai nguồn phát triển. Ở R1, 19.671 cặp không sát biên cho AUC 0,914 theo trung vị, còn 23.440 cặp có ít nhất một hộp sát biên chỉ đạt 0,692. Với đáy là 0,877 và 0,763. R3 sát biên có kết quả đảo chiều, tọa độ cũ 0,827 và đáy 0,762. Không suy rộng rằng đo ở đáy luôn tốt hơn.

Trong 10% cặp có khoảng cách đáy lớn nhất của R1, mức bao phủ lỗi là 40,09% nhưng chỉ 12,06% là cặp khác phiếu. Cắt toàn bộ sẽ tác động lên nhiều cặp có cùng phiếu. Đối với 557 cặp–mốc sai chưa từng có bằng chứng tách trong hai đoạn, phần được tìm ra bằng đáy chỉ 23,70%. O10R cho thấy cả can thiệp hoàn hảo trên phiếu cũng có thể làm đứt hành trình. Hướng tiếp theo là kiểm tra sự nhất quán theo thời gian và ghi nhận bất đồng riêng cho quyền cập nhật ID. Vẫn duy trì cách ước lượng vị trí cũ làm đối chứng.

Mã chạy `python -m scripts.core2.axis_score <A01> <thư-mục-bằng-chứng> <báo-cáo-mới.json>`. Báo cáo chi tiết có nhóm theo từng góc ghép, vùng biên và P01–P07. Mỗi cặp sai xuất hiện ở hai người. Không cộng tổng theo người để tính lại số cặp.

## D27 · Hộp ở thời điểm bị gián đoạn

[Phép đo](../../../.cache/core2-20261222-0313/D27-report.json) tại 3a5d8be, SHA-256 286f08ac… lặp trùng. Dùng D25–D26 xác định mốc có nhãn sàn và không có phiếu D16, rồi đánh giá hộp thô gần nhất trên từng camera trong số mốc có hộp tham chiếu. Các camera có thể cùng góp vào một mốc.

| R1 P06, khoảng giữa hai đầu 1.486 và 2.446 | IoU thấp | Hộp đã có phiếu thô người khác | Đủ chênh lệch theo hai chiều |
|---|---:|---:|---:|
| C2 | 871 | 867 | 0 |
| C3 | 872 | 49 | 4 |
| C5 | 802 | 737 | 49 |
| C6 | 749 | 385 | 33 |

Trong khoảng 959 khung, hai đầu cách nhau 64 giây danh định. Với C2 và C5, đa số hộp ứng viên đã có dấu hiệu thuộc về người khác. Dùng hộp này để khôi phục dễ đánh tráo nguồn. Ở C3, trung vị tỷ lệ chiều cao 45,7%, lệch đỉnh −2,0% và lệch đáy −57,4% so với chiều cao tham chiếu. Dạng lệch phù hợp với một hộp chỉ gần vùng thân trên, nhưng quá ít trường hợp vượt biên cạnh tranh để gán đúng người. Chưa thể kết luận che chân chỉ từ hộp. Trường hợp R1 P03 giữa 2.068 và 2.723 có 597/612 hộp IoU thấp ở C4 đã có phiếu người khác. Trung vị lệch đáy ở C1 và C5 trái dấu, lần lượt −26,7% và +27,8%.

Không lấy vị trí trung tâm hộp tham chiếu làm đặc trưng dự đoán. Ưu tiên kiểm điểm tiếp sàn, quan sát đầy đủ chiều cao, đối chiếu trước và sau che khuất qua camera còn bằng chứng, đồng thời giữ khả năng bỏ ngỏ. Không hạ đồng loạt ngưỡng IoU hoặc mở rộng thời gian nối.

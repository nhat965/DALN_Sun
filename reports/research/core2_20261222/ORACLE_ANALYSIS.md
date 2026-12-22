# O01–O04 · Giới hạn có điều kiện trên Retail

**Có thể giảm đổi mã mà vẫn theo sai người.** Trên Retail 1, cấp mã theo từng đoạn khớp liên tục cho 0 đổi liền nhưng chỉ đạt 28,33% Spatial IDF1 và 5.113 mốc mất mã. Nối đúng các đoạn theo tham chiếu, giữ mọi điểm sàn và mọi nhóm cũ, nâng trần lên 86,58%. Chính trần này vẫn chứa 1.079 nhóm có phiếu hộp mâu thuẫn. Các con số có dùng nhãn không phải kết quả có thể đạt trong vận hành.

## Thiết kế

Cơ sở là [Duel, cùng dữ liệu đầu vào A01](../phase2_20261222/ROOT_CAUSE_ANALYSIS.md). Phát lại từng nhánh trong tiến trình chẩn đoán. Đầu ra chỉ là bảng tổng hợp, không xuất mã hay hộp tham chiếu. Kiểm SHA-256 của A01, khớp byte đầu ra tắt với Duel trước khi diễn giải. Dữ liệu sàn và hộp là tái dựng. Phiếu D16 chỉ xác minh cặp tương hỗ có biên IoU, thiên về người dễ nhìn. Độ phủ thay đổi theo góc và mức che. Không phải mọi hộp đã gán nhãn đều nhìn thấy trọn người.

| Nguồn | Hộp local | D16 | Có chiếu | Có chiếu và D16 kèm vị trí | Nhóm xuất | Thuần và đủ phiếu | Mốc tham chiếu sàn |
|---|---:|---:|---:|---:|---:|---:|---:|
| Retail 0 C | 25.305 | 18.299 | 25.217 | 18.299 | 8.596 | 4.400 | 8.526 |
| Retail 1 | 95.002 | 55.315 | 90.823 | 55.283 | 28.246 | 11.811 | 28.264 |
| Retail 3 hồi cứu | 90.730 | 68.585 | 90.275 | 68.585 | 30.481 | 16.237 | 31.557 |

## Thay từng thành phần

Ba cột đầu là Spatial IDF1 theo phần trăm. Các cột tiếp theo là số sự kiện của **Retail 1**. Nhầm và mất là mốc bám một mã trong các cửa sổ 10 giây bắt đầu mỗi 150 khung theo Phase 2. Đổi liền khung khác đổi sau trống. Mỗi lần thay nhóm, logit hỗ trợ, prior và gán ID được tính lại theo mã gốc, trừ khi ghi rõ giữ nhóm và lọc. Không chọn ngưỡng bằng hồi cứu.

| Can thiệp | R0 | R1 | R3 | Đổi | Nhầm | Mất | Lẫn D16 |
|---|---:|---:|---:|---:|---:|---:|---:|
| Duel tắt | 85,18 | 52,59 | 53,13 | 553 | 327 | 2.145 | 1.079 |
| Chỉ tách local khi có hay thiếu phiếu | 71,50 | 57,56 | 49,79 | 601 | 361 | 2.074 | 1.079 |
| Thay khóa local bằng phiếu đang có | 66,97 | 55,53 | 52,74 | 623 | 319 | 2.335 | 1.079 |
| Thêm nội suy giữa hai phiếu giống nhau | 91,32 | 54,54 | 52,82 | 543 | 52 | 2.116 | 1.079 |
| Vị trí đã biết, cố định thành viên và lọc | 81,82 | 41,57 | 46,61 | 853 | 341 | 2.586 | 1.079 |
| Vị trí đã biết, gom lại | 90,95 | 56,85 | 65,26 | 143 | 97 | 1.225 | 72 |
| Tách nhóm lẫn, giữ nhóm thuần | 82,15 | 50,38 | 49,14 | 800 | 185 | 2.321 | 0 |
| Gom cặp có cùng phiếu, tách phần chưa biết | 57,83 | 40,51 | 42,29 | 1.504 | 386 | 4.064 | 0 |
| Tâm tham chiếu chỉ ở nhóm thuần đủ phiếu | 88,80 | 44,34 | 44,18 | 707 | 179 | 2.630 | 1.079 |
| Cấp mã theo đoạn khớp liền | 57,67 | 28,33 | 27,13 | 0 | 0 | 5.113 | 1.079 |
| Cấp mã nhãn xuyên khoảng trống | 97,14 | 86,58 | 91,86 | 0 | 0 | 1.102 | 1.079 |

Giữ nguyên ghép sàn cho hai nhánh cuối. Mỗi dự đoán không ghép được cấp mã riêng. Với TP cố định, IDTP không thể vượt TP. Trần là `2 × TP / (số dự đoán + số tham chiếu)`. Trên Retail 1, `48.928/56.510`. Không suy rộng thành giới hạn của detector mới. Tách nhóm theo D16 bảo toàn mọi token trước logit, song làm thay đổi mẫu sau lọc. Thay tọa độ và gom lại đã thêm 4.238 lượt nguồn, làm rơi 898 lượt, tác động không thể quy riêng cho phép chiếu. Phiếu hộp được ánh xạ trở lại khóa gốc trước chấm. Việc mất phiếu có thể tự cắt đoạn nên không coi local hay local_bracket là trần ID khi có nhãn đủ.

## O02/O04 · kiểm tra chéo hộp và mạng hiệu chỉnh

| Vị trí hộp | Mạng dịch tọa độ | R0 | R1 | R3 | Đổi R1 |
|---|---|---:|---:|---:|---:|
| Gốc | Bật | 85,18 | 52,59 | 53,13 | 553 |
| Thay vị trí bằng hộp D16 nếu có | Bật | 75,93 | 44,52 | 26,41 | 751 |
| Gốc | Tắt | 65,98 | 33,16 | 28,48 | 1.900 |
| Thay vị trí bằng hộp D16 nếu có | Tắt | 34,94 | 17,98 | 24,45 | 1.349 |

Nhánh `box` trong O01 đã bỏ qua mạng hiệu chỉnh. Đã sửa tên thành `raw_box` ở O03 và làm đối chứng hai yếu tố trong O02/O04. Không kết luận detector hoàn hảo làm xấu kết quả. Nhãn thay hộp có quy ước che khuất và tiếp xúc sàn chưa xác minh, không tạo detection mới và không chạy lại local tracker. Không đủ nhãn quan sát độc lập để làm oracle detection toàn phần hay phân biệt mọi lỗi hộp với sai số hình học. Giữ mạng dịch sàn làm đầu vào cố định.

## Quyết định

Ưu tiên phân hoạch không gian có lịch sử và nối lại sau mất quan sát. Đo cả ghép cặp, tỷ lệ còn nguồn sau lọc, sai số và từng quỹ đạo. Không dùng oracle làm bằng chứng đủ tin để đo thời gian khách tại kệ. Đã đối chiếu lặp 36 bảng O01/O03 và 12 bảng O02/O04, giá trị như nhau. Đã chuẩn hóa thứ tự khóa khi ghi JSON. [O03](../../../.cache/core2-20261222-0313/O03/seal.json) · [O04](../../../.cache/core2-20261222-0313/O04/seal.json) · [Mã](../../../scripts/core2/oracle.py) · [Kiểm tra hai yếu tố](../../../scripts/core2/box_oracle.py).

## O05S–O08S · Mất bao nhiêu khi buộc giữ nguyên đoạn?

Trong cấu hình G02R joint_causal trên Retail 1, chỉ nối lại đầu và cuối mã nguyên vẹn cho trần 60,9364%, đúng bằng điểm ban đầu. Cắt tại biên từng giây nâng trần có điều kiện lên 84,2183%. Mở rộng tập cạnh nối theo vận tốc đưa trần lên 86,4482%. Chênh lệch lớn nhất đến từ **khả năng sửa bên trong đoạn**. Thí nghiệm không chứng minh có thể chọn đúng các điểm cắt và cạnh nối chỉ từ ảnh.

| Phiên | Phân hoạch cố định | Nguyên mã | Cắt 1 giây | Cạnh mở rộng | Bỏ ràng buộc đường |
|---|---|---:|---:|---:|---:|
| Retail 0 C | a | 85,3456 | 96,9536 | 97,0597 | 97,4839 |
| Retail 0 C | b | 84,7268 | 94,9907 | 95,3526 | 96,2050 |
| Retail 0 C | c | 85,8384 | 95,9958 | 96,2776 | 96,8060 |
| Retail 1 | a | 60,9364 | 84,2183 | 86,4482 | 87,3015 |
| Retail 1 | b | 71,5433 | 81,2579 | 83,7174 | 85,7153 |
| Retail 1 | c | 64,8217 | 83,1295 | 85,5220 | 87,0074 |
| Retail 3 hồi cứu | a | 59,3621 | 88,4975 | 90,0497 | 92,2293 |
| Retail 3 hồi cứu | b | 55,2478 | 88,4224 | 89,8737 | 91,6748 |
| Retail 3 hồi cứu | c | 54,8655 | 88,6524 | 90,0344 | 91,9085 |

Đơn vị là phần trăm Spatial IDF1. a là G02R joint_causal, b là K03R time, c là K04R-b signed_time. Mỗi hàng có mẫu số riêng, cố định trong hàng. Ở hàng Retail 1 a, số mốc IDTP ba cột đường là 16.997, 23.491 và 24.113. Cột cuối bằng trần khi TP cố định, giữ mọi mã thừa ngoài người đã khớp. Các thuật toán K06, K07 có cách chọn biên riêng, không gán trần một giây cho chúng.

### Chứng chỉ

1. Với người i và đoạn j, đặt trọng số bằng số lần ghép sàn trong đoạn j thuộc về i. Một người nhận tối đa một đường trên đồ thị có hướng theo thời gian, cho phép đường trống. Mỗi đoạn thuộc tối đa một đường. Không thêm quan sát vào khoảng trống. Với mẫu số cố định, tối đa IDTP tương đương tối đa tổng trọng số.
2. [O05S](../../../.cache/core2-20261222-0313/O05S-report.json) giải đường dài nhất riêng từng người. Tổng các giá trị riêng cho cận trên. Khi hai người dùng chung một đỉnh, cấm đỉnh này lần lượt ở từng người tạo hai bài toán con phủ mọi nghiệm hợp lệ. Giới hạn 256 lần tách, khép 15/27 ô.
3. [O06S](../../../.cache/core2-20261222-0313/O06S-report.json) sinh cột thưa rồi tính lại cận. Với giá đỉnh không âm, trừ giá khỏi mỗi trọng số, cộng giá tất cả đỉnh một lần và tổng đường tối ưu mới của từng người. Mọi phương án hợp lệ dùng mỗi đỉnh nhiều nhất một lần, nên tổng đó chặn trên giá trị đạt được. Lượng tử giá thành số nguyên ở thang một triệu và tính lại bằng quy hoạch động. Dừng ở 96 lượt, vẫn 15/27 ô.
4. [O07S](../../../.cache/core2-20261222-0313/O07S-report.json) dùng biến luồng theo từng người và dùng chung sức chứa đỉnh, kiểm lại giá trên đồ thị gốc. Khép 22/27 ô. [O08S](../../../.cache/core2-20261222-0313/O08S-report.json) phân nhánh các đỉnh có nhiều người chia luồng phân số. Sau 30 lượt LP, khép 5/5 ô còn lại. Cận dưới từ đường khả thi, cận trên kiểm riêng. Không dùng trạng thái thành công của bộ giải để thay chứng minh.
5. R09 khóa băm theo đỉnh, đoạn, cạnh, ma trận và thứ tự để tránh kế thừa cận của đồ thị khác có cùng kích thước. Sau sửa, hai thứ tự gọi HiGHS qua 12/12 kiểm thử tích hợp tại máy. Các cận trùng 27/27 ô của chuỗi trước. QA độc lập đối chiếu chuỗi số, kiểm thử mẫu nhỏ và các ca đổi băm. Môi trường chỉ đọc của QA hạn chế đọc một số thư viện nên QA chưa tự tái giải toàn bộ dữ liệu. Dùng trình điều khiển đã ghim, không cấp cận cũ trực tiếp cho hàm giải nội bộ.

[Quy ước và nguồn](PROTOCOL.md) · [Đường có ràng buộc](../../../scripts/core2/path_oracle.py) · [Sinh cột](../../../scripts/core2/priced_paths.py) · [Luồng](../../../scripts/core2/flow_certificate.py) · [Chia nhánh](../../../scripts/core2/branch_flow.py).

## O09 · Nếu biết hướng dịch đúng trên đoạn đo

Tính sau khi khóa P02. A là tọa độ sau mạng cũ, B là đáy khi được phép đổi. Nghiệm gần tọa độ sàn x nhất trên đoạn có hệ số w bằng tích vô hướng (x−A)·(B−A) chia cho bình phương độ dài đoạn rồi chặn trong [0,1], dùng 0 khi đoạn suy biến. Hai cột ngoài cùng bên phải dưới đây dùng nhãn trực tiếp. Không xuất các vị trí đó vào bộ bám.

| Phạm vi có phiếu | Số điểm | MAE gốc A | Đáy B | Trung điểm | Đầu gần nhất dùng nhãn | Điểm gần nhất dùng nhãn |
|---|---:|---:|---:|---:|---:|---:|
| R0 đổi được | 3.597 | 0,352 | 0,468 | 0,314 | 0,262 | 0,197 |
| R1 đổi được | 14.028 | 0,368 | 0,431 | 0,283 | 0,257 | 0,170 |
| R3 đổi được, hồi cứu | 12.281 | 0,363 | 0,422 | 0,302 | 0,255 | 0,193 |
| R0 tất cả | 18.299 | 0,208 | 0,231 | 0,201 | 0,191 | 0,178 |
| R1 tất cả | 55.283 | 0,262 | 0,278 | 0,241 | 0,234 | 0,212 |
| R3 tất cả, hồi cứu | 68.585 | 0,206 | 0,217 | 0,196 | 0,187 | 0,176 |

MAE là trung bình khoảng cách Euclid trên mọi nguồn–khung đủ điều kiện, không cắt phần sai trên 0,5 m. Đơn vị mét danh định. R1 có 10.703/14.028 điểm trong bán kính 0,5 m, trung điểm đạt 12.407, oracle đoạn đạt 13.573. Ở 12.311 mốc R1 vừa có nguồn cùng phiếu vừa có đối thủ từ góc khác, 11.020 lần nguồn cùng phiếu gần hơn, tăng lên 11.547 với trung điểm và 11.974 khi dùng nhãn trên đoạn. Số lượt ở R0 lần lượt 2.867, 3.017, 3.149 trong 3.217. Mọi nguồn đủ điều kiện đều thay cùng lúc trong từng phương án.

Đây là cận trên khả năng giảm sai số trong họ đoạn này. Không phải cận Spatial IDF1 hoặc bài toán phát hiện vì điểm mới có thể làm thay đổi cả phân hoạch, support và bộ nhớ. Điều kiện triển khai K16 đạt, cần xử lý trường hợp trung điểm làm tăng MAE trên hai trong bảy đường ở mỗi phiên phát triển. Hai lượt O09 trùng băm `3d027b02…` và 2/2 kiểm tra đơn vị qua. [Bằng chứng](../../../.cache/core2-20261222-0313/O09-report.json) · [Mã](../../../scripts/core2/ray_oracle.py).

## O10R · Tách cạnh xung đột có thật sự cải thiện ID

Dùng [graph_oracle.py](../../../scripts/core2/graph_oracle.py) tại `6672a5c`. Chỉ trong thí nghiệm này, đưa cặp có phiếu D16 khác nhau vào ràng buộc cấm cùng nhóm. Giữ nguyên tia, các chi phí khác, mạng support, bộ quản lý nhân quả và lượt ngoại tuyến. Phương án `within` không cho đổi thành viên qua nhóm khác. Phương án `repartition` cho giải lại toàn đồ thị. Kết quả dùng nhãn xóa khỏi thư mục tạm của riêng tiến trình sau chấm. Chỉ lưu số tổng, phép kiểm và phân tích theo đường. Đối chứng khớp cả dữ liệu đầu ra, lịch sử và bộ đếm.

| Phiên | Cách giải | Cặp sai | TP cặp | Giữ nguồn có phiếu | FP sàn | FN sàn | Spatial IDF1 nhân quả / sau phiên | Đổi sau phiên | Nhầm / thiếu sau phiên |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| R0 C | đối chứng | 311 | 13.696 | 17.668 | 173 | 254 | 82,68% / 90,78% | 9 | 8 / 150 |
| R0 C | trong nhóm | 0 | 13.695 | 17.401 | 193 | 324 | 81,97% / 90,31% | 21 | 15 / 197 |
| R0 C | giải lại | 0 | 13.758 | 17.465 | 184 | 303 | 82,25% / 90,58% | 14 | 15 / 188 |
| R1 | đối chứng | 1.297 | 41.814 | 53.017 | 3.171 | 3.913 | 60,94% / 72,75% | 139 | 100 / 1.048 |
| R1 | trong nhóm | 0 | 41.809 | 52.420 | 3.364 | 3.909 | 61,94% / 73,33% | 260 | 117 / 1.486 |
| R1 | giải lại | 0 | 42.315 | 52.757 | 3.214 | 3.918 | 60,93% / 66,32% | 154 | 538 / 1.259 |
| R3 hồi cứu | đối chứng | 3.224 | 57.797 | 66.608 | 1.423 | 3.333 | 57,20% / 60,22% | 238 | 953 / 2.222 |
| R3 hồi cứu | trong nhóm | 0 | 57.714 | 64.936 | 1.463 | 3.200 | 57,34% / 53,11% | 244 | 1.001 / 2.484 |
| R3 hồi cứu | giải lại | 0 | 58.903 | 65.869 | 1.422 | 3.034 | 58,78% / 49,69% | 198 | 1.151 / 2.471 |

Mọi cặp và số nguồn trong bảng là sau lọc. Nhầm, thiếu thuộc các cửa sổ 10 giây. Riêng R3 chỉ đếm phần có nhãn. FP và FN sàn tính trên cả phiên. Điểm sau phiên R1 khi tách trong nhóm tăng 234 IDTP, trong đó riêng P02 tăng 340. Bỏ phần tăng của P02 thì giảm 106 IDTP. P02, P03, P06 và P07 tăng lần lượt 31, 27, 28, 36 lần đổi. Số đoạn gián đoạn theo bộ chấm tăng 73 → 90, số mã cấp tăng 146 → 172. Sửa toàn bộ mâu thuẫn hộp quan sát được vẫn có thể phá chuỗi đã theo đúng. Cặp trống phiếu chưa được giải quyết. Chưa biết toàn bộ danh tính thật hay vị trí thật của mọi nguồn.

Ở R1, lợi ích chấm sàn của tách trong nhóm chỉ là 4 FN bớt đi so với 193 FP tăng thêm. Giải lại toàn bộ còn làm mất 1.224 IDTP trên P05. Cần đo riêng dự đoán chủ danh tính, quyền cập nhật lịch sử và phép đo không gian. Không dùng 73,33% làm điểm ứng viên hay cận trên toàn kiến trúc.

Thực thi `python -m scripts.core2.graph_oracle <A01> <thư-mục-bằng-chứng> <json-mới>`. [Kết quả](../../../.cache/core2-20261222-0313/O10R-report.json) `e5eed541c96be50c20fa85d6f8fb294dcc9d310ea796fa808da5bf8ce1062c1d`. Lần O10 dừng vì kiểu khóa camera Python và JSON khác nhau. O10R chỉ chuẩn hóa khóa, kiểm đầy đủ điểm số sau chuẩn hóa.

## O11 và O11BR · Có thể sửa bao nhiêu cặp mà vẫn giữ số nhóm

Dùng cùng A01, phân hoạch K01R, giữ thời gian và tập nguồn sau lọc. Xét hai nhóm khác nhau cùng khung, mỗi nhóm mới có tối đa một nguồn trên mỗi góc. Xét mọi cặp trong từng nhóm theo Graph. Giải tổ hợp các động tác rời nhau có tổng lợi ích lớn nhất. Tính lại điểm support của **toàn bộ** khung vì thay tâm có thể đổi điểm nhóm bên cạnh. Đếm FP là cặp khác phiếu D16 cùng nhóm. Không có phép gán khách hàng thực địa ở đây.

| Phiên | FP gốc | Đổi cùng góc | Thêm dời một nguồn | Phân đôi tùy ý | Dời hoặc đổi, giảm ròng | Cận nới lỏng của dời hoặc đổi |
|---|---:|---:|---:|---:|---:|---:|
| R0 C | 311 | 5 | 66 | 66 | 70 | 72 |
| R1 | 1.297 | 128 | 708 | 741 | 722 | 769 |
| R3 hồi cứu | 3.224 | 220 | 1.037 | 1.121 | 1.108 | 1.190 |

Ba cột đầu sau FP gốc chỉ cho bỏ FP mà không thêm FP mới, TP không giảm trên mỗi động tác. Cột giảm ròng cho phép đổi một cặp FP lấy bớt nhiều cặp FP hơn. R1 bỏ 734 và phát sinh 12, thêm 380 TP và mất 7 TP, đồng thời thêm 618 và bỏ 664 cặp chưa đủ phiếu. Cột cuối giữ mọi điều kiện cạnh và nguồn, bỏ điều kiện TP và dấu support. Lợi ích FP đếm được cộng theo hai nhóm rời nhau. Trên miền nới lỏng bỏ được phép sửa có lợi ích không dương mà không làm mất tính khả thi, nên đây là cận trên đối với số FP đã biết có thể giảm ròng của K18. Không phải cận cho Spatial IDF1.

R25 chỉ ra giới hạn của O11 bằng phản ví dụ bốn nguồn khác phiếu. Chuyển một quan sát từ nhóm ba sang nhóm một có thể giảm 3 FP xuống 2 trong khi tạo FP mới. O11BR khớp từng tổng cột thứ ba của O11 và mở rộng bằng hai cột cuối. Thử O11B thoát 1 do mở nguồn nhãn trong ngữ cảnh cấm. Bản sửa c50c978 cấp nhãn riêng cho oracle, giữ khóa đọc nhãn trong Graph. Hai lượt O11BR thoát 0 trùng từng byte [312e93a3](../../../.cache/core2-20261222-0313/O11BR-report.json). O11 tại 14babe5 cũng trùng hai lượt [fc9fd3ae](../../../.cache/core2-20261222-0313/O11-report.json). Không ghi quyết định oracle vào tệp dự đoán.

## O12 và O13 · Giới hạn của nối đoạn qua khoảng trống

[O12](../../../.cache/core2-20261222-0313/O12-report.json) d50c58a, f6cf74fb… và [O13](../../../.cache/core2-20261222-0313/O13-report.json) a3a9cf5, 95776690… đều chạy hai lần trùng byte. QA R27 đối chiếu độc lập 36 miền, 84 cận theo người. Mẫu số Spatial IDF1 cố định, chỉ gán lại mã cho điểm của K14R stable. Các cận dùng nhãn khi chấm đường tối ưu. Không đưa nghiệm vào dự đoán.

| Phiên | K14R thực đo | O12 nguyên mã | Tách lúc bàn giao | Một đoạn nguồn suốt khối | Tách theo giây |
|---|---:|---:|---:|---:|---:|
| R0 C | 90,7784% | 95,9048% | 95,9519% | 95,9519% | 97,2718% |
| R1 | 72,7530% | 80,8626% | 85,0249% | 86,3120% | 86,5343% |
| R3 hồi cứu | 60,2216% | 61,1398% | 71,0542% | 78,7269% | 90,0497% |

O12 khép cận trên và dưới cho 36/36 tổ hợp. Cạnh **mới** trong bảng tối đa ba giây. Các cạnh gốc được giữ dù quá thời hạn. Ở R1, chuyển sang 10 giây chỉ thêm một IDTP mỗi cách tách bàn giao và một nguồn suốt khối. Vì thế chưa có lý do kéo dài cửa sổ nối. Tuy nhiên cận chung có thể tận dụng các đoạn trung gian của người khác. R27 đếm được 27 cạnh gốc dài trên ba giây trong cách tách theo giây ở R1, 13 cạnh nằm trong khoảng mất khớp dài của P06.

O13 kiểm từng người độc lập. Tổng tối đa riêng có thể dùng trùng đỉnh. R1 chia theo giây đạt tổng riêng 24.161 trong khi nghiệm chung chỉ 24.137 IDTP. Không dùng tổng riêng làm kết quả chung.

* R1 P06 khi giữ nguyên mã cần qua 7 mốc ghép sàn người khác và 21 mốc không phiếu để đạt 2.995 IDTP. Cấm đỉnh trung gian không khớp P06 thì còn 1.556. Khi tách theo nguồn suốt khối, 8 đỉnh trung gian có 24 mốc thiếu phiếu và một phiếu thuận. Đòi cầu có phiếu hợp lệ vẫn chỉ đạt 1.556.
* R1 P02 và P07 theo nguồn suốt khối đạt 3.851 và 3.887 ngay cả khi cấm đỉnh không có mốc khớp đích, nhưng trong các đỉnh được giữ vẫn còn 5 và 37 mốc khớp người khác.
* R0 C P07 từ 671 lên 1.106 phụ thuộc vào đỉnh trung gian thiếu phiếu. Mất khớp liên tiếp dài nhất trên một đường tối ưu không đồng nghĩa độ dài khoảng mất khớp ban đầu. R1 bàn giao tự do có thể kéo dài 1.003 khung dù khoảng gốc dài nhất 959.

Hệ quả là cần kiểm chứng cứ cả hai đầu lẫn bên trong đoạn. Chỉ ràng buộc thời gian tại từng cạnh mới không chặn được một chuỗi cầu yếu. Thử K19 trên đường đồng thuận có kiểm chuỗi và báo riêng các lần nối chưa đủ bằng chứng.

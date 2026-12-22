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

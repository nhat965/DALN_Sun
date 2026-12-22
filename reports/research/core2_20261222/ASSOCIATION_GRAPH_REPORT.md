# Đồ thị liên kết nhiều camera

## Bài toán

Một camera cho một tập hộp trên cùng khung, mỗi hộp có thể thiếu điểm sàn. Cùng số local giữa các góc không tạo cạnh. Với quan sát đã chiếu, tìm phân hoạch cực đại tổng lợi ích các cặp trong từng nhóm. Cạnh mâu thuẫn cấm hai nguồn nằm trong cùng nhóm, kể cả khi có đường gián tiếp qua một nguồn thứ ba. Có thể để một quan sát thành nhóm đơn. Ràng buộc bắt buộc chỉ được co khi toàn bộ bao đóng tương thích. Không dùng D16 làm ràng buộc khi dự đoán.

Bộ giải [partition.py](../../../packages/core2/partition.py) tách thành phần liên thông, chọn clique chứa đỉnh đầu và giải tập đỉnh còn lại bằng quy hoạch động ghi nhớ. Trường hợp xấu tăng theo hàm mũ, do đó dùng ghép tham lam kiểm toàn bộ cặp khi thành phần quá 13 đỉnh. K04 dùng [multicut.py](../../../packages/core2/multicut.py) khi cạnh có thể âm. Phân biệt liên kết trong một khung với gán quỹ đạo một đối một theo thời gian. Hungarian chỉ áp dụng cho bước phù hợp loại thứ hai.

## D10 · Tín hiệu tách theo lịch sử hai phía

Đối chứng K07 peer_duel giữ nguyên thành viên nguồn của G01R joint. Mỗi hàng sau là **cặp–khung** trong nhóm sau lọc. Đếm cặp hai phiếu khác người, cùng người, rồi cặp thiếu ít nhất một phiếu. Hai góc nhìn cùng người có thể có nhãn hộp không nhất quán khi áp sát. Chưa xác định được độ chính xác tuyệt đối của các phiếu.

| Phiên | Mọi cặp | Có đối thủ trước | Có đối thủ hai phía | Hai phía cùng ánh xạ hai mã |
|---|---|---|---|---|
| Retail 0 C | 311 / 13.696 / 8.779 | 159 / 1.017 / 879 | 124 / 357 / 311 | 124 / 336 / 264 |
| Retail 1 | 1.297 / 41.814 / 32.832 | 474 / 3.851 / 4.823 | 292 / 1.230 / 2.254 | 201 / 633 / 1.555 |
| Retail 3 hồi cứu | 3.224 / 57.797 / 31.624 | 2.103 / 6.504 / 8.580 | 1.538 / 2.695 / 4.774 | 1.385 / 1.932 / 3.860 |

Đối thủ là lúc hai đoạn đang xét nằm trong hai nhóm được giữ, có ít nhất một camera quan sát hai nguồn riêng, mỗi nguồn thuộc một trong hai nhóm. Cửa sổ ba giây mỗi phía. Cặp có cùng phân công hai đường đi ở cả hai đầu chỉ phát hiện 201/1.297 phiếu mâu thuẫn R1. Trong phần đủ phiếu, chỉ 201/834 cảnh báo trùng phiếu mâu thuẫn. Trên R1 có 225 cặp đoạn từng lẫn, 557 mốc lẫn nằm ở cặp chưa bao giờ tách, 334 mốc ở cặp lúc cùng phiếu lúc khác phiếu. Hai cặp đóng góp 87 và 50 mốc lẫn lớn tại C1–C2 chưa bao giờ được giữ riêng. Cần kiểm thêm sai số hệ thống và vùng chồng hộp. **Không cắt toàn bộ cặp chỉ bằng lịch sử.**

[History](../../../packages/core2/witnesses.py) tách khóa sau khi đứt hoặc tái kích hoạt, chỉ cho phép truy vấn hai nguồn cùng nhóm tại mốc đang xét. [D10](../../../scripts/core2/witness_score.py) kiểm trực tiếp tổng với K07, mã thoát 0, dấu băm e15b38a1…, ba kiểm thử nhỏ qua. Đây là chẩn đoán có dùng nhãn sau dự đoán. Các cửa sổ chồng lấn không tạo mẫu độc lập.

## D11 · Khi hộp và vị trí sàn đưa ra tín hiệu khác nhau

Trên tập K13 stable, kiểm lại thành viên nhóm, tâm và điểm nguồn với K07 peer_duel. Bản ghi [ballot_stability.py](../../../scripts/core2/ballot_stability.py) tái tạo từng phiếu D16 ở vị trí ban đầu. Dịch riêng hộp local 3 px sang trái, phải, trên, dưới. Hộp nhãn và đối thủ giữ nguyên. Mỗi cặp được tính ổn định khi cả hai nguồn đều qua cả bốn phép thử và cùng nhãn ban đầu. Không trừ các cặp kém ổn định khi chấm. Dữ liệu mô tả số cặp–khung đã qua support.

| Phiên | Cùng phiếu, ổn định / tổng | Khác phiếu, ổn định / tổng | Có góc thứ ba cùng thấy cả hai / khác phiếu | Cả hai điểm gần người của chính phiếu hơn / khác phiếu |
|---|---:|---:|---:|---:|
| Retail 0 C | 12.030 / 13.696 | 229 / 311 | 119 / 311 | 110 / 311 |
| Retail 1 | 36.752 / 41.814 | 801 / 1.297 | 465 / 1.297 | 220 / 1.297 |
| Retail 3 hồi cứu | 51.421 / 57.797 | 1.876 / 3.224 | 1.488 / 3.224 | 1.743 / 3.224 |

Góc thứ ba phải có hai phiếu tương hỗ khác nhau, đồng thời, cho đúng hai người đang xét. So độ gần trên sàn chỉ so giữa hai ứng viên này, kể cả hòa. Trong nhóm cặp khác phiếu, không có phiếu nào chuyển sang người khác sau dịch. Phần kém ổn định có ít nhất một lần không đủ phiếu. Trong tất cả các nguồn bao gồm cặp khác và nhóm đơn có 5 phiếu đổi trên hồi cứu, không có ở hai phiên phát triển.

Trong 557 mốc chưa tách lần nào trên Retail 1, chỉ **21** thỏa quan hệ gần người của chính phiếu ở cả hai điểm, **323** vẫn có hai phiếu ổn định. Cặp hai đoạn C1–C2 đóng góp 87 mốc có khoảng cách trung vị sau chiếu 0,150 m, trong khi hai người theo sàn cách 0,702 m. Cặp C1–C2 khác có 50 mốc, hai khoảng cách lần lượt là 0,081 và 0,442 m. Cả hai cặp đều thiếu góc thứ ba có đủ hai phiếu trong mọi mốc tranh chấp. Trên Retail 0, một cặp C3–C6 có 51 mốc, khoảng cách giữa hai điểm sau chiếu 0,220 m nhưng khoảng cách sàn tham chiếu tới 1,384 m. Các đơn vị là mét danh định.

Chưa thể quy sai khác hoàn toàn cho hộp, bộ bám hay phép chiếu. Tín hiệu có thể không độc lập vì hộp tham chiếu được dựng từ 3D. Giảm bán kính ghép toàn cục sẽ vẫn bỏ sót những cặp sai rất gần và làm tách người ở các cặp đúng cách nhau nhiều hơn. Cần đo riêng nguồn hình học chưa hiệu chỉnh, tia từ nhiều chiều cao, chuyển động của từng góc và che khuất. SHA-256 D11 `6aea4247223fbcccbce4678800a8462eb78ba5767e98e4c5564bf14927c1c5c9`. Ba phép kiểm tổng hợp phân biệt mất phiếu, chuyển phiếu và thiếu nguồn, mã thoát 0.

## K18 · Sửa thành viên giữ số tâm và tập nguồn

Giữ tập cạnh Graph của K01R. Cho phép đổi hai quan sát cùng góc hoặc chuyển một nguồn giữa hai nhóm đã qua support. Bắt buộc đủ cạnh trong mỗi nhóm đích, không trùng camera, không thay thành viên nhóm rớt. Giải tối đa tổng lợi ích FP kỳ vọng trên các phép sửa không trùng nhóm rồi kiểm lại toàn bộ dấu support, kể cả nhóm lân cận. Tâm được tính lại bằng đúng công thức robust. Tọa độ nguồn giữ nguyên. Các mã ở đường nhân quả chỉ dùng đến khung hiện tại. Đường ngoại tuyến tính lại cả G04, điểm đồng thuận và sửa đoạn từ đầu ra mới.

Điểm q từ hồi quy logistic với hai lượt fit trùng băm trên mỗi recording. R0 C dùng hệ số từ R1. R1 dùng hệ số R0 C. R3 cùng recording với R0 C, chỉ đánh giá hồi cứu bằng hệ số R1. Chưa có cửa hàng độc lập. Nhánh xy có điểm cạnh nền chứa quá khứ. R25 tái hiện với hai vị trí hiện tại bằng nhau, điểm cạnh từ 1 xuống 0,55 khi khoảng cách cũ từ 0 lên một bán kính. axis thêm hình học tia, past thêm lịch sử riêng của đoạn, steady đòi cùng cặp được gỡ và được thêm theo hai tập chữ ký ở bước trước. Mức cải thiện của past là tác động biên của các cột bổ sung.

### D22 · Điểm trên mẫu được lựa chọn

| Phiên | Cặp có phiếu / tổng | AUC xy / axis / past | Brier past / hằng | ECE past tổng / trong / giữa nhóm | q trung bình giữa nhóm / tỷ lệ cùng phiếu |
|---|---|---|---|---|---|
| R0 C | 15.827 / 26.078 | 0,912 / 0,947 / 0,949 | 0,0468 / 0,1127 | 3,65 / 6,07 / 16,23% | 24,96 / 8,74% |
| R1 | 52.829 / 98.952 | 0,865 / 0,942 / 0,942 | 0,0725 / 0,1545 | 3,55 / 5,40 / 20,88% | 33,58 / 12,70% |
| R3 hồi cứu | 76.862 / 123.069 | 0,901 / 0,943 / 0,944 | 0,0754 / 0,1733 | 3,51 / 2,67 / 26,73% | 40,00 / 13,27% |

AUC theo thứ tự 1−q để tìm khác phiếu, nửa điểm khi hòa. ECE 15 khoảng đều. Hằng dùng tỷ lệ cùng phiếu ở recording học. Đơn vị là lượt cặp theo từng khung. Cạnh trong và ngoài nhóm chịu hiệu ứng lựa chọn. R1 có q trung bình 81,50% trên toàn bộ cặp được chấm, gần tỷ lệ thực 81,49%, che khuất sai số ở nhóm cạnh ứng viên. Không coi q là xác suất ghép đã hiệu chuẩn.

K18 past trên R1 thực hiện 395 lần sửa, thay 790 tâm nhưng không đổi tọa độ nguồn. Bỏ 98 FP, thêm 61 FP. Bỏ 96 TP, thêm 75 TP. Thêm 675 cặp chưa được xác nhận. Chỉ 16 thao tác có đủ phiếu trên tất cả cặp thay đổi, 5 thao tác giảm FP và không giảm TP trong số đó. Trong 557 lượt ghép sai ở các cặp đoạn chưa từng đồng hiện ở hai nhóm khác nhau trong đối chứng, chỉ tách được 14. Những lượt này có thể bao gồm đoạn rất ngắn. Không suy diễn số người. Số nhóm có phiếu lẫn giảm 775 → 774. Đích sửa sai trên dữ liệu đã có nhãn khác với đích tăng Spatial IDF1.

[R26](../../../.cache/core2-20261222-0313/R26.md) xác nhận cách tính ECE và giới hạn O11BR, lưu ý trường phụ replacedByUnknown cần kiểm giảm FP ròng. Điểm công bố không dùng trường phụ đó. Các bảng gốc [D22](../../../.cache/core2-20261222-0313/D22-report.json), [D23](../../../.cache/core2-20261222-0313/D23-report.json) và [D23R](../../../.cache/core2-20261222-0313/D23R-report.json) lưu đầy đủ phân bố, các nhóm camera, quỹ đạo, chuỗi không đủ phiếu và 150 pha.

### D22B · Sau bước chọn cực đại

Trường replacedByUnknown lịch sử của D22 có thể đếm cả trường hợp gỡ một FP rồi thêm một FP khác. Đối chiếu mới đòi số FP giảm ròng, có thêm cặp thiếu phiếu, không tăng TP qua cặp mới. Chỉ coi là cùng xuất hiện. Số đếm past là 0 → 0 ở R0 C, 9 → 9 ở R1 và 29 → 24 ở R3. R26 đã giúp phân biệt trường hợp này. Hai lượt D22 trùng c32eb18a…, hai lượt [D22B](../../../.cache/core2-20261222-0313/D22B-report.json) tại 8ce99d0 trùng 19c7177e…, mã thoát 0. Không thay tập dự đoán hoặc công thức chấm.

| Cạnh mới của past ở các động tác đã nhận | Có phiếu | Thiếu phiếu | q trung bình có phiếu | Tỷ lệ cùng phiếu |
|---|---:|---:|---:|---:|
| R0 C | 39 | 41 | 89,4% | 82,1% |
| R1 | 136 | 675 | 79,9% | 55,1% |
| R3 hồi cứu | 610 | 858 | 83,8% | 65,6% |

Đếm mỗi cạnh một lần trong từng khung và từng tầng. Sàng lọc theo lợi ích cực đại chọn một tập con có phân bố khác dữ liệu huấn luyện. Chưa biết cơ chế thiếu nhãn có phụ thuộc độ khó hay không. Không ngoại suy mức chính xác của 136 cặp ra toàn bộ 811 cặp mới.

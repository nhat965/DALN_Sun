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

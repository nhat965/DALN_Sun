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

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

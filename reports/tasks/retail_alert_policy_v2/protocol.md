# Phân bổ tối đa 10 lượt kiểm tra trong ngày

Đăng ký trước khi đo chính sách v2. [Cấu hình thực nghiệm](../../../configs/research/retail-alert-policy-v2.json) có SHA-256 `ef6b8bc4e696b8c187c34f38a7f85b092b5dc5f2d0e1de0c3af2df880cc7922b`. Điểm xuất phát là PR #16 ở `73572e00b2abd577b0b8a1e635c06999ea69b345`.

## Câu hỏi và mẫu

Nếu dành lượt cho các giờ có nhiều rủi ro trong tuần trước, mỗi ngày một cửa hàng có thêm bao nhiêu đợt được báo sớm và bớt bao nhiêu báo sai? So sánh chính là P2 trừ P0. P1 và P3 là đối chiếu phụ. Đối chứng im lặng có cùng mẫu số. Giữ mọi ngày, kể cả ngày không phát việc.

Dùng riêng train FreshRetailNet-50K, ngày 0 là 28/03/2024. Dữ liệu này đã tham gia phát triển v1 nên mọi kết luận trên đó là **RETROSPECTIVE_ONLY**. Tuần bắt đầu tại ngày 35, 42, 49 dành cho phát triển. Ngày 56 và 63 dùng tái lập phép đo cũ. Khóa hai tuần 70 và 77 để đối chiếu trên đủ SKU của từng cửa hàng. Tập eval v1 không tham gia. Mọi nguồn mới cần đăng ký và kiểm tra độc lập trước khi chấm.

Với ngày đầu tuần d, học LightGBM theo v1 trên [7,d−7), chọn ngưỡng F1 với bước 0,01 trên [d−7,d) ở nhóm cửa hàng có phần dư 3 khi chia 13. Hòa thì lấy ngưỡng cao hơn. Lập lịch riêng từ toàn danh mục của từng cửa hàng trong tuần trước. Phát lại [d,d+7). Nhãn 3 ô hoàn tất trong ngày. Báo cáo thêm nhóm chia hết cho 11 và không thuộc nhóm chọn ngưỡng, sau khi kiểm không giao với tập học.

## Quy tắc tại cuối từng ô

Chỉ dự báo khi nhãn đang có hàng ở ô 06 đến 18, trong khung [06,22). So sánh điểm và ngưỡng dạng float32. Xếp giảm theo điểm rồi tăng theo SKU. Chặn trùng từ lần cấp việc đến đầu ô thứ ba sau đó, hoặc đến khi quan sát hết hàng rồi có lại. Mỗi ngày bắt đầu lại. Dữ liệu thiếu không mang nghĩa doanh số 0. Trạng thái thiếu nhãn hoặc chưa đến hạn không tính vào báo sai.

| Chính sách | Quy tắc |
|---|---|
| P0 | Có đủ 10 lượt từ đầu ngày. |
| P1 | Trần lũy kế tại mốc i là ceil(10 × i / 13). |
| P2 | Mỗi giờ có trọng số 1 cộng tổng điểm đủ ngưỡng cùng giờ của tuần trước. Trần bằng 10 nhân tỷ trọng lũy kế rồi làm tròn lên. |
| P3 | Với r lượt còn lại, lấy điểm lớn thứ 7r trong các cực đại đủ ngưỡng theo ngày và SKU ở các ô muộn hơn của 7 ngày trước. Nếu thiếu, dùng ngưỡng chung. Xét lại sau mỗi lần cấp. |

Lượt chưa dùng được giữ trong ngày. Thiếu lịch sử thì chuyển sang P1 và ghi lý do. Với P3, dưới 10 cặp ngày và SKU đủ ngưỡng cũng chuyển P1. Không nhìn lượng ứng viên còn lại trong ngày đang phát. Mô hình phụ dự báo riêng lần hết đầu ở ô +2 hoặc +3 chỉ đổi thứ tự xét theo công thức đã đăng ký.

## Hậu kiểm và quyết định

Ghép một dự báo với ô hết đầu tiên trong ba ô tiếp theo. Mỗi đợt chỉ được ghi công một lần. Chênh 1 ô là sát giờ. Chênh 2 hoặc 3 ô là sớm, còn ít nhất một ô trọn ở giữa. Các mức này không đo thời gian can thiệp vật lý. Báo cáo đợt ở đầu ngày, đợt không có mốc hợp lệ và đợt sau một đợt khác trong cửa sổ riêng.

Dùng 2.000 mẫu bootstrap ghép cặp theo cửa hàng, seed 23017, giữ nguyên mọi ngày và cùng chỉ số cho mọi chính sách. Báo khoảng phân vị 95% và từng tuần. P2 chỉ đạt tiêu chí khi cận dưới thay đổi đúng sớm trên ngày-cửa hàng lớn hơn 0, cận trên thay đổi báo sai không quá 0, không trùng, không vượt lượt, không rò rỉ tương lai và khớp kiểm chéo. Trên 50K mức tối đa là **CANDIDATE_RETROSPECTIVE**. Giữ v1 và đối chứng P0 làm mặc định. Toàn bộ công việc là mô phỏng nghiên cứu trên nhãn do bên phát hành cung cấp.

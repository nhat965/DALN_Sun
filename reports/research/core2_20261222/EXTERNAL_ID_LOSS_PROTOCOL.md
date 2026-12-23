# EXT-D26 · Tách phần mất IDTP và mức phụ thuộc từng quỹ đạo

Đặt giả thuyết sau X01–03 và D13–23 ngày 23/12/2026. K19 có thể làm giảm số lần đổi nhờ gắn nhiều đoạn của cùng một người, đồng thời buộc nhiều người khác nhau tranh cùng mã. Khi đó số lần đổi CLEAR giảm nhưng IDF1 vẫn giảm. Cần phân biệt tổn thất do thiếu khớp, phân tán hỗ trợ trên nhiều mã và ràng buộc một đối một. Kiểm độc lập bằng tổng số học và phép gán. Không thay bộ chấm. Không dùng kết quả chọn thuật toán, detector hoặc tham số.

## Phạm vi

Phát lại riêng nguồn thực từ [X01, X02, X03](EXTERNAL_PROTOCOL.md), [D19](EXTERNAL_ATTRIBUTION_PROTOCOL.md) và [D22](EXTERNAL_MECHANISM_PROTOCOL.md). Giữ riêng từng phiên của 11 clip có XML, CITIC Y9, WILDTRACK, MOT17-04, MOT17-11 và hai nhánh của cùng MOT20-03. Chỉ báo gộp theo tập khi cùng giao thức. Không chấm bốn MP4 thiếu GT. Trên từng nguồn cần khớp băm dự đoán đã khóa trước khi tính ma trận. Hai lượt băm trùng. Không lưu hỗ trợ theo mã, ID thật hoặc từng quỹ đạo cá nhân của các tập bị hạn chế. Lưu phân bố gộp và khoảng cực trị.

So Duel, K01R, K14R, K19, Duel + K19. Giữ mật độ và thời gian gốc. [TrackEval](https://github.com/JonathonLuiten/TrackEval/tree/12c8791b303e0a0b50f753af204249e622d0281a) MIT, Identity theo Ristani và cộng sự, phép gán tuyến tính như [nhật ký nguồn](RESEARCH_LOG.md). Dùng đúng ghép sàn 0,5 m từng mốc của X02–03, tách với ma trận mọi cặp hộp đạt IoU 0,5 trong Identity đã tiền xử lý theo từng nguồn. MOT17 giữ quy ước pedestrian của TrackEval, MOT20 giữ mặt nạ D16. Không quy số mốc không có cạnh thành FN của CLEAR.

## Định nghĩa

Với mỗi quỹ đạo tham chiếu i, gọi nᵢ là số vị trí có nhãn. Sᵢⱼ đếm số mốc hỗ trợ cặp quỹ đạo i và mã dự đoán j. Gọi hᵢ là số mốc có ít nhất một mã đủ điều kiện, mᵢ là giá trị lớn nhất trong hàng Sᵢ. Tính tổng n, h và m, rồi tìm tổng IDTP tối ưu T với gán một đối một giữa hàng và cột. Cho phép chọn không ghép. Cần khớp chính xác T với IDTP cũ hoặc tái tạo đúng IDF1 bằng 2T/(n+số dự đoán) khi bảng trước chỉ có tỷ lệ. Phân rã n−T như sau.

1. n−h là số mốc không có hỗ trợ theo điều kiện ghép.
2. h−m là phần hỗ trợ một người không thể giữ bằng một mã duy nhất, kể cả khi bỏ ràng buộc tranh mã.
3. m−T là phần phải nhường để thỏa ràng buộc một mã cho tối đa một người trong một phiên. Đây là chi phí cạnh tranh, chỉ báo lẫn mã. Khi có nhiều hộp đủ IoU cho một đích, không tự gọi mọi trường hợp là gộp nhầm.

Với mỗi hàng, tối ưu hai lần theo thứ tự ưu tiên. Giữ T tối ưu rồi cực tiểu hoặc cực đại phần đóng góp hàng đó. Hệ số nhân lớn hơn mọi giá trị có thể của một hàng bảo toàn thứ tự. Chỉ tính một người chắc chắn tăng hoặc giảm nếu hai khoảng không chồng nhau, tách bất định do đồng hạng. Khi bỏ một quỹ đạo, tối ưu lại phép gán với các hàng còn lại. Báo khoảng thay đổi số IDTP sau khi bỏ lần lượt từng người so với Duel, và so K19 với K14R. Đây là kiểm tra ảnh hưởng lên số đếm trên kết quả cố định, không phải huấn luyện lại hay bỏ người khỏi video, không ước lượng tập mù.

Nếu chi phí cạnh tranh tăng lớn hơn lợi ích thu gom hỗ trợ trên mỗi người trong cả hai đầu vào MOT20 và hai phiên MOT17 thì xem đây là cơ chế suy giảm có thể tái hiện. Kiểm chiều ngược lại trên CAVIAR. Trên WILDTRACK tách rủi ro do số dự đoán dư và do mất IDTP. Không coi cùng người ở hai góc là hai phép lặp độc lập.

# D28 · Độ nhạy khi bỏ cả cảnh CAVIAR

Đăng ký ngày 23/12/2026 sau khi xem D18, D24 và D26. Trên dữ liệu đã khóa, chưa biết chênh lệch khi bỏ cùng lúc hai góc ở các tình huống ngắt. Đây là kiểm bổ sung, không đổi mô hình hoặc bộ chấm. Theo [giao thức](EXTERNAL_PROTOCOL.md), [tổn thất danh tính](EXTERNAL_ID_LOSS_PROTOCOL.md) và TL27 trong [nhật ký](RESEARCH_LOG.md).

Mỗi cảnh có thể gồm nhiều video rất giống nhau. Dùng chính tám nhóm tên của [D12](CAVIAR_SCENES.csv) trên 11 clip. Bỏ lần lượt trọn một nhóm, kể cả khi có cả hai đuôi cor và front. Không nối mã qua clip và không giả định những nhóm còn lại độc lập thống kê. Không dùng MP4 thiếu nhãn. Chỉ đọc các bảng đã khóa, không đọc ảnh, không chạy lại detector.

So K19 với Duel trong sáu tình huống đã đăng ký trước đây gồm sạch, mất nửa giây, một giây, mất B+1 toàn ảnh, trái và phải. Cộng IDTP, IDFP, IDFN theo clip trước khi chia. Đo thêm chênh tổng đổi BOX-T, chênh nối sai có chứng cứ quanh các cửa sổ, tổng cặp có nhãn và số thiếu nguồn. Trên mẫu sạch đối chiếu IDF1, IDSW với D12 và tổng ba thành phần mất IDTP với D26. Kiểm băm rồi chạy hai lần. Giữ kết quả đủ 54 dòng.

Chỉ gọi là lợi ích IDF1 bền với phép bỏ cảnh ở từng điều kiện nếu chênh IDF1 dương trong cả tám lần bỏ. Chỉ gọi là bền cả về rủi ro nếu số đổi và nối sai đều không tăng trong mọi lần bỏ. Nếu chênh lệch đổi dấu thì ghi rõ cảnh và chỉ số. Các phép bỏ cảnh không tạo ra tập mù mới.

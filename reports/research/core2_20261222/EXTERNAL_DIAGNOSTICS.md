# Đối chứng sau phép đo chính trên dữ liệu ngoài Retail

Các phép sau được đăng ký sau khi đã thấy X01a–X03a. Chỉ dùng chẩn đoán, không chọn phương pháp trên tập ngoài. Tiền tố EXT phân biệt các phép kiểm chuyển miền với X01 truy ngược giao cắt trước đây. Tất cả giữ bộ chấm cũ và [quy tắc chung](EXTERNAL_PROTOCOL.md).

## EXT-D1 · Tách ảnh hưởng của FPS, phân nhóm, tâm nhóm và bộ quản lý ID

WILDTRACK có 2 mốc/giây. Trong identity.Manager, ba lần ủng hộ trong một giây quá khứ là bất khả thi, cơ chế vận tốc đặt về 0 khi khoảng cách thời gian từ 0,4 giây. Khi mất nguồn chung và không còn phiếu cũ, chính sách không có bằng chứng từ chối cả bước dài hơn 0,25 giây. Đây là nhận định theo mã, chưa biết tần suất xảy ra. Không dịch thời gian hoặc thay ngưỡng.

Trên cùng 400 mốc và toàn bộ CITIC Y9, đặt cạnh nhau hai cách phân nhóm (complete-link, đồ thị), hai cách lấy tâm (trung bình có trọng số, ước lượng robust) và hai cách gán ID (Duel và Manager). Với Manager chấm cả tâm đầu vào và tâm đầu ra sau lọc. Không chọn tổ hợp để triển khai. Yêu cầu các góc đối chứng lặp đúng SHA từ X02a và X03a, không thay điểm khi chỉ đổi ID. Báo tương phản cặp, đặc biệt đổi ID khi khớp sàn đồng thời. Phân loại bước đổi ID theo khả năng tìm nguồn chung, bằng chứng trong lịch sử cũ và khả năng chọn cạnh. Đối chiếu điểm theo cùng pha 10 giây. Đo thời gian bằng đồng hồ danh định, không suy diễn đã đồng bộ vật lý.

Riêng WILDTRACK, sau niêm phong dùng hộp ở từng góc để lập phiếu tương hỗ D16 (IoU tối thiểu 0,5, khoảng cách lựa chọn tối thiểu 0,1 ở cả hai phía). Kiểm thêm các phiếu ổn định khi dời hộp ±3 px tại ảnh 640 × 360. Áp PairAudit trên chính tập nguồn chiếu được để xem tăng số nhóm có đi cùng nhiều cặp cùng người bị tách hay không. Phiếu thiếu để chưa biết. Không chấm cặp khi thiếu hộp tham chiếu như CITIC. Không lưu hộp hoặc vết ID WILDTRACK.

## EXT-D2 · Video thực chưa có nhãn

Tái tạo bốn luồng retail từ kết quả detector X00a đã khóa. Kiểm SHA từng dự đoán với X01a. Tính riêng sự kiện đổi ID khi local giữ nguyên, cạnh bắc qua khoảng trống và đoạn bám ngắn. Các chỉ báo này có thể phát hiện bất nhất, chưa xác minh local ID đúng. Tách ảnh hưởng làm tròn tần số trên hai clip có FPS phân số. Đối chiếu thêm mốc 320, 325 và 329 của retail 2 theo [kiểm tra cũ](../G04_SINGLE_GAPS.md).

Kiểm tra định tính bằng các dải hình đã giảm chi tiết, chỉ lưu nội bộ. Lấy tối đa 12 liên kết tranh chấp mỗi video theo thứ tự SHA-256 trên video, khung và ô, hạt 22012, trong hiệu đối xứng của Duel và K14R. Giữ kín nhánh nào nối cho tới sau khi đánh dấu khả năng cùng người, khác người hoặc không thể phân biệt. Ghi nhận chuyển động theo thời gian và vị trí có thể đối chiếu, không nhận diện khuôn mặt. Người đọc đã thấy số liệu tổng hợp trước đó. Mẫu xung đột có chủ đích này không đại diện toàn video, không thay nhãn chuẩn, không dùng tính IDF1. Không lưu hình người vào Git.

Nguồn phương pháp và giấy phép theo [nhật ký](RESEARCH_LOG.md), [D16 và kiểm định đồ thị](ASSOCIATION_GRAPH_REPORT.md) và [giao thức ngoài](EXTERNAL_PROTOCOL.md).

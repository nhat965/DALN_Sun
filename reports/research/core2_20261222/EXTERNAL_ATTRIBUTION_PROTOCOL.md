# D19–D20 · Phân tách nguyên nhân sau thử nghiệm chịu lỗi

Đăng ký sau khi đã xem D13–D16. Hai phép này chỉ giải thích hiệu ứng, không học, không tìm ngưỡng, không thay hệ thống chính. Thực hiện hai lượt, đối chiếu đầu ra bằng SHA-256. Mã đánh giá giữ nguyên. Các nguồn và quyền theo [nhật ký](RESEARCH_LOG.md), [X01–X03](EXTERNAL_PROTOCOL.md) và [D14–D16](EXTERNAL_STRESS_PROTOCOL.md).

## D19 · MOT20-03, bộ hộp khác và tác động của K19

D16 có 32.193 FN trong 44.653 hộp đích với YOLOv9-C. IDF1 giảm mạnh khi bật K19 dù số thay đổi qua khoảng trống chỉ tăng tám. Đề bài là kiểm tra liệu sự suy giảm này chỉ xảy ra với nguồn hộp thưa hay cũng xuất hiện trên nguồn khác có sẵn. Không lấy điểm làm cơ sở lựa chọn detector. Đây là đối chiếu học thuật trên đúng một tập public train đã qua sử dụng.

Đọc hai bộ hộp lưu cục bộ từ nghiên cứu ABCD, nguồn C của D16 và nguồn A từ YOLOX-Tiny 640 trong [SS-EXT20](../../../research/core_ai/protocols/ext20.json). Kiểm biên nhận đã chốt, mã của ByteTrack và chữ ký hộp từng mốc. Dùng đủ 500 khung như D16, giữ tỷ lệ chiều cao sáu đơn vị và một camera. Chạy lại từ chính các quan sát cục bộ đã khóa, cùng luật gán mã và phục hồi. Nhánh C phải khớp các băm dự đoán D16 trước khi mở nhãn. Đối chiếu local A và C với điểm lịch sử sau chấm. Đánh giá từng nhánh trên đúng mặt nạ loại trừ của từng nguồn. Bộ chấm và TrackEval như D16.

Với từng nguồn, đếm các cạnh nối thêm và gỡ bỏ so với nhánh cha. Phân loại cùng người, khác người và không đủ hai đầu theo ghép BOX-T. Báo số mã bám lẫn nhiều người và số khớp ngoài người xuất hiện nhiều nhất trong từng mã, số mốc bị tách khỏi mã chiếm nhiều khớp nhất của từng người. Ba số này chỉ mô tả liên kết trên các vị trí đã khớp một đối một, không thay IDF1. So với Duel trên cùng cơ hội đổi mã. So sánh K19 với K14R cũng như Duel + K19 với Duel, tránh gán toàn bộ tác động cho bộ quản lý danh tính. Nếu IDF1, HOTA đều suy giảm ở cả hai nhánh cha trong cả hai nguồn, không quy hiện tượng này chỉ cho một detector. Không coi hai nguồn là hai phiên độc lập.

## D20 · Phân loại sai lệch sàn và nguồn của điểm dư trên WILDTRACK

Sau D14, cả Duel và K14R đều tăng điểm và tăng bỏ sót khi mất C3. Cần phân biệt nguồn thiếu, sai số phép chiếu và cách sử dụng nguồn trong nhóm. Không tắt camera dựa trên kết quả này. Tái tạo đủ 7 × 400 ảnh như X03, kiểm băm đầu vào và dự đoán toàn phiên trước khi chấm. Cùng lúc đối chiếu tổng hộp với D13 và số TP, FP, FN với X03. Không tự sửa hiệu chuẩn hoặc đồng hồ.

Với mỗi hộp cục bộ đã khớp tham chiếu ảnh theo D13, so điểm trên sàn sau chiếu với vị trí tham chiếu của cùng người. Tách camera và trường hợp dùng đáy hộp hoặc đỉnh hộp khi chạm mép dưới. Giữ cả số không chiếu được. Báo tỷ lệ trong 0,5 m và phân vị sai lệch của mẫu chiếu được. Kiểm độ nhạy trên tập hộp ghép ổn định theo D1. Đếm riêng nguồn có tọa độ nhưng không khớp hộp. Không kết luận lỗi calibration khi điểm chân, người bị khuất, độ chính xác hộp và chất lượng nhãn chưa tách được.

Đối chiếu từng nhóm xuất ra với khớp sàn của bộ chấm, tách nhóm chỉ có một nguồn hay nhiều nguồn. Trong các điểm dư theo bộ chấm, phân biệt không có phiếu ảnh, phiếu lẫn người, phiếu cùng người đã được một điểm khác khớp và phiếu cùng người chưa được khớp. Với điểm được khớp, tách trường hợp có phiếu cùng người với nhãn sàn và phiếu lệch. Ngoài tổng nhóm, đếm riêng nhóm chỉ một nguồn theo từng camera. Cùng một camera có thể vừa đóng góp TP vừa tạo FP, nên chưa đủ căn cứ ngắt góc. Các hộp chưa khớp tham chiếu ảnh vẫn có thể là người thật. Tỷ lệ theo nguồn chỉ dùng chẩn đoán, không phải đo độ chính xác detector hay sai số thực địa độc lập.

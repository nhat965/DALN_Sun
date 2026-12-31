# Giao thức dự báo hết hàng từ nhãn công khai

Đã khóa lựa chọn trước khi chấm tập eval. Xem [cấu hình](../../../configs/research/freshretailnet-risk-1.json), [kết quả phát triển](development.json) và [lựa chọn từ train](training.json). Đồng hồ là chỉ số giờ theo ngày trên tệp. Giả định quan sát giờ h có sẵn khi kết thúc giờ h. Không biết độ trễ công bố hoặc múi giờ vật lý.

## Mẫu và thời gian

- Đọc riêng train. Ngày 0 là 28/03/2024. Chọn 2.048 cặp theo thứ tự nhãn dòng và seed 23017 sau khi loại mã cửa hàng hoặc SKU chia hết cho 11. Bỏ bảy ngày đầu để tích lũy lịch sử. Với dự báo trong ngày chỉ lấy ngày thỏa `(day + ordinal) % 3 == 0` lúc fit để giới hạn RAM. Dự báo ngày kế tiếp lấy mọi ngày đủ điều kiện.
- Hai mốc 70, 80. Huấn luyện tới trước mốc và kiểm định 10 ngày kế tiếp trên mọi cặp có mã cửa hàng chia 13 dư 3. Cho phép các cặp xuất hiện ở cả hai giai đoạn theo thứ tự thời gian. Cột “đã thấy” đo có mặt trong danh sách fit. Cặp ngoài fit vẫn có thể dùng lịch sử quan sát riêng.
- Chỉ dự báo khi đang có hàng. 1, 3, 6 giờ kế tiếp phải nằm trong cùng [06,22). Tại cuối ô 21 có thể dự báo mọi lần hết hàng trong 16 ô ngày sau. Chỉ chấm khi có nhãn toàn cửa sổ cùng split. Không dùng ngày kế tiếp của train để chấm eval. Ô 21 ngày cuối eval vẫn có dự báo nhưng chưa biết kết quả.
- Ngày 70 dùng để chẩn đoán mô hình ngắn hạn. Rủi ro thực nghiệm nhóm đã từng hết hàng trong ngày trước khác đáng kể nhóm chưa hết. So sánh cùng LightGBM khi thêm lịch sử 7/28 ngày và rủi ro tính từ nhãn đã đủ hạn. Ngày 80 khóa phương pháp theo average precision, nếu hòa dùng Brier thấp hơn. Chọn ngưỡng F1 cho từng phương pháp từ 0,01 đến 1,00 với bước 0,01, hòa lấy ngưỡng cao hơn. Chính sách im lặng luôn không phát cảnh báo. Huấn luyện lại với mốc 90 đúng cấu hình. Giữ nguyên cho cả bảy ngày eval.
- Tần suất theo cặp dùng 28 ngày trước, làm trơn Jeffreys. Với nhãn ngày sau, trừ thêm một ngày. Tần suất chung và tần suất theo giờ lấy từ fit. Quy tắc xu hướng dùng ba nhóm bán giảm, bằng hoặc tăng so với ô trước. Không sử dụng số tiền, số tồn, nhãn trễ chưa hoàn tất, khuyến mãi hoặc thời tiết thực tế làm đầu vào.

## Mẫu số và chính sách

PR-AUC là average precision theo bậc thang. ECE có 10 khoảng rộng bằng nhau. Dùng 200 mẫu bootstrap theo cửa hàng để ước lượng khoảng 95% cho precision, recall, F1 và Brier của mô hình đã chọn. Không có cảnh báo thì precision không xác định.

Đếm mỗi đoạn nhãn 1 liên tiếp trong cửa sổ của từng ngày. Báo cáo cả số đoạn bị kiểm duyệt trái và phải, số đoạn có ít nhất một mốc dự báo bao phủ, và số đoạn là lần hết hàng đầu tiên của ít nhất một mốc. Mỗi cảnh báo chỉ được ghi công cho lần đầu. Dự báo ngày sau đối chiếu lần đầu của ngày tiếp theo. Lead là chênh chỉ số ô tới nhãn đầu, cộng 8 ô ngoài cửa sổ nếu qua đêm. Khoảng này không xác nhận thời gian có thể can thiệp thực tế.

Phân biệt số tín hiệu vượt ngưỡng với số việc sau khi lọc trùng. Trong từng cửa hàng và ngày, xét từng giờ theo thời gian. Chỉ trong cùng giờ mới sắp điểm giảm dần, hòa chọn SKU mã nhỏ hơn. Ngừng phát cho cùng SKU tới khi có nhãn hết hàng hoặc hết chân trời. Đánh giá không báo, tối đa 5, 10, 20 việc và không giới hạn số việc khi đủ ngưỡng. Không chọn top-K bằng cách nhìn trước toàn ngày.

Nhãn nguồn chỉ phục vụ benchmark. Không có nhãn nhu cầu bị che khuất, thời điểm nhập hay can thiệp thực tế. Không cấp phép hành động tại cửa hàng.

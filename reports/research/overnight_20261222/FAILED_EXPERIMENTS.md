# Các giả thuyết bị loại

Kết quả chi tiết trong [nhật ký](EXPERIMENT_LOG.md) và bằng chứng tại [máy cục bộ](../../../.cache/overnight-20261222-1797880874870/). Không có thử nghiệm dưới đây được đăng ký vào đường chạy Core. Mỗi lô có thư mục riêng. Cấu hình bị loại được giữ trong bằng chứng và không bật trong hệ thống chính.

| Mã | Nguyên nhân không đạt | Cách xử lý |
|---|---|---|
| T01 | Retail 0 A có 2 lần đổi mới. Retail 1 tăng phân mảnh dù IDTP tăng | Loại bản cũ, bảo toàn ảnh chụp, kiểm lại tranh chấp |
| T02, T03 | Đường được nối ngắn lại và phần đuôi bị phân mảnh. Ba góc không kích hoạt | Giữ kiểm tra an toàn, tách thí nghiệm xét biên |
| T04 | Quy tắc đòi hai camera bền toàn phiên không có tác động | Không chấm lô đổi mã trong khi mã nguồn thay đổi. Chạy lại T04b, sau đó giao thức 2 |
| T05 | Bí danh lan qua khoảng trống | Chặn dùng lại, giới hạn theo đoạn T05b |
| T05b | Trên mô phỏng có ca tăng IDTP nhưng tăng phân mảnh hoặc thiếu mốc, chưa đổi kết quả gốc | Chỉ giữ làm đối chứng độ bền |
| T06, T08 | Giả thuyết mất nguồn ở các điểm chẩn đoán bị bác bỏ khi xem đầy đủ nhóm | Không khôi phục thêm hộp chỉ dựa trên mép ảnh |
| T07 | Không gặp giao cắt đủ bằng chứng ở bốn đầu vào | Kiểm lại loại sự kiện trước khi đổi ngưỡng |
| T09, T09b | Tách nhóm làm thay đổi điểm được ghép. Phát sinh bảy lần đổi mới | Kiểm riêng nguồn và dùng đối chứng dịch điểm |
| T10 | Giảm đổi liền nhưng tăng hai lần đổi sau trống khi xét cùng khóa cục bộ | Thử T11 với kiểm tra nguồn phụ |
| T11 | `majority` còn đánh đổi, `strict` tăng thiếu mốc, `gap` có nhóm lẫn | Giữ ứng viên riêng, chưa đưa vào vận hành |
| T12 | Một mốc đủ độ dài bị mốc ngắn hơn có nhiều phiếu che khuất. ID5 tăng phân mảnh | Kiểm độ dài trước khi xếp hạng cùng một cặp |
| M02 | Tăng trung vị độ lệch mặt sàn | Giữ mặt sàn gốc |
| M03, M04 | Độ sâu gần stereo hơn nhưng nhất quán đa góc giảm trên cùng miền | Không thay trực tiếp K, E hoặc hệ số từng góc |
| M05 bản đầu | Sai tiếp xúc góc do chia cho chênh tọa độ nhỏ | Sửa và kiểm bằng tọa độ hữu tỷ, tăng số tia đối chứng |
| M06 | Giảm sai số chiều cao nhưng tăng sai số cặp tâm ở góc giữ lại | Giữ hệ số gốc |

Các lỗi vận hành thử như xung đột tên gói Python, kiểm định drift và lệnh kiểm thử trả mã 1 nằm trong nhật ký. Không diễn giải các lần chạy lại do sửa lỗi như xác nhận trên phiên mới.

### Nối đoạn qua cặp neo

| Mã | Bằng chứng | Quyết định |
|---|---|---|
| T13 | IDTP tăng 1.349, phân mảnh tăng 2, thêm hai đổi theo nguồn qua khoảng trống | Giữ riêng, không sử dụng vận hành |
| T14 | Cả điều kiện độ dài và số nguồn vẫn làm tăng phân mảnh và đổi theo nguồn | Kiểm tra cả hai chiều nối của cặp ID |

| T15 | Cả hai hướng giảm chi phí tổng nhưng thêm hai lần đổi mới và còn năm cạnh chưa xác nhận | Không triển khai. Phân loại chuyển nguồn và bất định ghép sàn |

| T15b | Vẫn còn một đổi mới dù chặn khóa có chủ trung gian | Giữ quy tắc bảo vệ ở bản thử, không chuyển sang Core |
| M07 | QA phát hiện 57 lỗi đúng mép ảnh và chuỗi điều khiển không hợp lệ | Kiểm M07b |
| D01 | Chuỗi mã đã chuẩn hóa truy cập nhầm khóa số | Sửa trong D01b, kiểm từ chối trùng sau chuẩn hóa |

| T16 | Ép khối bao đa góc làm giảm số khớp. Nhánh có đồng thuận giảm MAE nhưng thêm đổi mới | Kiểm điều kiện không cạnh tranh, tách định vị và ID |

| T17 | Chỉ cải thiện nhẹ vị trí và còn đổi cặp khớp Retail 1 | Giữ làm nhánh kiểm định, không đổi ID |
| H00–H02 | Phản ví dụ đổi chỗ gây ghép nhầm dù IoU bằng 1 | Không mở rộng giả thuyết chỉ dùng hộp |
| T18 | Thiếu mốc bám tăng. Mọi lần giảm đổi liên quan đến ghép lại điểm bị tách, thiếu phiếu | Phân tích toàn bộ pha bắt đầu bám |

### Từ T19 đến T22

| Mã | Bằng chứng | Quyết định |
|---|---|---|
| T19 | Khác cấu trúc nhóm và XY giữa ID5 và Duel | Dừng trước chấm. T19b so thay đổi gia tăng với ID5 |
| T19b | Neo hai bên có thể mang mã nhưng sai nguồn cốt lõi | Khóa đầy đủ neo ở T20 |
| T20 | Thiếu bám tăng ở 96/150 pha so ID5. 4 xung đột theo lịch sử | Giữ kiểm tra D04 riêng, chưa đưa vào sử dụng |
| T21 | Gộp hai điểm khớp ở Retail 0 C và legacy | Không sử dụng bất kỳ nhánh T21 nào |
| T22 | Chỉ nhánh foot có cải thiện an toàn ở riêng Retail 0 A. Kiểm chuyển động đơn lẻ chưa ngăn được gộp sai | Chưa đủ độ bao phủ và bằng chứng tổng quát |

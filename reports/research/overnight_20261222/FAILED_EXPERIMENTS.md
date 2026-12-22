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

## Từ T23 đến T50

| Mã | Bằng chứng | Quyết định |
|---|---|---|
| T23–26 | T23 thêm đổi mới. Bảo vệ mạnh hơn vẫn còn thiếu phiếu. T26 không đủ bằng chứng suốt đoạn | Đối chiếu riêng từng nguồn trước Fusion |
| T27–29 | Cắt khối thay kết quả. T28, T29 sửa tác động biên nhưng chưa chứng minh ID đúng | Giữ bộ so sánh và tối ưu tính toán ngoại tuyến |
| T30–32 | Phụ thuộc neo và tia. T31 gộp hai điểm đã có khớp | Giữ hai giả thuyết riêng |
| T33, T34 | T33 còn 501 đổi, mất khớp ở 5/96 lô nhiễu. T34 thiếu phiếu và có pha bám suy giảm | Chặn vận hành |
| T35, T36 | T35 không can thiệp ID5. T36 đạt 61,5818% Spatial IDF1 ở Retail 1 nhưng một sự kiện lan tới 2.690 dòng, thêm hai đổi và một phân mảnh | Từ chối chọn theo điểm tổng |
| T37–39 | KLT giảm bỏ nối nhưng tăng 45 cặp chưa rõ. Sửa theo đoạn thêm đổi sau trống hoặc tăng thiếu | Giữ công cụ quan sát KLT |
| T40 | Trả nguồn giữa nhóm, còn 18 trái và 39 chưa rõ ở nhánh flow_double | Loại |
| T41 | Đổi điểm làm số đổi 541 → 463 nhưng giữ cặp gốc vẫn 541 và có 28 đổi mới | Tách hiệu ứng phép đo và gán |
| T42, T43 | MAE giảm, nhưng 66 tổ hợp S11 mất cặp, 8 lô Retail 1 mất một IDTP | Loại |
| T44, T45 | Giảm đổi liền nhưng thêm 10 và 16 lần đổi mới tương ứng | Loại |
| T46 | Tăng thiếu ở 81/150 pha, 95 nhóm có khớp bị tách. Lỗi cắt dở đoạn khi chủ thay đổi trên mô phỏng | Chỉ làm đối chứng. T48 sửa tính toàn vẹn |
| T47 | Loại một đổi nhưng thay 584 dòng, chưa ghép tăng 4 và đổi nguồn sau trống tăng 1 | Loại |
| T48, T48b | Cùng điểm với T46. Tồn tại ca nhóm nhận được dùng trong bằng chứng của đoạn khác | T50 sửa lỗi dùng chéo bằng chứng |
| T49 | Hai nhóm cạnh được sửa, thêm một phân mảnh và bảy lần đổi nguồn sau trống. Bảo vệ chặt không can thiệp | Loại |
| T50 | Sửa ca lỗi synthetic nhưng không cải thiện chỉ số so T46 trên đầu vào gốc | Giữ mã chẩn đoán, mặc định tắt |

## Độ bền và bản đồ

| Mã | Hạn chế | Cách xử lý |
|---|---|---|
| S01, S02b, S04, S08 | Khôi phục sai chuỗi khi cấp lại khóa. S08 có 35 ca phục hồi nhưng giảm IDTP | Không đánh đồng phục hồi khóa với đúng người |
| S03, S05–07 | Mức giảm đổi tùy tọa độ, pha cắt và lịch sử. Độ tin cậy ghép không đủ | Đánh giá toàn pha, không chọn pha tốt |
| S09–12 | Mất cặp, tăng mất dấu hoặc giảm mốc đúng ở một số điều kiện | Từ chối thay baseline |
| M09–11 | Cảnh báo chỉ dựa vào một góc quá rộng. Sai mẫu số khi tính gộp được sửa trong M10b | Giữ phân tích M11b theo phạm vi hỗ trợ |
| M12–16 | Lưới thay đổi theo hướng trục. Lưới cân giữa vẫn gặp phản ví dụ sát biên và ngưỡng diện tích | Không thay raster chính |
| M17–21 | Tính nhất quán số học tăng. Nhầm chỉ số camera rút gọn ở M18, đã sửa M18b. Chưa biết kích thước thật | Giữ kiểm thử hệ quy chiếu |
| M22 | Chiếu độ sâu ngược mất khớp tại C5, C6 hoặc không giảm trung vị | Không thay hiệu chuẩn |
| M23, M23b | Nhầm hướng theo tên và hướng trọng tâm, dừng trước chấm. Phân biệt đúng tại M23b, mất điểm theo vùng vẫn gây mất kệ | Không tự lấp vùng thiếu |
| M24 | Chọn hộp đại diện làm giảm IoU ở 5/6 nhóm | Loại, giữ bản gốc |

Bằng chứng thủ công và các lần chạy không thể chấm nằm ở [nhật ký](EXPERIMENT_LOG.md). Mã bị loại đã tách nếu có thể, hoặc được giữ độc lập như công cụ tái lập với tùy chọn tắt. Không thay trọng số hay bật trong Core.

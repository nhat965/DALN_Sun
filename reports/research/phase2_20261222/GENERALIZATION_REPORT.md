# Phạm vi tổng quát hóa

Chưa có phiên đủ điều kiện kiểm định độc lập. Không chọn thông số bằng Retail 3, không mở Retail 5/6, không ghép Store khác. Kết quả chỉ dùng để lập kế hoạch thu thập và gán nhãn. Không căn cứ vào số lượt đi qua kệ để bố trí ca làm.

| Tập | Phiên | Giới hạn |
|---|---|---|
| Phát triển | 63am/retail_0, khung [1600,2818) và 64am/retail_1, [0,4089) | Đều đã dùng. Các nhánh A/C của Retail 0 là cùng phiên. Bảy người của Retail 0 từng có mặt qua các đoạn phát triển và học. |
| Hồi cứu | 63am/retail_3, [0,4540) | Đã tham gia E07/U15. Cùng recording 63am với Retail 0. Không coi là validation. |
| Validation | Trống | Có mục 64pm/retail_3, thiếu 3/3 ZIP với tổng 1.809.250.520 byte. Cần xác minh nguồn, quyền và tính độc lập trước. |
| Test giữ lại | Trống | Cần phiên khác được phép và chưa dùng. Khóa giao thức trước khi mở. |

Khóa tối thiểu gồm địa điểm, recording, phiên, biến thể nguồn. Khi chia mới, giữ tất cả biến thể và quỹ đạo cùng recording trong một tập. Bộ kiểm hiện phát hiện trùng chuỗi phiên chính xác, chưa tự phát hiện hai tên khác của cùng video. Đối chiếu manifest và băm tệp nguồn riêng. Không so danh tính qua lần ghé. Trong kho đã xem, CITIC, WILDTRACK đã được dùng, EPFL Passageway1 lệch 23 khung. Site03 chưa đủ điều kiện đánh giá MTMC. [Kiểm kê](../../../.cache/phase2-20261222-1797905055088/split.md).

## Dữ liệu tham khảo

| Nguồn đã kiểm | Phạm vi và quyền được ghi nhận | Lý do chưa sử dụng |
|---|---|---|
| [MOT17](https://motchallenge.net/data/MOT17/) và [MOT20](https://motchallenge.net/data/MOT20/) | Người đi bộ, MOT20 đông người, trang benchmark công bố CC BY-NC-SA 3.0 | Thích hợp MOT một góc, không trực tiếp có cùng hệ sàn Retail. |
| [DanceTrack](https://github.com/DanceTrack/DanceTrack/tree/44057dcc07e4bf6bcad2e6888c9d83ec63d4b1a3) | Chuyển động tương tự và giao cắt, chú thích CC BY 4.0, dữ liệu nghiên cứu phi thương mại | Thiếu đồng bộ nhiều góc theo cửa hàng. |
| [PersonPath22](https://github.com/amazon-science/tracking-dataset/tree/2f9c757f847e172ce375372913bdbb3a47074e4f) | Video người đi bộ, mã Apache 2.0, dữ liệu CC BY-NC 4.0 | Hữu ích cho che khuất cục bộ. Không cung cấp hệ sàn SmartStore mặc định. |
| [WILDTRACK](https://openaccess.thecvf.com/content_cvpr_2018/html/Chavdarova_WILDTRACK_A_Multi-Camera_CVPR_2018_paper.html) | Đa camera hiệu chuẩn. Trang EPFL không phản hồi, chưa xác minh quyền sử dụng mới | Bài báo không thay giấy phép. |
| [MMPTRACK](https://arxiv.org/abs/2111.15157) | Đa camera trong nhà. Hồ sơ tại máy giới hạn học thuật phi thương mại, cần kiểm riêng quyền từng phiên | Ưu tiên thu nhận phiên khác sau xác minh. |
| MultiCameraTracking | Tên dùng cho nhiều dự án, tìm kiếm chưa xác lập được bộ dữ liệu chính chủ duy nhất | Không tự gán giấy phép hay lấy dự án xe làm chuẩn theo dõi người. |

Không tải video, mô hình hay tập dữ liệu mới. Không gửi mẫu người hoặc mã riêng tới nguồn tra cứu.

## Độ tập trung lợi ích

[CSV quỹ đạo](PER_TRAJECTORY_RESULTS.csv) ghi mã P01…P07 sắp trong **từng phiên**. Các mã cùng tên ở phiên khác không có liên hệ. Mỗi dòng có số mã được ghép, lần đổi, khớp sàn, MAE và bám trong 10 giây. `switches_saved_without_this` bỏ đóng góp đúng một đường khỏi chênh lệch với đối chứng. Đây là phân tích ảnh hưởng, không phải huấn luyện hoặc validation chéo độc lập.

| So sánh Retail 1 | Giảm đổi | Đường tốt hơn | Còn lại khi loại đường tốt nhất |
|---|---:|---:|---:|
| T50 so Duel | 146 | 5 | 12 |
| T50 so ID5 gap | 134 | 1 | 0 |
| C01b bilateral so Duel | 42 | 3 | 1 |
| C02 confirmed so Duel | 9 | 3 | 5 |
| C05 two so T50 | 20 | 5 | 12 |
| C06 both so T50 | 14 | 3 | 6 |

Retail 3 có 141 mốc không có người tham chiếu, gồm 65 nhầm, 49 thiếu và 27 chưa ghép theo định nghĩa cũ. Mẫu số còn 28.059 thay vì 28.200. Báo cáo hiện dùng `known_*` khi diễn giải phiên này. `contrast.states` và cột không tiền tố chỉ giữ để đối chiếu giao thức cũ. Chưa có nhãn ra cửa để phân loại 141 mốc.

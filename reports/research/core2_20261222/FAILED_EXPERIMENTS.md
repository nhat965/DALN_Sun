# Các trường hợp bị loại và lỗi kỹ thuật

Các phép đo có kết quả bất lợi vẫn được lưu. Phân biệt chạy thành công với đạt điều kiện lựa chọn mô hình. Quyết định không nâng bậc không xóa mã, bộ thử hay điểm cũ. Các nhánh trong bảng chỉ phục vụ nghiên cứu.

| Mã | Vấn đề và bằng chứng | Xử lý và điều kiện kiểm tiếp |
|---|---|---|
| Q13 | 193 ứng viên, 591 dòng gồm đối chứng và phiên. K14R và K19 còn lỗi ở các pha và tỷ lệ lẫn trên R0 C, R3. K01R và K20 joint_live còn giảm điểm trên R0 C | Giữ Core 1.0. Xem [tiêu chí từng phiên](QUALITY_GATE.csv). Không gộp các pha phụ thuộc thành các thử nghiệm độc lập |
| EXT-X03 | K14R giảm 5,51 điểm Spatial IDF1 và tăng 516 lần đổi liền WILDTRACK. Chỉ thay nhóm vẫn tăng 439. K19 giảm đổi sau gián đoạn nhưng tăng mốc lẫn lên 1.758 | Loại cho chuyển miền. [Bộ gom](../../../scripts/core2/transfer_factors.py), [truy vết](../../../scripts/core2/transfer_trace.py). Lần tới đo cả tách và gộp trên cùng nguồn và ở nhiều nhịp |
| EXT-D3 | Cả hai bộ hệ số joint không đưa WILDTRACK vượt Duel. CITIC có đề xuất nhưng không áp dụng sửa | Giữ nguyên hai bộ hệ số và ưu tiên phân tích chuyển miền. Không dùng tập ngoài điều chỉnh ngưỡng |
| EXT-X02 | K14R tăng IDTP ở một người, người kia giảm. FN tăng 215 → 228. Đồng bộ vật lý chưa biết | Chưa chứng minh chuyển miền. [Tách từng quỹ đạo](../../../scripts/core2/transfer_hall.py) và xác nhận bằng phiên khác |
| EXT-X01 | K14R hòa IDF1 CAVIAR. K19 tăng tổng nhưng tăng đổi ở ShopAssistant1front. Bốn MP4 thiếu nhãn | Không suy rộng từ một video. [Rà tranh chấp](../../../scripts/core2/transfer_edge_review.py) và cần nhãn độc lập, kể cả đoạn không bất đồng |
| EXT-D10 | Tracklet xuyên suốt không bảo đảm đúng mã ở góc quay lại. 148 cặp tách một đầu dù hỗ trợ vẫn thống nhất | Định vị ở bước chọn nhóm. Không kéo dài tuổi mã tùy ý. Cần cải thiện khi còn cùng tracklet mà không tăng lẫn tại giao cắt |

## Sự cố khi kiểm chứng

- X03b và X03c dừng với mã 1 ở bước kiểm payload ảnh C5/00001145 và C4/00001195. Không thu điểm của hai lượt này. [Bộ kiểm nguồn](../../../scripts/core2/transfer_integrity.py) kiểm lại SHA-256 toàn ZIP, chỉ mục, CRC, chiều dài, SHA từng ảnh và hiệu chuẩn. Quét EXT-CRC đủ 2.800 ảnh. X03a và X03d cùng từng byte ở cấu hình, niêm phong, kết quả. Cả hai lượt không dùng kết quả của lượt bị loại.
- Khi gặp lỗi đọc, chỉ sử dụng ảnh sau hai lần mở riêng trùng dữ liệu và đúng băm đã ghi. EXT-D5b có hai lần tương ứng C6/00001895 và C7/00001070. EXT-D11a có một ở C3/00000100. Không xác định được nguyên nhân gốc ở ổ đĩa, trình đọc hay môi trường từ thông báo này. Không sửa tệp ZIP và không bỏ kiểm CRC. Giữ [biên nhận](RUNS.csv) và các log cục bộ.
- QA-EXT-d có kỳ vọng sai khi xê dịch điểm làm hai điểm chung một hộp. Đã bổ sung kiểm tra riêng hai trường hợp, giữ nguyên cách chấm. QA-EXT-ISOLATE-a thiếu đầu vào mô phỏng và ngân sách R11. Đã nạp bộ đầu vào ghim bằng `isolate.suite_data`, kiểm lại cây tách. QA-EXT-RPT-b bắt lỗi bản kê không có bảng, chương trình phát sinh KeyError. Đã chặn sớm với thông báo thiếu bảng và kiểm từ chối biên nhận thay đổi. Các lần kiểm cuối và mã thoát trong [nhật ký](EXPERIMENT_LOG.md).
- Phiên này chưa có phản biện viên độc lập mới. Công cụ khởi tạo tác nhân không nhận tên mô hình kế thừa. Đã dùng cây Git tách, hai cách tính điểm, trình kiểm bảng tách khỏi thư viện theo dõi và đối chiếu mã nguồn. Những cách này không thay thế việc gán nhãn mù hoặc phản biện bởi người khác.

## Tái lập trên Windows

QA-EXT-CHECKOUT-a tại `0cd8f2c` làm thay đổi xuống dòng với autocrlf=true ở cả 27 tệp của bộ kiểm tối thiểu, trình kiểm đã từ chối. Commit `57d8dc0` ghim LF theo thư mục. Sau sửa, 27/27 tệp đúng byte, nhưng QA-EXT-ISOLATE-d từ chối tệp siêu dữ liệu Git trong gói mã R11. Commit `ba17645` chỉ giữ siêu dữ liệu đó khi checkout, không đưa vào gói mã. Kiểm lại QA-EXT-ISOLATE-e và R11-l đạt.

Trong QA-EXT-CHECKOUT-d với index riêng và quy tắc của đúng commit, mã ByteTrack vẫn bị đổi xuống dòng do quy tắc gốc trên máy chưa nằm trong Git. Đã ghim LF riêng cho bytetrack.py ở `1b93529`. QA-EXT-CHECKOUT-e đối chiếu 103 tệp từ chính commit với đối tượng Git gốc, không còn tệp sai băm. Không chỉnh cấu hình Git hệ thống, tệp thuộc tính gốc, mã ByteTrack hoặc bộ chấm. Các biên nhận ở thư mục cache của lần chạy.

## EXT-D15a · Tần số tối thiểu của nhánh ngoại tuyến

Lượt đầu trên c68a190 dừng mã 1 trước khi khóa dự đoán và trước khi đọc nhãn. Tại 1 Hz, [intervals.collect](../../../packages/core2/intervals.py) từ chối nhịp dưới 2 Hz. [lifted](../../../packages/core2/lifted.py) có cùng giới hạn. Không dùng điểm của lượt này. Giữ nguyên hai điều kiện miền, không giả lập 2 Hz bằng cách thay metadata.

Điều chỉnh trước lần chấm đầu tiên. Chạy đủ nhánh ở 25, 5, 2 Hz. Ở 1 Hz chỉ chạy Duel, Manager trên nhóm cũ và K01R bằng các hàm gốc. Tại 2 Hz buộc đường ba nhánh trùng dự đoán đường đầy đủ cho cả hai kiểu lấy thưa. Chấm các dự đoán đã sinh tại 25, 5, 2 Hz trên 164 mốc chung cách một giây như kế hoạch. Không ghi điểm cho K07, K14R, K19 khi chính đầu vào chỉ còn 1 Hz.

EXT-D15b trên dfae9e6 trả 1 sau khi khóa dự đoán. Hàm in tiến độ còn đòi K14R ở 1 Hz, gây KeyError. Loại lượt chưa có metrics.json. Chỉ sửa phần hiển thị để liệt kê nhánh có mặt, thêm kiểm thử và buộc băm các dự đoán trước chấm ở hai lượt mới trùng lượt b. Không sửa bộ chấm hoặc tham số.

## Các giả thuyết không đạt khi mở rộng kiểm chứng

| Phép thử | Phát hiện có thể tái hiện | Quyết định |
|---|---|---|
| D14–15 | Bỏ riêng từng góc không đảo được khoảng cách WILDTRACK. Tại 2 Hz, thay vị trí lấy thưa có thể đổi dấu chênh trên CITIC | Không tắt camera hoặc dịch đồng hồ để nâng điểm |
| D16, D19, D22 và D26 | K19 thua IDF1, HOTA trên cả hai cảnh MOT17 và hai đầu vào MOT20. Số đổi riêng lẻ che khuất chi phí tranh mã | Giữ nối đoạn ở ngoại tuyến. Không thay ngưỡng trên tập đang chấm |
| D18, D21, D24, D28 | Sau B+1, mã cục bộ hết hạn. Phục hồi bằng K19 có lợi về điểm gộp CAVIAR nhưng phát sinh nối sai ở một số phép mất nguồn | Không tăng thời gian giữ ID đồng loạt. Đưa trường hợp nhiều ứng viên vào kiểm thử phát triển |
| D23, D25, D27 | K14R vẫn tách dư dù thay tung độ đáy bằng nhãn. Sai số hình học chỉ giải thích được một phần | Giữ mọi kết quả có dùng nhãn ngoài bảng xếp hạng |

D26Wb đọc lại một ảnh C7/00001895 sau lỗi đọc. Đã qua các điều kiện kiểm tra ban đầu, băm đầu ra, cấu hình và số liệu trùng D26Wa. D27a và D27b không cần đọc lại. Không tự suy nguyên nhân lỗi phần cứng. [Số liệu từng phép](EXTERNAL_STRESS_RESULTS.md) và [biên nhận](EXTERNAL_EXPERIMENT_INDEX.csv).

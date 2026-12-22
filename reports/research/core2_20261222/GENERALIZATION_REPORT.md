# Tổng quát hóa và độ bền

**Chưa có đánh giá mù.** Hiệu quả trên các đoạn Retail là kết quả phát triển. Cùng một kệ dễ che khuất có thể đổi từ vùng đông sang ít người chỉ vì hỏng một camera. Chưa đủ căn cứ dùng số đo này để điều chỉnh nhân sự hoặc suy ra tỷ lệ chuyển đổi bán hàng.

## Chia dữ liệu

| Vai trò | Nguồn và liên hệ | Cách dùng |
|---|---|---|
| Phát triển | 63am/retail_0, khoảng [1600, 2818), nguồn C | Kiểm hồi quy, học một chiều và đo chiều ngược lại |
| Phát triển | 64am/retail_1, khoảng [0, 4089) | Phân tích chính, học chiều ngược |
| Hồi cứu | 63am/retail_3, khoảng [0, 4540) | Từng dùng trong E07/U15, cùng recording với R0. Chỉ công bố sau khi đóng cấu hình |
| Riêng | Retail 0 nguồn A | Cùng đoạn R0, khác detector. Chỉ ghi mốc Core 1.0 |
| Validation độc lập | Chưa có | Thiếu ba tệp ZIP của 64pm/retail_3, tổng 1.809.250.520 byte. Cần kiểm độc lập trước khi dùng |
| Test độc lập | Chưa có | Giữ trọn một recording chưa dùng, lý tưởng ở cửa hàng khác |
| Site03 | 18 ảnh, sáu tâm | Chỉ bản đồ. Không có nhãn MTMC và đồng hồ đồng bộ để chấm |
| Cửa hàng mô phỏng | Hai bố cục sinh riêng | Đối chiếu bất biến, quỹ đạo, thời gian dừng và tích hợp Studio |

Không mở Retail 5 và 6. Không cắt một phiên thành hai tập hay ghép người giữa các lần ghé. Trước lần chấm ngoài mới cần kiểm băm ảnh hoặc video, site, recording gốc, tên bí danh của từng đoạn và mọi phiên bản hiệu chỉnh. Toàn bộ biến thể của một nguồn thuộc cùng tập. Với K03, K06, K16R, mô hình phụ chỉ học trên một recording rồi chạy trên recording còn lại. R3 dùng bộ hệ số học trên R1. Quy tắc này không xóa lịch sử dùng dữ liệu trước đây của các trọng số cũ. Việc giữ cứng mọi đường trong một phiên quan trọng hơn cắt bỏ từng người để tạo tập kiểm giả.

**Phân tích ảnh hưởng từng người.** [Bảng từng đường](PER_TRAJECTORY_RESULTS.csv) dùng mã P trong từng phiên. Cột remaining và remainingIDTP trừ đóng góp của từng người, giữ cố định phép gán tối ưu toàn cục. Không fit lại, do đó đây là độ nhạy của chênh lệch đã chấm. Trên R1, K14R stable so T50 giảm đổi ở cả bảy đường, tăng IDTP ở sáu. Khi loại riêng đường đóng góp nhiều nhất còn giảm 189 lần đổi hoặc tăng 2.597 IDTP, tùy chỉ số. Khi so riêng với đầu vào K01R, lợi ích IDTP của bước K07 tập trung ở ba đường. Xem [báo cáo ID](GLOBAL_IDENTITY_REPORT.md). Các phiếu hộp D16 chỉ là tham chiếu một phần.

## Phá nhiễu có kiểm soát

[S04](../../../.cache/core2-20261222-0313/S04/seal.json) aefcfe8b… phát lại 17 tình huống trên từng phiên, mỗi tình huống có hai đầu ra ngoại tuyến. [Bản chấm](../../../.cache/core2-20261222-0313/S04-score-metrics.json) d47bf1c7…. Bảng là **K13 stable lịch sử**. Dự đoán sạch K13 và K14R giống nhau ở R0 và R1. Không suy ra hai phiên bản có cùng đáp ứng khi gặp lỗi. Giữ S04 tách khỏi chứng nhận K14R.

[Can thiệp](../../../packages/core2/perturb.py) áp dụng sau local. Khi dịch đồng hồ, giữ phiếu ở khung gốc của chính quan sát, chấm sàn ở khung nhận. Bỏ điểm dùng hạt 22012. Mất quan sát theo vùng xóa các điểm trong bán kính 1,25 m danh định quanh trung vị điểm, trong giây thứ sáu của mỗi chu kỳ 10 giây. Thử lệch tọa độ 0,20 m ở một trục, chưa đại diện cho mọi sai số K, R, C hay khử méo. Số liệu mỗi ô theo thứ tự **Spatial IDF1 (%) / đổi liền / nhầm có nhãn / mất có nhãn** ở pha chính.

| Can thiệp | R0 C | R1 | R3 hồi cứu |
|---|---|---|---|
| Sạch | 90,78 / 9 / 8 / 150 | 72,75 / 139 / 100 / 1.048 | 60,22 / 237 / 960 / 2.215 |
| C4 sớm 5 khung | 92,11 / 11 / 11 / 135 | 74,10 / 125 / 99 / 788 | 62,82 / 272 / 1.081 / 2.388 |
| C4 trễ 5 khung | 90,61 / 15 / 13 / 154 | 53,39 / 113 / 238 / 1.068 | 62,30 / 248 / 867 / 2.503 |
| Mất C3 và C6 | 70,50 / 5 / 7 / 505 | 69,48 / 84 / 100 / 1.220 | 56,31 / 95 / 532 / 2.488 |
| Mất C4 | 81,01 / 4 / 93 / 465 | 48,99 / 103 / 267 / 1.500 | 53,82 / 133 / 793 / 2.136 |
| Bỏ ngẫu nhiên 10% | 88,63 / 40 / 144 / 520 | 59,54 / 228 / 211 / 1.839 | 48,96 / 395 / 867 / 3.713 |
| Bỏ ngẫu nhiên 40% | 68,66 / 85 / 104 / 1.361 | 48,45 / 427 / 649 / 4.287 | 37,42 / 589 / 1.265 / 6.547 |
| C3 lệch X | 90,37 / 12 / 8 / 148 | 72,20 / 156 / 138 / 1.158 | 58,85 / 313 / 965 / 2.456 |
| C6 lệch Y | 89,29 / 15 / 8 / 146 | 72,02 / 173 / 243 / 1.163 | 55,04 / 290 / 1.292 / 2.173 |
| Mất theo vùng | 89,51 / 9 / 13 / 312 | 71,67 / 140 / 103 / 1.714 | 49,95 / 229 / 1.101 / 3.215 |

Cảnh báo S04 khi giảm trên 5 điểm phần trăm hoặc một trong ba chỉ tiêu đổi, nhầm, thiếu của giao thức gốc tăng trên 25%. Đã gặp cảnh báo ở 14/16, 13/16 và 10/16 phép nhiễu. Cờ này dùng cả mốc không rõ nhãn theo quy ước lịch sử, trong khi bảng trên chỉ nêu nhầm và mất khi có nhãn. Những pha khởi đầu 0–149 trong [bộ kiểm](../../../scripts/core2/windows.py) chỉ thay cách chọn cửa sổ chấm. Chúng khác hoàn toàn phép dời nguồn ở S04. Không điều chỉnh C4 vì chưa có đồng bộ thực địa độc lập. Không dùng 150 pha phụ thuộc như 150 mẫu độc lập để kiểm định ý nghĩa thống kê.

## Nguồn ngoài

[Khảo sát dữ liệu Phase 2](../phase2_20261222/GENERALIZATION_REPORT.md) ghi nguồn, giấy phép và phiên bản. MOT17, MOT20, DanceTrack, PersonPath22 phù hợp kiểm bám cục bộ và cảnh đông, thiếu cùng đầu vào hình học đa góc. Chưa xác định một tập người đa camera duy nhất có tên MultiCameraTracking. Không tự gán điều khoản từ dự án khác.

Đã truy cập được [EPFL WILDTRACK](https://www.epfl.ch/labs/cvlab/data/data-wildtrack/) và bài TL41 trong vòng này. Bảy camera, 400 khung đồng bộ có chú thích, tần số nhãn 2 Hz. Chưa xác minh điều khoản tải mới, bản tại máy từng được dùng. [EPFL đa camera](https://www.epfl.ch/labs/cvlab/data/data-pom-index-php/) cho phép nghiên cứu theo điều kiện công bố, còn lệch 23 khung ở Passageway1 theo kiểm kê cũ. [Nguồn MMPTRACK](https://iccv2021-mmp.github.io/subpage/dataset.html) yêu cầu mục đích nghiên cứu và chấp thuận điều khoản. Không tải video ngoài hay chuyển dữ liệu đi. CITIC đã dùng. Không suy luận hiệu năng ở cửa hàng mới từ các ca này.

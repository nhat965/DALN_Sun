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

## S05 · Xác nhận độ bền của K14R stable

[Phát lại S05](../../../.cache/core2-20261222-0313/S05/seal.json) tại 36619c0, SHA-256 ea501486… và [bản chấm](../../../.cache/core2-20261222-0313/S05-score-metrics.json) tại b2cb952, d77bff97…. Phát lại đủ 51 trường hợp, kiểm bằng chứng nguồn, từng thay đổi và đối chứng sạch. So băm riêng tệp dự đoán với nhánh stable của S04, trùng 17/17 ở R0 C, 16/17 ở R1 và 9/17 ở R3. R1 khác ở C3 trễ. R3 khác ở phiên sạch và bảy can thiệp. Cảnh báo khi điểm giảm hơn 5 điểm phần trăm hoặc đổi liền, nhầm hoặc thiếu tăng hơn 25% so với phiên sạch. Chỉ R3 dùng riêng trường có nhãn cho nhầm và thiếu trong cờ cảnh báo. R0 C và R1 dùng tổng. R28 xác nhận 14/16, 13/16 và 10/16 tình huống nhiễu tương ứng. Ví dụ R1 mất C5 có 1.209 mốc thiếu, trong đó 1.183 mốc có nhãn.

| Trường hợp S05 | R0 C | R1 | R3 hồi cứu |
|---|---|---|---|
| Sạch | 90,78 / 9 / 8 / 150 | 72,75 / 139 / 100 / 1.048 | 60,22 / 238 / 953 / 2.222 |
| Mất C1 | 84,04 / 6 / 127 / 227 | 51,76 / 130 / 298 / 1.695 | 47,30 / 182 / 1.486 / 2.681 |
| Mất C3 | 87,34 / 7 / 8 / 247 | 58,77 / 160 / 109 / 2.102 | 58,65 / 227 / 1.218 / 2.875 |
| Mất C4 | 81,01 / 4 / 93 / 465 | 48,99 / 103 / 267 / 1.500 | 53,82 / 133 / 793 / 2.136 |
| C3 trễ | 90,83 / 9 / 8 / 146 | 61,24 / 141 / 239 / 1.183 | 57,04 / 247 / 806 / 2.267 |
| C4 trễ | 90,61 / 15 / 13 / 154 | 53,39 / 113 / 238 / 1.068 | 62,30 / 248 / 867 / 2.503 |
| Bỏ 40% | 68,66 / 85 / 104 / 1.361 | 48,45 / 427 / 649 / 4.287 | 37,42 / 589 / 1.265 / 6.547 |

Thứ tự các số như S04. Khi R1 mất C4, số đổi giảm từ 139 xuống 103 trong khi số mốc khớp sàn giảm từ 24.351 xuống 21.981, nhầm và mất đều tăng. Chưa xác lập quan hệ nhân quả giữa các thay đổi này. Khi mất C2, điểm tăng rất nhỏ lên 72,8332% nhưng nhầm tăng gấp đôi lên 200. Cần báo tình trạng camera cùng độ phủ hành trình trước khi dùng số người qua kệ để bố trí nhân sự. Không bỏ camera hay sửa đồng hồ theo kết quả này.

### D29 · Số cơ hội đổi mã và tính đủ của đầu vào

Sau rà soát R28, [kiểm mới](../../../scripts/core2/stress_sources.py) bổ sung dựng lại kỳ vọng từ A01, thời điểm mở đoạn và phép can thiệp. Đối với mất camera còn có kiểm riêng tập nguồn được phép tồn tại. Xác nhận 167.399 lượt khung, 3.193.032 lượt quan sát qua 51 trường hợp, gồm khung trống và dịch nguồn. Đây là các lượt phát lại có dùng chung dữ liệu. [Kết quả](../../../.cache/core2-20261222-0313/D29-report.json) tại 9f8d5b5, hai lượt trùng 8ef51f5d…, thử bỏ nguồn, thừa nguồn, trùng, đổi mã hoặc đổi tái kích hoạt đều bị chặn.

Tại R1 khi có đủ camera, một người được ghép sàn ở hai mốc kế nhau 24.052 lần, 139 lần đổi tương ứng 5,779 trên nghìn cặp. Khi tắt C4 còn 21.506 cặp và 103 lần đổi, tức 4,789 trên nghìn cặp. Tỷ lệ có điều kiện này giảm đồng thời với độ phủ. Tập cặp khớp đã thay đổi. Không quy mọi thay đổi của số lần đổi cho mẫu số, không dùng tỷ lệ này để đề xuất tắt camera.

## Đối chiếu ngoài MMPTRACK Retail, 23/12/2026

Đã chạy [toàn bộ WILDTRACK có nhãn, CITIC-MTMC capture3 và 15 video thực tế](EXTERNAL_VALIDATION.md). Đó là những miền khác với MMPTRACK. Một số nguồn đã dùng trong nghiên cứu trước, có clip trùng SHA và có hai góc của cùng cảnh. Không kết hợp các góc, số khung hay lần chạy lại thành các cửa hàng độc lập. Điểm sàn và hộp giữ riêng.

- WILDTRACK giảm ở 7/7 góc khi chấm hộp riêng. Trên các cặp sàn kề chung giữa Duel và K14R, 135 người tệ hơn và 23 tốt hơn. Đối chiếu từng góc loại khỏi phép chấm vẫn cho cùng chiều. Đây là dấu hiệu phản bác khả năng chuyển miền ổn định.
- CITIC tăng điểm tổng nhưng một trong hai quỹ đạo giảm IDTP. Đổi nguồn detector thì nhóm hưởng lợi đảo lại. Nhiễu thời gian tổng hợp làm thay đổi cả mức tăng lẫn số lần đổi mã.
- K19 tăng điểm gộp trên CAVIAR. Trong ba clip bổ sung, trung bình theo clip giảm. Khi bỏ riêng ThreePastShop2cor, chênh lệch đổi dấu. Bốn MP4 chưa có GT phù hợp. Không chấm số khách bằng số mã.
- Chưa đề cử. Đóng các tập này ở vai trò hồi cứu. Phiên xác nhận tiếp theo cần khác nguồn ghi và chưa tham gia chọn thuật toán. Giữ riêng hình học, hiệu chuẩn, đồng hồ và mã theo phiên. Muốn ước lượng riêng ảnh hưởng tần số cần cùng một phiên quay nhanh có nhãn, so cùng thời điểm cuối trên luồng gốc và các luồng lấy thưa, tách việc chạy lại tracker với giữ nguyên local track. Không thể quy nguyên nhân chỉ từ hai bộ khác nhau cả người, cảnh, camera và FPS.

## Đối chứng bổ sung ngày 23/12/2026

Bổ sung MOT17-04, MOT17-11 và 500 khung MOT20-03 public train. Hai nguồn hộp A và C của MOT20 là cùng một cảnh. K19 thấp hơn Duel ở cả IDF1 và HOTA trên từng nguồn. Dù bỏ bất kỳ một quỹ đạo tham chiếu và giải lại phép ghép trên kết quả cố định, chênh IDTP vẫn âm ở cả bốn đầu vào. Đây là phép đo độ nhạy, không huấn luyện lại. [Các thành phần mất IDTP](ID_LOSS_CONTRASTS.csv) tách sai khác do không có hỗ trợ, phân tán và cạnh tranh mã.

[Thử bỏ từng cảnh](CAVIAR_SCENE_STRESS.csv) tách cả hai góc thuộc cùng nhóm. IDF1 gộp của K19 trên phần còn lại của 11 clip CAVIAR luôn cao hơn Duel trong 48 phép. Kết luận về số đổi và số nối sai phụ thuộc cảnh và kiểu ngắt tín hiệu. Mẫu hẹp gồm ba clip bổ sung có trung bình đều giảm, không mâu thuẫn với điểm cộng gộp của 11 clip. Chưa có bằng chứng cho việc chuyển sang một cửa hàng mới.

D14–15 đã thực hiện kiểm mất từng camera trên WILDTRACK và lấy thưa trước hoặc sau ByteTrack trên CITIC. K14R thua Duel cả bảy lần mất một góc. Tại nhịp 2 Hz trên cùng 164 mốc CITIC, dấu chênh lệch phụ thuộc vị trí lấy thưa. Không thể dùng một ngưỡng FPS duy nhất để giải thích mọi suy giảm. [Bảng và giới hạn](EXTERNAL_STRESS_RESULTS.md).

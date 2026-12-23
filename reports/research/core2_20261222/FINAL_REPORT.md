# SmartStore Core 2.0 · Kết quả kiểm chứng ngày 23/12/2026

**Core 2.0 cải thiện rõ trên một số phiên Retail. Khi chuyển sang dữ liệu khác, kết quả chưa ổn định so với G04 Duel.** Giữ Core 1.0 làm phiên bản chính. Chưa chọn Research Champion, không đổi cấu hình, trọng số hoặc hệ thống đang dùng.

[Biểu đồ so sánh tại máy](../../../.cache/core2-20261222-0313/EXT-FINAL-a/EXTERNAL_COMPARISON.png) · [Kết quả ngoài miền](EXTERNAL_VALIDATION.md) · [Chẩn đoán](ABLATION_STUDY.md) · [Kiểm lại số liệu](EXPERIMENT_LOG.md) · [Phiên bản và phục hồi](BEST_MODEL.md)

[Báo cáo PDF bốn trang tại máy](../../../output/pdf/SmartStore_Kiem_chung_2026-12-23.pdf) · [Biểu đồ lỗi và phục hồi](../../../.cache/core2-20261222-0313/EXT-MECHANISM-FIG-a/EXTERNAL_MECHANISMS.png) · [Thử nghiệm D14–28](EXTERNAL_STRESS_RESULTS.md) · [Biên nhận](EXTERNAL_EXPERIMENT_INDEX.csv)

## Dữ liệu ngoài Retail

Mỗi ô là điểm phần trăm và số lần đổi mã. Ba dòng đầu dùng Spatial IDF1 và đổi liền mốc trên sàn. CAVIAR dùng IDF1 hộp và IDSW BOX-T trong từng video, gồm gián đoạn. So sánh theo hàng. Không lấy trung bình các bộ. Các lần lặp giữ cùng điểm số và không nhân đôi mẫu.

| Nguồn | G04 Duel | K01R trực tuyến | K14R ngoại tuyến | K19 ngoại tuyến |
|---|---:|---:|---:|---:|
| WILDTRACK, 7 camera, 400 mốc | **47,71 / 552** | 40,43 / 1.165 | 42,20 / 1.068 | 40,77 / 1.016 |
| CITIC-MTMC, 2 camera, 4.087 mốc | 29,83 / **0** | 37,62 / 5 | **38,44** / 3 | **38,44** / 3 |
| CITIC, YOLOX cũ trên cùng phiên | 41,61 / 0 | 50,44 / 1 | 51,33 / 0 | 51,33 / 0 |
| CAVIAR, 11 video, 7.685 khung có nhãn | 61,44 / 41 | 61,44 / 41 | 61,44 / 41 | **64,30 / 37** |
| Bốn MP4, 9.077 khung | Chưa có nhãn chuẩn | — | — | — |

- **WILDTRACK.** So với Duel, K14R giảm 5,51 điểm Spatial IDF1 và tăng 516 lần đổi liền. Trên cùng 6.795 cặp hai đầu có khớp, 135 người xấu đi và 23 người tốt hơn. 10 giây trọn vẹn giảm 106/449 → 67/449. IDF1 hộp giảm ở 7/7 góc. TrackEval xác nhận HOTA theo ánh xạ mã chung giảm 26,83% → 25,12%, chủ yếu do liên kết. Phép ánh xạ chung là thước đo nội bộ của dự án.
- **CITIC-MTMC.** K14R và K19 tăng 8,61 điểm trên đầu vào chính. Chỉ có hai quỹ đạo trong vùng chấm. Một tăng 186 IDTP, một giảm 10. Số mốc sàn bị bỏ sót tăng 215 → 228. Đổi sang YOLOX, người hưởng lợi cũng thay đổi. Chưa chứng minh tăng đồng đều hay chuyển tốt sang cửa hàng mới.
- **Thư mục thực tế.** Chạy đủ 15 video. K19 tăng 2,86 điểm IDF1 gộp trên CAVIAR. Trên ba video bổ sung sau khi tách tệp trùng, trung bình theo clip giảm 1,00 điểm. Với bốn MP4, trong 103 cặp khác quyết định giữ mã giữa Duel và K14R, quan sát trực tiếp nghiêng Duel ở 50 cặp, K14R ở 9 cặp, 44 chưa rõ. Đây là lượt đọc định tính có chọn mẫu. Không quy phiếu thành điểm chính xác. Không dùng video đơn làm chứng cứ bàn giao đa camera.

Điểm ngoài miền đến từ cùng YOLOv9-C và cùng đầu vào ByteTrack trong từng phép so sánh chính. Kiểm thêm YOLOX riêng. Không mang cấu hình camera, topology hoặc mạng hỗ trợ chuyên Retail sang các nơi khác. G04 và Duel không có can thiệp phân biệt trong các lượt ngoài miền, đầu ra trùng nhau. Các kết quả là kiểm chứng hồi cứu. Chưa có phiên mù ở một cửa hàng khác.

## Kiểm tra bổ sung trước 18h ngày 23/12

**Đánh giá hộp đơn camera.** Các hàng dưới ghi IDF1 (%) / IDSW CLEAR. TrackEval giữ nguyên đầu vào giữa các nhánh của mỗi hàng. MOT17 dùng hộp đã khóa, phát lại từ ByteTrack. MOT20-03 dùng cùng 500 khung đầu với hai nguồn, A từ YOLOX-Tiny, C từ YOLOv9-C. Không so sánh chéo với các hàng sàn hay BOX-T. Các phép này kiểm tra giữ mã trong một góc, chưa kiểm chứng bàn giao góc.

| Bộ kiểm | G04 Duel | K01R | K14R | K19 |
|---|---:|---:|---:|---:|
| MOT17-04 | 43,71 / 40 | 43,71 / 40 | 43,71 / 40 | 38,09 / 32 |
| MOT17-11 | 54,45 / 31 | 54,44 / 32 | 54,44 / 32 | 52,64 / 28 |
| MOT20-03 A | 63,16 / 85 | 63,16 / 84 | 63,16 / 84 | 51,12 / 92 |
| MOT20-03 C | 41,72 / 10 | 41,67 / 9 | 41,67 / 9 | 30,25 / 18 |

**Ít lần đổi có thể che đi một lần bám nhầm kéo dài.** K19 giảm số đổi ở hai cảnh MOT17, đồng thời giảm IDF1 và HOTA. Trên MOT17-04, giảm phân tán thu hồi 578 mốc nhưng chi phí nhiều người tranh cùng mã tăng 2.389, làm mất ròng 1.811 mốc đúng ID. Trên CAVIAR, cùng hai thành phần là +740 và −113, tăng ròng 627. Khi bỏ từng quỹ đạo, lợi thế IDTP trên CAVIAR vẫn dương, còn chênh lệch ở MOT17, MOT20 và WILDTRACK vẫn âm. [Bỏ đồng thời các góc của từng cảnh CAVIAR](CAVIAR_SCENE_STRESS.csv) vẫn cho IDF1 gộp cao hơn ở cả 48 phép, nhưng chỉ điều kiện sạch không tăng đổi lẫn nối sai trong mọi phép bỏ. Đây là đánh giá lại cùng mẫu, chưa đủ để đề cử K19.

**Bốn MP4 cửa hàng.** Ngoài mẫu bất đồng chọn trước, [64 đoạn kiểm theo thời gian](RETAIL_WINDOWS.csv) cho 244 cặp có đích rõ. Khi không can thiệp, Duel khớp 234 cặp, K14R 232 và K19 229. Còn 82 trường hợp chưa rõ và 14 không có đích trong 340 hộp đầu. Khi ngắt toàn bộ detection vượt giới hạn ByteTrack một khung, K19 khớp 213 trong 231 cặp đủ nguồn, 7 sang hộp khác, 11 đứt. Duel đứt cả 231 cặp. Khi ngắt từng nửa ảnh, K19 tiếp tục nối được nhiều hơn nhưng cũng tăng nối sai. Các cặp được đọc bằng mô hình thị giác một lượt. Chưa có nhãn độc lập để tính IDF1 cho bốn tệp này.

**Căn cứ ưu tiên kỹ thuật.** Trên WILDTRACK, 444 trong 454 mốc đúng ID K14R mất so với Duel thuộc phần một người bị phân tán qua nhiều mã. Khi thay riêng tung độ đáy bằng nhãn cho 18.384 nguồn và giữ đủ 25.776 nguồn, Duel tăng từ 47,71 lên 61,57%, K14R từ 42,20 lên 53,07%. K14R vẫn còn 1.040 điểm dư có phiếu của một người đã khớp, Duel còn 98. Đây là [đối chứng dùng đáp án](WILD_FOOTPOINT_CHAIN.csv), không dùng để xếp hạng. Cần giải quyết đồng thời ước lượng chân và chọn thành viên nhóm, sau đó kiểm nối đoạn ở cảnh đông.

## Mốc Retail để đối chiếu

Nguồn A của Core 1.0 khác detector với R0 C. Cùng cột R1 sử dụng dấu vết camera đã khóa. R3 là hồi cứu và cùng phiên ghi gốc với R0. Dấu gạch thể hiện chưa có cùng đối chứng. Mỗi cột điểm là **Spatial IDF1 % / đổi liền**. Nhầm và mất theo các cửa sổ 10 giây ở pha chính R1, khác với FN theo sàn.

| Phương pháp | R0 C | R1 | R3 hồi cứu | R1 nhầm / mất |
|---|---:|---:|---:|---:|
| Core 1.0, chỉ R0 A đạt 65,3256 / 94 | — | — | — | — |
| G04 Duel | 85,1770 / 33 | 52,5854 / 553 | 53,1287 / 453 | 327 / 2.145 |
| ID5 gap | 85,1869 / 33 | 56,8107 / 541 | — | 223 / 2.250 |
| T50 | 85,1869 / 33 | 56,9063 / 407 | — | 223 / 2.294 |
| C05 | 85,1519 / 31 | 56,9205 / 387 | — | 223 / 2.291 |
| C06 | 85,1869 / 33 | 56,9170 / 393 | — | 223 / 2.294 |
| K01R control | 82,6822 / 12 | 60,9364 / 144 | 57,2021 / 235 | 149 / 1.084 |
| K07 peer_split | 84,0610 / 12 | **73,1330** / 142 | 61,3293 / 237 | 232 / 1.095 |
| K14R stable | 90,7784 / 9 | 72,7530 / **139** | 60,2216 / 238 | 100 / 1.048 |
| K19 handover | **95,9519 / 7** | 72,8713 / 141 | 64,7409 / 238 | **44** / 1.017 |
| K20 joint_live | 82,6822 / 12 | 66,6189 / 141 | 58,5387 / 225 | 95 / **973** |

K07 và K09 peer_split cùng cao nhất R1 về Spatial IDF1 trong Q13. K07 có 232 mốc nhầm, K19 có 44. Điểm cao nhất ở một cột chưa đủ để chọn. So trực tiếp Duel → K19 trên R1, 23.783 cặp liền chung có 532 → 133 lần đổi. Với 119 khoảng gián đoạn có cùng hai đầu khớp, cả hai có 13 lần đổi. Lợi ích rõ nhất là giữ mã ở mốc kề. Bước phục hồi vẫn cần bằng chứng tốt hơn. Trong [bảng lịch sử](EXPERIMENT_RESULTS.csv), với R3 dùng known_other và known_missing khi chỉ nói về phần có nhãn. Ví dụ Duel là 1.082 / 3.425, tổng lịch sử gồm các mốc chưa rõ là 1.147 / 3.474.

[Q13](../../../.cache/core2-20261222-0313/Q13/CHECKS.json) giữ đủ 591 dòng, 193 ứng viên không đạt. Bản phân tích chọn 27 dòng mốc và nhánh chính, kèm [từng quỹ đạo](PER_TRAJECTORY_RESULTS.csv), [từng góc](PER_CAMERA_RESULTS.csv), [lý do](QUALITY_GATE.csv). Các phép D32R, D33, D34 đã đối chiếu trùng băm. Số lần lặp hoặc số biến thể không phải bằng chứng về khả năng tổng quát.

## Vấn đề cần sửa trước

1. **Chọn thành viên nhóm trước Fusion.** Trên WILDTRACK chỉ đổi cách gom làm số lần đổi liền tăng 552 → 991. Trong phép kiểm 19.979 hộp khớp, số mốc-người tách tăng 1.564 → 2.111 trên 5.168 cơ hội. Mã lẫn đồng thời giảm 519 → 477, còn độ phủ cặp đúng giảm 80,42% → 73,91%. Giảm số nhóm lẫn mà không đo tách sẽ dẫn đến kết luận sai.
2. **Giữ nhất quán khi đổi góc.** Có 148 khoảng trống mà Duel giữ mã ở hai đầu và qua góc hỗ trợ, còn K14R tách một đầu dù góc hỗ trợ vẫn thống nhất. Với 129 lần tập camera khớp ở hai mốc liền không giao nhau, Duel giữ được một mã nhất quán 40 lần, K01R 9, K14R và K19 mỗi nhánh 23. [Định nghĩa và độ nhạy](ABLATION_STUDY.md) tách thay đổi tập góc khớp khỏi bàn giao vật lý.
3. **Thời gian và dữ liệu.** WILDTRACK 2 Hz khiến bộ nhớ đòi ba phiếu quá khứ trong một giây không có đủ cơ hội. CITIC nhạy với trễ giả lập. Cần đối chứng tốc độ lấy mẫu trên cùng recording phát triển trước khi thay quy tắc, có kiểm gộp sai, mất dấu và giao cắt. Dùng phiên khác có nhãn để xác nhận, không chọn ngưỡng trên dữ liệu vừa kiểm.

## Hình học, phát hành và vận hành

Site03 giữ MAP_ONLY. [Nghiên cứu ShopMap](SHOPMAP_CORE_2_REPORT.md) ghi 39,50% diện tích danh định thiếu bằng chứng. Trùng băm hình học và kết quả mô phỏng E01 không chứng minh độ chính xác thực địa. Không ghép quỹ đạo từ các tập trên sang Site03. [Quy trình hiệu chuẩn](SHOPMAP_CALIBRATION_GUIDE.md) cần kích thước và kiểm chứng độc lập. Chưa có số liệu cải thiện độ chính xác 2D hoặc 3D ngoài thực địa ở vòng này.

Sai mã làm tăng giả số lượt đi qua kệ, làm ngắn thời gian dừng hoặc chuyển thời gian của một khách cho người khác. Chưa dùng các quỹ đạo này để đổi bố trí kệ, tính giao dịch, tỷ lệ mua hoặc quyết định nhân sự. Cần nhãn vùng, lượt qua và POS cùng cửa hàng, cùng thời gian nếu đánh giá doanh thu.

## Kiểm chứng và giới hạn

Đã kiểm [25 bảng chính](EXTERNAL_EVIDENCE.json), 25 bảng bổ sung đến D27 và 54 hàng [D28](CAVIAR_SCENE_STRESS.csv), tổng 51 bảng với 5.128 dòng dữ liệu. Có 43 [biên nhận ban đầu](RUNS.csv) và 34 [biên nhận D13–27](EXTERNAL_EXPERIMENT_INDEX.csv) và [hai lượt D28](EXT_SCENE_EVIDENCE.json), tính cả hai lần đọc ảnh lỗi và hai lượt tần số không thành công đã loại. Không đếm một lượt chạy lặp là một tập mới. Trình kiểm chạy được từ 103 tệp Git tách riêng, không cần video hoặc GPU. Trong hợp 128 tệp mã và cấu hình ghim của các bản kê nguồn, 46 tệp nằm ngoài Git, do đó chỉ Git chưa đủ để tái tạo từ ảnh.

Đã phát lại Core 1.0 khớp từng byte, 1.218 mốc và 8.475 quan sát. Hồi quy đạt 10 ShopMap, 615 G04, 5 WILDTRACK, 346 Core 2 và 120 kiểm thử ngoài miền. Đây là kiểm tra phần mềm. Chưa có phản biện độc lập mới vì công cụ điều phối từ chối khởi tạo tác nhân phụ với tên mô hình kế thừa. Kiểm tra bằng bộ chấm và cây tách không thay thế việc có người gán nhãn thứ hai.

[Hướng dẫn kiểm số liệu bằng Python chuẩn](EXPERIMENT_LOG.md) · [Tệp đang chọn và băm checkpoint](BEST_MODEL.md) · [Sự cố và cách khắc phục](FAILED_EXPERIMENTS.md) · [Trạng thái tiếp quản](AUTONOMOUS_STATE.json) · [Nguồn khoa học](RESEARCH_LOG.md).

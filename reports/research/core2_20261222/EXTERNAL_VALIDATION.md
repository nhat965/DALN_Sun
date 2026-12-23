# Core 2.0 so với G04 Duel trên dữ liệu ngoài MMPTRACK Retail

**Kết luận ngày 23/12/2026** · K14R giảm trên WILDTRACK, tăng trên CITIC ở chủ yếu một quỹ đạo và hòa về IDF1 hộp trên 11 video CAVIAR. K19 có lợi ở tổng CAVIAR nhưng kém Duel trên WILDTRACK. Bốn MP4 cửa hàng chưa đủ nhãn. Giữ Core 1.0 vận hành. Chưa có cơ sở dùng số mã làm số lượt khách hoặc dùng thời gian bám ở kệ để điều phối nhân viên.

[Biểu đồ tại máy](../../../.cache/core2-20261222-0313/EXT-FINAL-a/EXTERNAL_COMPARISON.png) · [Kết quả từng phiên](EXTERNAL_RESULTS.csv) · [Điều kiện đề cử](EXTERNAL_GATE.csv) · [Cách kiểm lại](EXPERIMENT_LOG.md) · [Tách ảnh hưởng từng bước](ABLATION_STUDY.md)

[Báo cáo PDF bốn trang tại máy](../../../output/pdf/SmartStore_Kiem_chung_2026-12-23.pdf) · [Biểu đồ lỗi và phục hồi](../../../.cache/core2-20261222-0313/EXT-MECHANISM-FIG-a/EXTERNAL_MECHANISMS.png) · [Thử nghiệm D14–28](EXTERNAL_STRESS_RESULTS.md) · [Biên nhận](EXTERNAL_EXPERIMENT_INDEX.csv)

## Kết quả chính trên từng tập

Số đo trong mỗi ô gồm **điểm % / số lần đổi**, theo đúng thước đo của dòng. K01R chạy theo thời gian. K07, K14R và K19 xử lý cả phiên, có thể dùng mốc phía sau. K19 nối trên đầu ra K14R. Duel + K19 chỉ áp bước nối đó lên đối chứng. Không so tốc độ hoặc cộng điểm qua các dòng.

| Phạm vi | Thước đo | G04 Duel | K01R | K14R | K19 |
|---|---|---:|---:|---:|---:|
| WILDTRACK, 7 góc | Spatial IDF1 / đổi liền | **47,7056 / 552** | 40,4294 / 1.165 | 42,1955 / 1.068 | 40,7670 / 1.016 |
| CITIC-MTMC, 2 góc, Y9 | Spatial IDF1 / đổi liền | 29,8325 / **0** | 37,6151 / 5 | **38,4438** / 3 | **38,4438** / 3 |
| CITIC, cùng phiên, YOLOX cũ | Spatial IDF1 / đổi liền | 41,6135 / 0 | 50,4448 / 1 | 51,3344 / 0 | 51,3344 / 0 |
| WILDTRACK, hộp chung mã | IDF1 / tổng đổi BOX-T trong từng góc | **40,2383 / 2.463** | 36,1797 / 2.912 | 36,7549 / 2.805 | 35,8760 / 2.689 |
| CAVIAR, 11 clip | IDF1 / đổi BOX-T | 61,4356 / 41 | 61,4356 / 41 | 61,4356 / 41 | **64,2968 / 37** |
| Bốn MP4 | Không có nhãn hộp hoặc danh tính đã xác minh | — | — | — | — |

**Phạm vi.** [Quy tắc](EXTERNAL_PROTOCOL.md) đã khóa trước chấm. Đây là kiểm chứng hồi cứu. Các bộ WILDTRACK, CITIC và một phần CAVIAR đã xuất hiện trong nghiên cứu trước. Chỉ chấm với nhãn tương ứng của mỗi tập. Không sử dụng cấu hình sàn, camera, mạng lọc hỗ trợ hoặc topology dành riêng cho Retail ở miền khác. Phiên nào dùng phiên nấy, không ghép khách giữa video. Không đưa ảnh lên dịch vụ ngoài. Không mở Retail 5 hoặc 6. Không dùng Site03 để chấm.

**Điều kiện so sánh.** Cùng detector YOLOv9-C và cùng ByteTrack cho mỗi đầu vào chính. WILDTRACK dùng hộp detector đã gắn với track, đúng bộ chuyển đổi gốc. Video đơn và CITIC lấy hộp lọc ở mốc có quan sát. Không dùng hộp dự báo đơn thuần. Cả hai thuật toán giữ đúng tập nguồn chiếu được. G04 và Duel có dự đoán trùng nhau, số lần can thiệp Duel bằng 0 ở các lần chạy này. Vì vậy có thể đối chiếu kết quả đầu ra của Duel trên các miền đã xem, chưa đo được lợi ích riêng khi cơ chế Duel thực sự kích hoạt.

**Thước đo.** Spatial IDF1 dùng đối chiếu sàn trong 0,5 m danh định rồi ghép mã một đối một trên phiên. Đổi liền yêu cầu khớp người ở hai mốc kề nhau. Đổi sau khoảng trống được tách riêng. Mốc lẫn là tổng số lần khớp vào người khác với người chiếm đa số của từng mã. Đây là dấu hiệu lẫn sau gán mã, khác với nhóm nguồn bất đồng trước Fusion. IDF1 hộp dùng IoU 0,5. BOX-T đếm thay mã qua hai lần khớp kế tiếp, gồm cả gián đoạn. CLEAR ưu tiên giữ cặp đã khớp trước đó. Xem [đối soát bằng TrackEval](TRACKEVAL.csv). Một người nhiều góc có thể góp nhiều hộp.

## WILDTRACK

400 mốc từ 0 đến 1995 cách 5 ở 2 Hz, đủ 2.800 ảnh, 313 người theo phiên, 9.518 mốc-người trên sàn và 42.721 hộp. Ảnh 2000 không có nhãn tương ứng. Lượt khởi tạo trống trên 40 mốc cuối là phần giao với 400 mốc nên báo riêng. Duel đạt 65,4024% và 29 đổi liền trên đoạn ngắn, K14R đạt 56,1390% và 135 đổi. Không cộng đoạn này vào mẫu chính.

| Chỉ tiêu trên 400 mốc | Duel | K14R | K19 |
|---|---:|---:|---:|
| Khớp / thừa / thiếu điểm sàn | 7.587 / 5.232 / 1.931 | 7.584 / 6.000 / 1.934 | 7.584 / 6.000 / 1.934 |
| IDTP sàn | 5.328 | 4.874 | 4.709 |
| Đổi sau khoảng trống sàn | 256 | 269 | 241 |
| Mốc lẫn mã sau gán | 530 | 678 | 1.758 |
| MAE số người mỗi mốc | 8,3625 | 10,22 | 10,22 |
| Bám đúng trọn 10 giây theo bộ chấm | 106/449 | 67/449 | 67/449 |
| HOTA hộp, ánh xạ chung | 26,833% | 25,115% | 24,677% |
| AssA / DetA hộp, ánh xạ chung | 23,842 / 30,291% | 20,945 / 30,222% | 20,238 / 30,184% |
| HOTA gộp bảy chuỗi tách biệt | 32,409% | 30,805% | 29,965% |
| IDSW CLEAR gộp bảy chuỗi | 2.403 | 2.739 | 2.623 |

Trên **6.795 cặp liền có cùng hai đầu khớp sàn** ở cả Duel và K14R, 160 lần đổi được gỡ, 671 lần đổi mới phát sinh. Mức tăng ròng là 511 trên giao này và 516 trên toàn bộ. Tính theo người, 23 tốt hơn, 135 tệ hơn, 109 ngang, 46 không có cơ hội đối chiếu. Cùng 360 điểm bắt đầu hành trình, số mốc đúng người giảm từ 3.753 xuống 3.358, số mốc mất mã gốc khi người còn nhãn tăng từ 1.428 lên 1.604. MAE vị trí của phần **đã khớp** giảm từ 0,184 xuống 0,178 m danh định, trong khi số điểm thừa và lẫn mã tăng. Không dùng sai số có điều kiện này làm độ chính xác tổng thể.

Trong 36.977 hộp ByteTrack, 25.776 hộp đủ điều kiện chiếu. Trước chiếu, 20.463 hộp khớp. Sau chiếu, các nhánh cùng 19.979 khớp, 5.797 thừa, 22.742 thiếu, nên có thể kiểm riêng hiệu ứng đổi mã trên cùng hộp. IDF1 của K14R giảm ở **7/7 góc**, nhiều nhất ở C4 của WILDTRACK, từ 39,78% xuống 28,95%. Đây là camera của bộ này. Không có liên hệ hiệu chuẩn với C4 Retail. Bỏ từng góc khi **chấm**, giữ nguyên toàn bộ dự đoán, IDF1 trên các góc còn lại vẫn giảm. Xem [theo camera](MULTIVIEW.csv), [chiếu](EXTERNAL_PROJECTION.csv) và [gián đoạn](WILD_GAPS.csv).

Trong phép chấm hộp chung ánh xạ, từng cặp camera × mốc là một đơn vị khớp. Đây là chẩn đoán nội bộ có trọng số theo số hộp quan sát. Chỉ báo HOTA và Identity ở phạm vi này. IDSW, phân mảnh và MOTA của TrackEval chỉ báo cho từng chuỗi camera và kết hợp bằng quy trình của bộ chấm. Không tính IDSW trên chuỗi xen kẽ góc.

## CITIC-MTMC capture3

Bộ MTMC xác định qua [manifest](../../../datasets/manifests/citic-mtmc-capture3.json) gồm HallSeg và HallWide tại một sảnh. Mỗi góc 4.094 khung, chấm 4.087 mốc 25 Hz, gồm cả mốc trống. Áp cùng hợp hai đa giác cho dự đoán và nhãn. Có 1.769 mốc của hai quỹ đạo tham chiếu trong miền chấm. Vị trí có nguồn gốc dựng lại, thời gian theo chỉ mục, chưa xác nhận đồng bộ vật lý.

| Đầu vào | Đóng góp IDTP A | Đóng góp IDTP B | Thừa | Thiếu | Đổi sau khoảng trống |
|---|---:|---:|---:|---:|---:|
| YOLOv9-C, Duel → K14R | 333 → 519 | 326 → 316 | 1.095 → 1.034 | 215 → 228 | 4 → 4 |
| YOLOX cũ, Duel → K14R | 515 → 507 | 300 → 474 | 653 → 581 | 274 → 297 | 3 → 4 |

**Tăng 8,61 điểm phần trăm trên đầu vào chính**, song A tăng 186 IDTP và B giảm 10. Ở YOLOX, người hưởng lợi đảo lại. Hai dòng cùng sảnh và nhãn. Không coi đây là hai lần kiểm chứng độc lập. Trên bảy điểm bắt đầu chung Y9, số mốc giữ đúng người tăng 813 → 987 và mất mã khi còn nhãn giảm 196 → 51. Cả hai đều chưa giữ đúng trọn một lượt 10 giây. Đổi liền của Duel đã bằng 0 nên không có cơ hội chứng minh giảm thêm 10%. K14R phát sinh ba lần đổi. Không tính HOTA hộp ở đây.

Khi làm trễ HallSeg 5 mốc sau ByteTrack, chênh lệch còn 0,65 điểm phần trăm (27,514% → 28,168%). Nếu bỏ HallSeg, hai điểm là 41,203% và 41,232% nhưng cả hai thiếu 487 mốc. Nếu bỏ HallWide, hai điểm là 28,775% và 28,910%, thiếu 1.030 và 1.028. Không điều chỉnh đồng hồ từ kịch bản giả lập. [Từng người](CITIC_TRAJECTORIES.csv) · [Mất và trễ từng camera](CITIC_STRESS.csv).

## Toàn bộ thư mục thực tế

Đã chạy 11 MPG và bốn MP4 như các phiên riêng trên mặt ảnh. Chưa có cơ sở hình học và đồng bộ để ghép chúng thành một cửa hàng đa camera. Giữ tỷ lệ quy ước sáu đơn vị theo chiều cao ảnh. Hai MP4 có FPS phân số, kiểm thêm Duel với tần số nguyên gần nhất, dự đoán không đổi.

### CAVIAR

Giải mã 7.689 khung theo thứ tự, chấm 7.685 khung có XML. Bỏ đúng ba khung đuôi của EnterExitCrossingPaths2cor và một khung đuôi của Meet_Crowd. Hai cách giải mã cho cùng pixel theo thứ tự. FFmpeg cảnh báo DTS ở Meet_Crowd, có 286 bước thời gian không đều. Bỏ riêng video này, Duel và K14R vẫn cùng 62,7008% IDF1 và 40 lần đổi BOX-T. Chưa chứng nhận đồng bộ giữa góc hành lang và góc trước.

| Chỉ tiêu | Duel | K14R | K19 | Duel + K19 |
|---|---:|---:|---:|---:|
| IDF1 hộp, gộp sau ghép riêng 11 clip | 61,4356% | 61,4356% | 64,2968% | 63,9317% |
| IDF1 trung bình đều theo clip | 62,7400% | 62,7400% | 64,3182% | 64,1395% |
| HOTA TrackEval | 52,256% | 52,255% | 54,003% | 53,963% |
| IDSW BOX-T / CLEAR | 41 / 37 | 41 / 37 | 37 / 32 | 39 / 34 |
| Phân mảnh BOX-T / CLEAR | 236 / 178 | 236 / 178 | 236 / 178 | 236 / 178 |

Cùng 23.793 hộp tham chiếu và 20.035 dự đoán. K19 cải thiện IDF1 gộp 2,86 điểm, nhưng chỉ thêm 0,37 điểm so với đặt bước nối tương tự trên Duel. Ở ShopAssistant1front, CLEAR tăng 9 → 15 đổi mã. Video này trùng SHA với SS-CAV4. Nhóm bổ sung còn ba clip sau khi tách tệp trùng và bảy tệp cũ.

Trên ba clip bổ sung, điểm gộp tăng 65,60% → 67,57% nhưng trung bình đều giảm 66,48% → 65,48%. Bỏ ThreePastShop2cor, chênh lệch gộp K19 trừ Duel đổi thành −5,07 điểm. Trên 11 clip, bỏ từng nhóm cảnh thì chênh vẫn dương, từ +1,75 đến +3,99 điểm. IDSW có thể hòa. Phép kiểm không tạo tập mù. [Nhóm clip](CAVIAR_GROUPS.csv) · [Độ nhạy theo cảnh](CAVIAR_SCENES.csv).

### Bốn MP4 không có nhãn chuẩn

| Tệp | Khung | Mã đã cấp, Duel → K14R | Đổi mã khi local giữ nguyên, gồm gián đoạn | Cặp khác quyết định | Nghiêng Duel / K14R / chưa rõ |
|---|---:|---:|---:|---:|---:|
| retail 1.mp4 | 1.452 | 105 → 122 | 11 → 51 | 50 | 27 / 7 / 16 |
| retail 2.mp4 | 1.810 | 21 → 27 | 8 → 23 | 21 | 10 / 0 / 11 |
| retail 3.mp4 | 4.485 | 27 → 33 | 18 → 24 | 22 | 4 / 1 / 17 |
| retail 4.mp4 | 1.330 | 22 → 25 | 5 → 14 | 10 | 9 / 1 / 0 |
| Tổng số chỉ báo theo clip | 9.077 | 175 → 207 | 42 → 112 | 103 | 50 / 9 / 44 |

Local có thể sai. Số mã đã cấp khác số khách. Không có IDF1, HOTA, MOTA hoặc số lần đổi ID đã xác minh cho bốn tệp này. Lỗi quay về mã ban đầu A → B → A quanh mốc 320, 325 và 329 của retail 2 còn xuất hiện. Xem [mẫu theo thời gian](VIDEO_SAMPLE.csv) và [cặp khác quyết định](VIDEO_EDGES.csv).

- D4 kiểm 216 khung trong 24 đoạn. Đánh dấu 47 bộ ba mốc, 42 đủ hộp đơn trị, 41 ổn định khi xê dịch điểm. Duel, K01R, K14R và K19 đều cùng mã tại ba mốc của cả 42 bộ rõ. Không đảm bảo các mốc giữa cũng đúng.
- D2 và D8 kiểm hợp 311 cạnh tranh chấp. Dùng 48 nhận xét đã khóa và 158 dải hình mới giảm chi tiết, ẩn tên nhánh và ID. Khoảng vượt một giây và trường hợp mơ hồ giữ chưa rõ. 144 cạnh khác nhau giữa Duel và K14R, nhưng 41 chỉ khác vì có mốc xen giữa. Trong 103 cặp thật sự khác quyết định giữ mã hai đầu, 50 nghiêng Duel, 9 nghiêng K14R, 44 chưa rõ. Nếu mọi trường hợp chưa rõ nghiêng cùng một phía thì chênh số phiếu K14R trừ Duel nằm trong [−85, +3]. Với K19 có 261 cặp, lần lượt 70, 10, 181 và biên [−241, +121].
- Đây là nhận xét định tính một lượt, đã biết một số tổng trước khi đọc, chọn mẫu bất đồng có chủ đích, nhiều cạnh có thể thuộc cùng sự kiện. Các biên trên chỉ biểu thị độ nhạy với thông tin thiếu. Cần nhãn độc lập theo thời gian cho các đoạn đông người, giao cắt và khuất, kèm đoạn không tranh chấp.

## Điều kiện ra quyết định

Không nhánh nào đáp ứng đồng thời yêu cầu [đã định trước](EXTERNAL_PROTOCOL.md) trên hai tập đa camera chính. Điều kiện gồm tăng ít nhất một điểm phần trăm Spatial IDF1, giảm tối thiểu 10% đổi liền, tốt hơn trên giao ở nhiều người, không tăng lẫn, FN, đổi sau khoảng trống hoặc giảm số hành trình trọn vẹn. Khi thiếu cơ hội giảm, không công nhận là đã cải thiện. Dữ liệu ngoài vẫn được giữ làm bằng chứng kiểm chứng hồi cứu. Không sử dụng để chọn lại ngưỡng.

## EXT-D13 · Nguyên nhân thiếu góc chung trên WILDTRACK

Hai lần đọc lại từ ảnh thật, giữ nguyên các dự đoán D11. [Giao thức đã chốt](EXTERNAL_VISIBILITY_PROTOCOL.md) đếm mỗi cặp mốc liền của một người có nhãn sàn đúng một lần. Bảng dưới dùng cùng mẫu số 9.171 ở cả ba bước.

| Nguồn của tập góc | Có góc chung | Đủ hai đầu, khác hẳn góc | Chỉ một đầu | Không đầu nào |
|---|---:|---:|---:|---:|
| Hộp chú thích hợp lệ trong ảnh | 9.171 | 0 | 0 | 0 |
| Hộp ByteTrack khớp chú thích | 7.302 | 124 | 821 | 924 |
| Hộp khớp và chiếu được lên sàn | 7.171 | 129 | 888 | 983 |

Trong 129 cặp cuối cùng khác hẳn góc, 116 cặp đã mất giao trước khi chiếu và 13 cặp mất giao sau khi chiếu. Tám cặp trong số 124 trước chiếu không còn đủ hai đầu. Có 1.745 cặp thiếu ít nhất một đầu từ trước chiếu, tăng thêm 126 sau chiếu. Chú thích có thể bao gồm người bị che. Không phân biệt được lỗi detector, ByteTrack, che khuất hoặc điều kiện khớp chỉ từ bảng này. **Không có mẫu trong đó hai tập hộp chú thích hoàn toàn tách nhau.** D11 chưa kiểm được tình huống chuyển giữa hai khu vực vật lý không chồng lấn.

Trên 42.721 hộp tham chiếu, 20.463 khớp trước chiếu. Trong số này, 484 hộp mất do bị gạt khi chiếu, còn 19.979 khớp. Không có khớp mới hoặc thay hộp khớp. C3 của WILDTRACK mất 191/3.420, cao nhất về số lượng và tỷ lệ. Mã C3 của Retail thuộc cấu hình khác. Kết quả này chưa chứng minh sai hiệu chuẩn.

Trên **7.300 cặp có khớp ở hai đầu sau chiếu**, theo định nghĩa D11, Duel giữ một mã duy nhất không lẫn ở cả hai đầu trong 4.364 cặp (59,78%), K01R 3.729 (51,08%), K14R 3.792 (51,95%), K19 3.828 (52,44%). Còn 1.871 cặp không chấm được theo phép này. Đây là chỉ báo nhất quán cục bộ, tách riêng với Spatial IDF1. Với 3.269 cặp có phiếu ổn định, Duel đạt 2.414 và K14R 2.192. Ưu tiên khôi phục đúng nguồn đầu vào và kiểm tách nhóm cả khi còn góc chung.

[Chi tiết theo ba tầng](WILD_VISIBILITY.csv) · [Theo camera](WILD_VISIBILITY_CAMERAS.csv) · [Biên nhận](EXT_VISIBILITY_EVIDENCE.json).

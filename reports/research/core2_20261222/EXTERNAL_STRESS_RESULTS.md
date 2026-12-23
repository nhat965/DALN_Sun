# SmartStore · Độ bền và nguyên nhân đổi mã trên dữ liệu ngoài Retail

Ngày 23/12/2026, nghiên cứu nội bộ. **Giữ Core 1.0 trong vận hành. Chưa có Core 2.0 đủ bằng chứng thay G04 Duel ở nhiều miền.** Đầu vào từng phép được ghim theo [giao thức chính](EXTERNAL_PROTOCOL.md). Xem [bảng so sánh gốc](EXTERNAL_VALIDATION.md) để đọc điểm sạch đầy đủ. Mỗi nguồn có hai lượt tái lập, tính điểm trên một lượt duy nhất. Các phép gây mất dữ liệu, phép dùng nhãn và kiểm bằng mắt được tách riêng bên dưới.

K01R chạy trực tuyến. K14R và K19 có hậu xử lý ngoại tuyến. Duel + K19 chỉ đặt cùng bước nối lên dự đoán của Duel. Các điểm phần trăm dưới đây chỉ so trong cùng một hàng với cùng thước đo. IDSW CLEAR, IDSW của BOX-T và số đổi liền mốc trên mặt sàn có định nghĩa khác nhau. Không cộng điểm nhiều tập. Mọi mã kỹ thuật hết hiệu lực khi hết phiên.

## D14 · WILDTRACK, một góc hỏng có giải thích được khoảng cách?

**Không.** Trên cả bảy phép bỏ riêng từng camera trước khi chiếu, K14R có Spatial IDF1 thấp hơn và đổi nhiều hơn Duel. Kết luận về số đổi giữ nguyên khi chỉ xét những cặp liền mà cả hai nhánh đều khớp được người ở hai đầu. Hai phép bỏ nhiều góc cho cùng hướng. Giữ 400 mốc và 9.518 vị trí nhãn trên sàn, tần số danh định 2 Hz.

| Luồng đầu vào | Spatial IDF1 Duel / K14R | FN Duel / K14R | Đổi liền trên cặp chung Duel / K14R | Cặp chung |
|---|---:|---:|---:|---:|
| Đủ 7 góc | 47,71 / 42,20% | 1.931 / 1.934 | 537 / 1.048 | 6.795 |
| Mất C1 | 46,00 / 43,64% | 2.132 / 2.128 | 483 / 925 | 6.573 |
| Mất C2 | 44,51 / 38,75% | 3.387 / 3.372 | 397 / 783 | 5.510 |
| Mất C3 | 52,51 / 46,42% | 2.136 / 2.148 | 440 / 784 | 6.598 |
| Mất C4 | 48,43 / 44,01% | 2.021 / 2.025 | 538 / 1.014 | 6.708 |
| Mất C5 | 48,15 / 40,02% | 2.055 / 2.060 | 476 / 946 | 6.635 |
| Mất C6 | 45,76 / 39,88% | 2.464 / 2.467 | 502 / 893 | 6.159 |
| Mất C7 | 48,25 / 43,33% | 2.047 / 2.056 | 516 / 998 | 6.651 |
| Mất C2, C4, C6 | 39,58 / 36,49% | 4.292 / 4.280 | 337 / 611 | 4.583 |
| Mất C1, C3, C5, C7 | 47,22 / 43,02% | 3.204 / 3.206 | 289 / 417 | 5.409 |

Khi bỏ C3, điểm tăng cùng lúc với số bỏ sót. Không nên tắt C3 chỉ để tăng điểm. Mất C2 làm K14R bỏ sót thêm 1.438 vị trí. Trên luồng đủ, với dưới 20, 20–29 và từ 30 người có nhãn trong khung hiện tại, Duel lần lượt đổi 8,08, 7,76 và 8,76 lần trên 100 cặp có khớp liền. K14R đạt 14,77, 15,62 và 16,42. Mật độ chỉ mô tả nhóm khung, chưa tách được độ khó từng vùng hoặc quỹ đạo.

[Giao thức D14–16](EXTERNAL_STRESS_PROTOCOL.md) · [Mất camera](WILD_DROPOUT.csv) · [Mật độ](WILD_DENSITY.csv)

## D15 · CITIC-MTMC, nhịp xử lý và thời điểm chạy ByteTrack

Hai camera có 4.087 mốc gốc, 1.769 vị trí trong vùng chấm của hai quỹ đạo. Trên toàn bộ, điểm Duel / K14R là 29,83 / 38,44%. Để so công bằng giữa các nhịp, bảng dưới chỉ chấm cùng 164 mốc cách một giây, gồm 71 vị trí có nhãn. Cột nguồn đếm tất cả quan sát đã chiếu trong luồng được xử lý ở nhịp đó trước khi giới hạn còn 164 mốc.

| Cách tạo luồng | Nguồn | Duel | K14R | IDTP của A, B ở Duel → K14R |
|---|---:|---:|---:|---:|
| 25 Hz, không thay đổi | 3.584 | 30,00% | 38,20% | 13, 14 → 21, 13 |
| 5 Hz, lấy thưa sau ByteTrack | 715 | 46,67% | 37,08% | 19, 23 → 21, 12 |
| 5 Hz, lấy thưa trước ByteTrack | 710 | 45,90% | 44,07% | 20, 22 → 20, 19 |
| 2 Hz, lấy thưa sau ByteTrack | 288 | 42,22% | 37,29% | 19, 19 → 19, 14 |
| 2 Hz, lấy thưa trước ByteTrack | 198 | 36,36% | 46,04% | 14, 12 → 14, 18 |

Ở 2 Hz kết luận đảo chiều tùy cách tạo luồng. Khi chạy ByteTrack trực tiếp ở 2 Hz, phần tăng tập trung ở B, còn A không đổi. K14R có 16 FN so với 15 của Duel. Ở 1 Hz, mô-đun hậu kỳ yêu cầu tối thiểu 2 Hz nên không chấm K14R hoặc K19. K01R đạt 36,46% so với 42,22% của Duel nếu lấy thưa sau bám, và 25,45% so với 33,93% nếu lấy thưa trước bám. Không suy từ hai người ra khả năng tổng quát hóa. Các phép này không đo độ trễ vật lý của camera.

[Hai phạm vi thời gian](CITIC_CADENCE.csv) · [Phân bổ từng người](CITIC_CADENCE_PEOPLE.csv) · [Hai lượt bị loại trước khi hoàn tất](FAILED_EXPERIMENTS.md)

## D16, D19, D22 · Cảnh đông và hai cảnh đường phố

MOT20-03 dùng 500 khung đầu, 25 Hz. Nhánh C của D16 đã chạy YOLOv9-C từ ảnh và khớp toàn bộ 28.934 hộp detector cũ. Sau ByteTrack còn 14.314 quan sát, BOX-T giữ 12.985, trong đó 12.460 TP, 525 FP. Có 32.193 FN. Cùng 44.653 đích của 163 người được đánh dấu có độ nhìn dương, loại 430 hộp có độ nhìn bằng 0 khỏi tập dương. D19 phát lại từ hai bộ hộp đã khóa. Nhánh A dùng 37.209 hộp YOLOX-Tiny 640 trước bám, còn 28.868 quan sát ByteTrack và 26.994 sau mặt nạ, 25.309 TP, 1.685 FP và 19.344 FN.

D22 chạy lại ByteTrack từ hộp YOLOX-Tiny 416 đã khóa trên hai cảnh MOT17 public train ở 30 Hz, khớp cả hộp, local ID, chỉ mục detector và điểm ACTIVE đã lưu. MOT17-04 có 1.050 khung, 47.557 hộp của 83 người. MOT17-11 có 900 khung, 9.436 hộp của 75 người. Bộ chấm TrackEval pedestrian gốc tính cả người được đánh dấu có độ nhìn bằng 0, lần lượt 241 và 1.092 hộp. Không áp mặt nạ MOT20 cho MOT17.

| Cảnh và nguồn hộp | Chỉ số | Duel | K01R | K14R | K19 | Duel + K19 |
|---|---|---:|---:|---:|---:|---:|
| MOT20-03 C | IDF1 % | 41,72 | 41,67 | 41,67 | 30,25 | 30,22 |
| | HOTA % | 33,23 | 33,21 | 33,21 | 28,10 | 28,09 |
| | IDSW CLEAR | 10 | 9 | 9 | 18 | 20 |
| MOT20-03 A | IDF1 % | 63,16 | 63,16 | 63,16 | 51,12 | 51,16 |
| | HOTA % | 44,19 | 44,19 | 44,19 | 39,37 | 39,54 |
| | IDSW CLEAR | 85 | 84 | 84 | 92 | 87 |
| MOT17-04 | IDF1 % | 43,71 | 43,71 | 43,71 | 38,09 | 38,12 |
| | HOTA % | 36,82 | 36,82 | 36,82 | 34,94 | 34,94 |
| | IDSW CLEAR | 40 | 40 | 40 | 32 | 31 |
| MOT17-11 | IDF1 % | 54,45 | 54,44 | 54,44 | 52,64 | 50,49 |
| | HOTA % | 47,61 | 47,37 | 47,39 | 46,41 | 44,05 |
| | IDSW CLEAR | 31 | 32 | 32 | 28 | 27 |

**K19 giảm IDSW trên cả hai cảnh MOT17, đồng thời giảm IDF1 và HOTA.** Phân mảnh CLEAR giữ nguyên ở 134 và 50. Đánh giá theo số đổi riêng lẻ sẽ bỏ qua khoảng dài gắn nhầm mã. Trên MOT20, K19 giảm cả IDF1 và HOTA so với K14R, và Duel + K19 cũng giảm cả hai so với Duel ở cả hai nguồn detector. Hai đầu vào là cùng một cảnh nên không dùng để chọn detector hay tính hai lần kiểm chứng độc lập.

### Hậu kiểm cạnh mới của K19 so với K14R

| Nguồn | Thêm đúng / sai / chưa biết | Gỡ đúng / sai / chưa biết | Số mã có khớp | Số mã có khớp nhiều người | Mốc ngoài người chiếm đa số |
|---|---:|---:|---:|---:|---:|
| A | 9 / 63 / 50 | 21 / 2 / 14 | 152 → 76 | 31 → 60 | 1.379 → 7.016 |
| C | 2 / 36 / 23 | 7 / 0 / 4 | 86 → 42 | 6 → 31 | 85 → 3.748 |

Ở nguồn C, chỉ cần thêm một số cạnh sai đã khiến các chuỗi dài bị gắn cùng mã. Không cộng 23 cạnh chưa đủ hai đầu khớp vào số nối sai. Điểm đo cặp ở đây dùng BOX-T. Trên C, số đổi của BOX-T ở Duel / K14R / K19 là 11 / 10 / 19, khác số đổi CLEAR vì cách duy trì ghép qua mốc trước. Cả ba cảnh chỉ thử một camera, không đánh giá bàn giao góc.

[MOT20 chạy mới](MOT20_CROWD.csv) · [Đối chứng detector](MOT20_DETECTORS.csv) · [MOT17](MOT17_ACTIVE.csv) · [Giao thức nguồn](EXTERNAL_ATTRIBUTION_PROTOCOL.md) · [Giao thức MOT17](EXTERNAL_MECHANISM_PROTOCOL.md)

## D17, D18 · Quan sát theo lịch cố định, tách khỏi mẫu tranh chấp

Từ 15 video thật, D17 lấy 86 đoạn theo chỉ số thời gian và hạt cố định, mỗi đoạn có tám hình trong ba giây. Một lượt đọc bằng mô hình thị giác đã xem 22 tờ hình giảm chi tiết tại máy, che phần đầu trong hộp phát hiện, hoán vị ký hiệu độc lập từng khung, không hiện tên thuật toán. Người đọc đã biết một số điểm tổng cũ. Phiếu đã khóa trước khi chấm. Không có người gán nhãn độc lập. Không nhận diện khuôn mặt, không nối người giữa clip hay lượt ghé.

- Bốn MP4 có 64 đoạn. Trong 340 hộp đầu trái, 244 có đích rõ (71,76%), 14 không có đích và 82 chưa rõ. Điểm cặp chỉ kiểm hai đầu, không bảo đảm các khung giữa đúng. Không tính IDF1 trên MP4. Không gộp với 103 bất đồng D8.
- 11 clip CAVIAR có 22 đoạn dùng để kiểm cách đọc. Trong 53 hộp đầu trái, có 18 phiếu đích rõ, trong đó 16 cặp đủ khớp XML đều phù hợp và hai cặp thiếu khớp. Sáu phiếu không đích phù hợp với kết quả tra XML. 29 chưa rõ. Cỡ mẫu nhỏ và có chọn lọc theo mức rõ. Không chuyển tỷ lệ này sang MP4.
- CAVIAR có một phép khác dùng toàn bộ cặp người có nhãn XML tại hai đầu cửa sổ, gồm 53 cặp. Hai số 53 tình cờ bằng nhau, không cùng mẫu. Điểm IDF1 tính riêng từng phiên bằng BOX-T, sau đó cộng IDTP, IDFP, IDFN trên 7.685 khung có nhãn trong 7.689 khung đã giải mã.

| Tín hiệu vào ByteTrack | MP4 còn đích rõ, đủ nguồn | Giữ đúng hai đầu theo phiếu Duel / K14R / K19 | Nối hộp khác Duel / K19 | CAVIAR IDF1 Duel / K19 | IDSW BOX-T Duel / K19 |
|---|---:|---:|---:|---:|---:|
| Sạch | 244 | 234 / 232 / 229 | 2 / 4 | 61,44 / 64,30% | 41 / 37 |
| Ngắt 0,5 giây | 239 | 225 / 225 / 219 | 2 / 6 | 60,48 / 63,75% | 42 / 42 |
| Ngắt 1 giây | 236 | 181 / 184 / 219 | 0 / 6 | 58,37 / 60,55% | 47 / 31 |

Khi ngắt một giây, K19 khớp thêm 44 cặp, mất 6 cặp mà Duel giữ được. Mức tăng ròng 38 đến từ bốn video lần lượt +5, +6, +1, +26. Bỏ từng video vẫn còn +12 đến +37. Trong 82 phiếu chưa rõ còn 33 trường hợp hai nhánh khác quyết định. Nếu mỗi cặp đó được phân xử bất lợi hoặc có lợi cho K19, chênh lệch số khớp nằm giữa +5 và +71, không phải khoảng tin cậy thống kê. Ở tín hiệu sạch chênh lệch −5 với 12 trường hợp chưa rõ khác quyết định, nên có thể đảo chiều. Không kết luận tốt hơn trên cả bốn video sạch.

Trên 53 cặp theo XML ở một giây, 20 thiếu ít nhất một đầu, Duel giữ 25 và K19 giữ 29. Mỗi bên có ba lần nối sang người khác đã xác minh. Khi bỏ lần lượt từng clip, lợi thế IDF1 của K19 còn 0,47–2,99 điểm và giảm 10–17 lần đổi sau khoảng trống ở các cặp chung. Nhưng xét số nối sai sau khi bỏ từng clip, có trường hợp K19 nhiều hơn một lần. Ở 0,5 giây không giảm tổng số đổi. Lợi ích qua gián đoạn tùy điều kiện.

[Thiết kế](EXTERNAL_WINDOW_PROTOCOL.md) · [Kiểm cách đọc](CAVIAR_VOTE_CONTROL.csv) · [Bốn MP4](RETAIL_WINDOWS.csv) · [Cửa sổ có XML](CAVIAR_WINDOWS.csv) · [Bỏ từng video](WINDOW_SENSITIVITY.csv)

## D21 · Tại sao chỉ một giây lại có tác động khác nhau?

Trong [ByteTrack](../../../packages/local_tracking/bytetrack.py), max_time_lost được tính bằng phần nguyên của FPS danh định nhân track_buffer rồi chia 30 theo thứ tự phép tính trong mã. Cấu hình hiện tại dùng track_buffer bằng 30. Tracklet mất dấu bị loại khi chênh khung lớn hơn giới hạn B. D18 làm tròn số khung của một giây theo giá trị gần nhất. Bốn tốc độ là 13,093, 30, 15 và 20000/1001 Hz. Ba video đầu ngắt đúng B, video cuối ngắt B+1. D21 kiểm từng trường hợp với một hộp tĩnh tổng hợp riêng và cùng lịch 64 đoạn thật. Bốn phép trùng một giây khớp băm D18.

| Video | B | Cặp có đích rõ | Duel tại B−1 / B / B+1 | K19 tại B−1 / B / B+1 | Local ID chung sát hai mép tại B / B+1 |
|---|---:|---:|---:|---:|---:|
| 1 | 13 | 108 | 97 / 93 / 0 | 98 / 98 / 95 | 147 / 0 |
| 2 | 30 | 52 | 40 / 38 / 0 | 44 / 44 / 42 | 48 / 0 |
| 3 | 15 | 53 | 51 / 50 / 0 | 52 / 51 / 50 | 53 / 0 |
| 4 | 19 | 31 | 28 / 28 / 0 | 25 / 25 / 26 | 39 / 0 |
| Tổng | | 244 | 216 / 209 / 0 | 219 / 218 / 213 | 287 / 0 |

Ở B+1, khung đầu tiên sau đoạn trống không còn hộp ACTIVE, do mã mới cần xác nhận. Ở hai đầu cửa sổ ba giây, 13 cặp thiếu nguồn, 231 cặp còn đủ nguồn. Cả Duel, K01R và K14R đều đứt cả 231 cặp. K19 nối 213 cặp phù hợp phiếu, 7 sang hộp khác và 11 bị đứt. Duel + K19 lần lượt đạt 215, 6 và 10. Kết quả chỉ mô tả cấu hình và phép ngắt có kiểm soát. Việc loại tracklet là hành vi đã xác minh. Chưa có cơ sở kéo dài thời gian giữ mọi ID, nhất là khi D19 cho thấy hậu quả nối sai ở cảnh đông.

[Chi tiết từng clip](RETAIL_EXPIRY.csv) · [Độ nhạy](EXPIRY_SENSITIVITY.csv)

## D20 · Sai lệch theo camera và thành phần điểm dư WILDTRACK

Giữ nguyên 2.800 ảnh và dự đoán X03. D13 đã đối chiếu được 20.463 hộp ByteTrack với hộp chú thích theo IoU. Trong đó 484 hộp không có phép chiếu hợp lệ theo quy tắc gốc. Bảng dưới xét phần còn lại so với vị trí sàn của cùng người. Tỷ lệ ổn định dùng tập ghép ít nhạy khi xê dịch hộp ảnh theo D1. Các góc này thuộc WILDTRACK, không đồng nhất với camera trùng tên ở Retail hay Site03.

| Góc | Hộp khớp bị loại | Khớp còn chiếu được | Trong 0,5 m | Trong 0,5 m trên tập ổn định | P50 / P90 sai lệch theo nhãn, m |
|---|---:|---:|---:|---:|---:|
| C1 | 83 | 3.059 | 92,6% | 95,0% | 0,185 / 0,421 |
| C2 | 78 | 4.098 | 79,2% | 84,7% | 0,303 / 0,733 |
| C3 | 191 | 3.229 | 77,2% | 81,0% | 0,287 / 0,932 |
| C4 | 38 | 1.147 | 95,6% | 96,6% | 0,216 / 0,364 |
| C5 | 44 | 2.433 | 94,2% | 94,9% | 0,216 / 0,412 |
| C6 | 42 | 3.299 | 90,8% | 95,2% | 0,191 / 0,483 |
| C7 | 8 | 2.714 | 97,3% | 97,9% | 0,197 / 0,391 |

Trên toàn bộ dự đoán đủ nguồn, số điểm dư tăng từ 5.232 lên 6.000 khi chuyển từ Duel sang K14R. Các nhóm được chia thành bốn loại rời nhau.

| Phiếu hộp của điểm dư | Duel | K14R | Thay đổi |
|---|---:|---:|---:|
| Chỉ một người trong phiếu và người đó đã được điểm khác khớp | 1.106 | 1.914 | +808 |
| Chỉ một người trong phiếu và chưa có điểm khớp | 419 | 421 | +2 |
| Phiếu lẫn nhiều người | 108 | 91 | −17 |
| Không nguồn nào khớp được hộp tham chiếu | 3.599 | 3.574 | −25 |
| Tổng | 5.232 | 6.000 | +768 |

Riêng nhóm chỉ có một camera tăng từ 970 lên 1.661 điểm dư có phiếu của người đã được khớp. Ở C3, cùng phép tách này tăng từ 396 lên 593, nhưng C3 cũng có 274 TP chỉ một nguồn của K14R. Ở C7 có 1.122/1.233 điểm dư đơn nguồn của K14R không có phiếu. Thiếu phiếu không chứng minh hộp là người giả. Một điểm được tính TP sàn vẫn có thể lẫn nguồn, như 411 nhóm của Duel và 386 nhóm của K14R có nhiều người trong phiếu. Cần chấm cả thành viên, tâm nhóm và số điểm.

[Sai lệch từng góc](WILD_RESIDUALS.csv) · [Chi tiết nhóm](WILD_GROUP_SOURCES.csv)

## D23 · Phần nào cải thiện nếu biết trước nhóm và vị trí?

**Đây là phép có dùng nhãn ở đầu vào, không đủ điều kiện xếp hạng mô hình.** Chỉ giữ 19.979 hộp đã chiếu và khớp nhãn ảnh. Mọi nhánh trong cùng mẫu giữ nguyên nguồn và dùng bộ gán Duel, cùng trọng số để lấy trung bình. Các nhóm theo tham chiếu chỉ nhận tập nguồn từng mốc, không chuyển ID thật cho bộ gán. Đối chứng thứ hai giữ 15.822 hộp có phiếu ổn định. Không so trực tiếp với điểm sạch trên toàn bộ đầu vào.

| Tập | Phân nhóm và tâm | Spatial IDF1 | Đổi liền | Đổi qua khoảng trống | FP / FN |
|---|---|---:|---:|---:|---:|
| Đủ khớp | Nhóm Duel, tâm đo | 56,04% | 505 | 272 | 1.607 / 2.071 |
| Đủ khớp | Đồ thị, tâm đo | 52,17% | 833 | 277 | 2.156 / 2.074 |
| Đủ khớp | Nhóm tham chiếu, tâm đo | 68,23% | 310 | 265 | 637 / 2.242 |
| Đủ khớp | Nhóm và tâm tham chiếu | 76,23% | 300 | 224 | 0 / 1.605 |
| Ổn định | Nhóm Duel, tâm đo | 56,48% | 431 | 314 | 1.040 / 2.465 |
| Ổn định | Đồ thị, tâm đo | 52,66% | 537 | 329 | 1.190 / 2.473 |
| Ổn định | Nhóm tham chiếu, tâm đo | 65,15% | 291 | 300 | 494 / 2.504 |
| Ổn định | Nhóm và tâm tham chiếu | 73,22% | 288 | 270 | 0 / 2.010 |

Đồ thị giảm nhóm lẫn 527 → 494 trên tập đủ khớp, nhưng số mốc-người tách nhóm tăng 1.537 → 1.934. Khi thay bằng nhóm tham chiếu, ít đổi hơn nhưng số bỏ sót tăng 171 so với nhóm Duel. Sửa cả tâm mới loại phần sai tọa độ trong mẫu. Còn 1.605 mốc-người không có hộp khớp chiếu được. Trên ghép cuối đã cố định, nếu mọi TP đều giữ đúng mã, giới hạn số học là 90,79%, cao hơn 76,23%. Khoảng chênh còn lại xác nhận cần kiểm liên kết theo thời gian. Đây không phải trần tổng quát hay cam kết về hệ thống triển khai.

[Đối chứng nhóm và tâm](WILD_LABEL_ORACLE.csv)

## D24 · Khi một phần khung hình vẫn còn người

Ngắt ở B+1 khung trước ByteTrack, lần lượt bỏ hết hộp, chỉ bỏ hộp có tâm ở nửa trái hoặc chỉ bỏ ở nửa phải. Giữ nguyên 64 cửa sổ MP4 và 22 cửa sổ CAVIAR. Đây là mô phỏng mất đầu vào theo vùng, không tái hiện chính xác một người khuất sau kệ. Trái và phải cộng đủ số hộp bị bỏ của mỗi nguồn. Với MP4 là 4.260 + 2.761 = 7.021 hộp, với CAVIAR là 943 + 1.178 = 2.121 hộp.

| Phạm vi ngắt | MP4 đủ nguồn / 244 | Khớp phiếu Duel / K14R / K19 / Duel + K19 | Nối hộp khác Duel / K19 | IDF1 CAVIAR Duel / K19 | Đổi BOX-T Duel / K19 |
|---|---:|---:|---:|---:|---:|
| Cả khung | 231 | 0 / 0 / 213 / 215 | 0 / 7 | 47,08 / 60,39% | 81 / 35 |
| Nửa trái | 231 | 100 / 100 / 215 / 218 | 2 / 6 | 52,15 / 62,93% | 62 / 39 |
| Nửa phải | 244 | 139 / 137 / 229 / 229 | 0 / 4 | 56,69 / 61,72% | 59 / 33 |

K19 giữ được nhiều cặp hơn cả khi vẫn còn nguồn khác hoạt động. Trên MP4, khi bỏ từng clip, phần tăng số cặp khớp lần lượt là 118–187, 52–105 và 52–80. Khi không can thiệp, K19 luôn kém 2–5 cặp sau khi bỏ một clip. Không suy từ số cặp sang số người thực tế.

Trên CAVIAR, so với Duel, cả ba mức tăng IDF1 giữ dấu dương khi bỏ từng clip. Biên dưới lần lượt là +8,53, +6,19 và +3,63 điểm phần trăm. Cả hai nhánh có ba lần đổi liền, phần chênh lệch hoàn toàn nằm ở gián đoạn. Trên 53 cặp có nhãn tại hai đầu của mỗi tình huống, số đúng tăng 0 → 29, 14 → 32, 17 → 29. Số nối sai có đối chứng tăng 0 → 3, 0 → 2, 2 → 3. Thiếu nguồn ở 20, 19, 20 cặp tương ứng trên mỗi nhánh. **Không đạt yêu cầu giữ lợi ích mà không tăng nối nhầm** ở cả hai nhóm video.

[Giao thức D24–25](EXTERNAL_LOCALIZATION_PROTOCOL.md) · [MP4](RETAIL_PARTIAL_LOSS.csv) · [CAVIAR](CAVIAR_PARTIAL_LOSS.csv) · [Bỏ từng clip](PARTIAL_SENSITIVITY.csv)

## D25 · Sai lệch khi dùng đáy hộp trên WILDTRACK

**Có dùng tọa độ hộp nhãn.** Trong 19.661 hộp khớp đã chiếu từ điểm chân, 1.258 hộp tham chiếu sát biên bị loại khỏi phép phân tích trục. Còn 18.403 đủ điều kiện, trong đó 18.384 chiếu được trong cả bốn cách. Dùng giao cố định này làm mẫu số. Khoảng cách tính theo thang tọa độ của WILDTRACK.

| Điều kiện | Trong 0,5 m trên 18.384 | Trong 0,5 m trên 14.674 phiếu ổn định | P90 C2 | P90 C3 |
|---|---:|---:|---:|---:|
| Gốc | 16.324 | 13.531 | 0,703 m | 0,869 m |
| Chỉ thay tâm ngang | 16.362 | 13.545 | 0,695 m | 0,857 m |
| Chỉ thay tung độ đáy | 18.383 | 14.674 | 0,155 m | 0,180 m |
| Thay cả hai | 18.384 | 14.674 | 0,132 m | 0,169 m |

Khi chỉ thay đáy, C2 có thêm 783 mốc nằm trong 0,5 m, C3 thêm 644. Trên mẫu ổn định, số tương ứng là 440 và 387. Hiệu ứng hiện diện ở cả bảy góc. Ưu tiên kiểm điểm tiếp xúc sàn trên dữ liệu phát triển. Hộp và vị trí sàn tham chiếu có thể phụ thuộc nhau về mặt toán học. Kết quả không xác nhận độ chính xác vật lý của camera, không phải kết quả ước lượng chân tự động và không được chuyển hiệu chuẩn sang Retail hay Site03.

[Bốn cách chiếu trên từng góc](WILD_FOOTPOINT_ORACLE.csv) · [Bản kê 1.224 dòng D21–25](EXT_MECHANISM_EVIDENCE.json)

## D26 · Vì sao ít đổi mã hơn vẫn có thể kém hơn?

Trên mỗi phiên, gọi T là IDTP tối đa khi một người được gán tối đa một mã và một mã được gán tối đa một người. Tách số vị trí tham chiếu không được tính vào T thành ba phần theo [giao thức D26](EXTERNAL_ID_LOSS_PROTOCOL.md).

1. **Không hỗ trợ** khi mốc tham chiếu không có cặp đủ điều kiện. Điều kiện ghép là mặt sàn ở WILDTRACK và CITIC, hoặc IoU hộp theo từng bộ chấm. Với hộp, đây không nhất thiết là FN của CLEAR.
2. **Phân tán** khi một người có hỗ trợ ở nhiều mốc nhưng giữ riêng mã tốt nhất của họ vẫn không thu đủ. Đây là chi phí do phải dùng một mã xuyên suốt quỹ đạo.
3. **Tranh mã** là phần mất thêm để đi từ mã tốt nhất riêng từng người đến gán một đối một toàn phiên. Đây là chỉ báo lẫn danh tính, không phải số lần gộp nhầm được gán nhãn trực tiếp.

Trong bảng, số dương là số mốc thu hồi khi giảm tổn thất so với Duel. Ba cột đầu cộng đúng bằng thay đổi IDTP. Cột quỹ đạo so sánh đóng góp vào IDTP trên **mọi nghiệm đồng hạng**, tách các trường hợp chưa phân định. Cột cuối bỏ lần lượt một quỹ đạo tham chiếu rồi giải lại ghép cho phần còn lại. Đầu ra mô hình cố định, không học lại. Hai nguồn MOT20 có cùng người, cùng cảnh. CAVIAR cộng theo từng clip, không nối mã qua video.

| Nguồn và nhánh so với Duel | Hỗ trợ | Phân tán | Tranh mã | Chênh IDTP | Quỹ đạo tăng / giảm / hòa / chưa rõ | Chênh khi bỏ một quỹ đạo |
|---|---:|---:|---:|---:|---:|---:|
| WILDTRACK K14R | −3 | −444 | −7 | −454 | 55 / 100 / 156 / 2 | −552 đến −324 |
| WILDTRACK K19 | −3 | −310 | −306 | −619 | 66 / 145 / 99 / 3 | −724 đến −489 |
| CITIC Y9 K14R hoặc K19 | −13 | +189 | 0 | +176 | 1 / 1 / 0 / 0 | −10 đến +186 |
| CAVIAR K19 | 0 | +740 | −113 | +627 | 11 / 3 / 39 / 0 | +300 đến +807 |
| MOT17-04 K19 | 0 | +578 | −2.389 | −1.811 | 8 / 18 / 57 / 0 | −2.012 đến −1.314 |
| MOT17-11 K19 | 0 | +283 | −426 | −143 | 4 / 13 / 58 / 0 | −284 đến −48 |
| MOT20-03 A K19 | 0 | −62 | −4.252 | −4.314 | 7 / 61 / 95 / 0 | −4.418 đến −4.056 |
| MOT20-03 C K19 | 0 | −201 | −3.106 | −3.307 | 0 / 43 / 120 / 0 | −3.307 đến −3.084 |

**WILDTRACK.** K14R có thêm 765 điểm dự đoán, từ 12.819 lên 13.584. Giữ mẫu số của Duel để đọc riêng phần tử số, 4.874 IDTP của K14R tương ứng 43,64%. Mẫu số thực đưa điểm xuống 42,20%. Chênh so với 47,71% của Duel bao gồm cả mất IDTP và thêm dự đoán. Đây là phân rã số học theo thứ tự đã nêu, không phải điểm mô hình mới. Khi thêm K19 lên K14R, phân tán giảm 134 mốc nhưng tranh mã tăng 299, ròng mất 165. Khi thêm K19 lên Duel, hai số tương ứng là 78 và 403, ròng mất 325.

**Cảnh đông.** Trên hai cảnh MOT17, K19 giảm tổng số đổi CLEAR, nhưng chi phí tranh mã tăng mạnh. Kết quả phù hợp với rủi ro gán mã cho nhầm người trong một đoạn dài. Trên MOT20 C, 82 quỹ đạo không nhận được IDTP ở bất kỳ nghiệm tối ưu nào với Duel, tăng lên 121 với K19. Trong cả hai có 73 quỹ đạo thiếu hỗ trợ hoàn toàn. Không thể giải quyết phần thiếu hỗ trợ chỉ bằng đổi ID. So K19 với chính K14R thay vì Duel cũng cho tổn thất trên cả bốn đầu vào MOT. Cả hai nguồn MOT20 còn tăng phân tán.

**Cảnh bán lẻ.** Trên CAVIAR sạch, hiệu ứng giảm phân tán chiếm ưu thế. Lợi ích IDTP không do duy nhất một quỹ đạo, nhưng số tăng ở 11/53 quỹ đạo và có ba quỹ đạo kém đi. Trên CITIC thay một người có thể đảo dấu kết luận, dù dấu cải thiện điểm tổng rõ. Các phép bỏ một không tạo ra tập mù độc lập.

[Thành phần từng nhánh](ID_LOSS_COMPONENTS.csv) · [Đối chiếu 85 cặp](ID_LOSS_CONTRASTS.csv) · [Bản kê D26](EXT_ID_EVIDENCE.json) · [Mã ghép và kiểm đồng hạng](../../../scripts/core2/transfer_id_loss.py)

## D27 · Sửa tọa độ đầu vào có tác động đến cả phân nhóm và giữ mã không?

**Có, nhưng còn giới hạn ở bộ phân nhóm và liên kết của Core 2.0.** Đây là phép chẩn đoán có dùng nhãn theo [giao thức D27](EXTERNAL_FOOTPOINT_CHAIN_PROTOCOL.md). Các hàng gốc khớp băm đầu ra X03, các hàng có thay tọa độ không phải kết quả mô hình có thể triển khai. Không dùng phép này để chọn ngưỡng hay nâng hạng.

Dùng đúng giao 18.384 nguồn của D25. Mỗi lần chỉ thay vị trí sàn tính từ trục đã chọn của hộp nhãn, giữ trọng số, hiệp phương sai kỹ thuật, camera, hộp detector, local ID và thời điểm. Giữ nguyên cả 7.392 nguồn đã chiếu ngoài giao. Tất cả các thuật toán nhận đủ 25.776 nguồn chiếu được và khởi tạo lại từ đầu. Giữ đúng 400 mốc, 9.518 vị trí sàn của 313 quỹ đạo.

| Nhánh và vị trí | Spatial IDF1 | Đổi liền / sau gián đoạn | FP / FN | Dư đã khớp | TP lẫn nguồn | Mốc lẫn mã | Đoạn trọn 10 giây / 449 |
|---|---:|---:|---:|---:|---:|---:|---:|
| Duel gốc | 47,71% | 552 / 256 | 5.232 / 1.931 | 1.106 | 411 | 530 | 106 |
| Duel ngang | 49,96% | 526 / 262 | 5.218 / 1.919 | 1.105 | 431 | 552 | 112 |
| Duel đáy | 61,57% | 351 / 223 | 3.852 / 1.640 | 98 | 132 | 533 | 145 |
| Duel cả hai | 61,77% | 345 / 223 | 3.845 / 1.643 | 93 | 134 | 538 | 145 |
| K14R gốc | 42,20% | 1.068 / 269 | 6.000 / 1.934 | 1.914 | 386 | 678 | 67 |
| K14R ngang | 44,32% | 1.084 / 280 | 5.981 / 1.923 | 1.895 | 396 | 734 | 62 |
| K14R đáy | 53,07% | 978 / 235 | 4.793 / 1.652 | 1.040 | 158 | 673 | 74 |
| K14R cả hai | 52,51% | 949 / 229 | 4.807 / 1.656 | 1.044 | 155 | 692 | 86 |

“Dư đã khớp” là điểm dư chỉ có phiếu của một người và người đó đã khớp điểm khác. “TP lẫn nguồn” là điểm đúng trên sàn nhưng có phiếu của nhiều người. “Mốc lẫn mã” dựa trên người chiếm đa số của mã theo phiên. Ba loại này đo ở các bước khác nhau.

- **Duel** giảm 237 lần đổi trên 6.783 cặp liền cùng khớp khi thay đáy, 99 người có lợi và 22 người kém đi. Bỏ phần đóng góp tốt nhất vẫn giảm 174. Nếu chỉ thay ngang, giảm 31 lần trên 6.806 cặp chung.
- **K14R** giảm 131 lần trên 6.769 cặp khi thay đáy, 100 người có lợi và 50 người kém đi. Bỏ phần đóng góp tốt nhất vẫn giảm 81. Khi chỉ thay ngang, tăng 13 lần trên 6.811 cặp. Mỗi so sánh dùng giao riêng với gốc, nên không trừ hai số giảm để suy ra số lần đổi được cứu ở cùng một người.
- **Đánh đổi**. Thay đáy giảm dư cùng người và giảm FN trên cả hai nhánh. Mốc lẫn của Duel tăng ba. K14R vẫn còn 942 điểm dư cùng người nhiều hơn Duel sau cùng phép thay đáy. Nếu giữ nguyên nhóm và tâm Duel, thay riêng bộ gán mã bằng Core 2 trong phép đáy cho 58,90% và 535 đổi. Có khác biệt cả ở bộ gán mã. K19 dùng cùng điểm với K14R nhưng chỉ đạt 49,97%, với 1.736 mốc lẫn.

Kết quả ủng hộ giả thuyết đã đăng ký trên cả hai nhánh. Cần kiểm độc lập việc ước lượng tung độ tiếp xúc sàn từ ảnh thật, nhất là khi chân bị che hoặc hộp cắt biên. Không dùng hộp nhãn khi suy luận. Sai số nhãn có thể liên hệ với vị trí sàn. Không thể gọi 61,57% là điểm tự động đạt được, cũng không phải trần tối ưu của hệ thống.

[Kết quả 28 điều kiện](WILD_FOOTPOINT_CHAIN.csv) · [Biên nhận](EXT_CHAIN_EVIDENCE.json) · [Chương trình can thiệp](../../../scripts/core2/transfer_footpoint_chain.py) · [Biểu đồ tại máy](../../../.cache/core2-20261222-0313/EXT-MECHANISM-FIG-a/EXTERNAL_MECHANISMS.png)

## D28 · Bỏ cùng lúc các góc của một cảnh CAVIAR

Bỏ lần lượt từng nhóm trong tám nhóm tên của D12, kể cả ba nhóm có đủ cả hai góc. Tính lại điểm từ số đếm trên phần còn lại, không ghép mã xuyên clip. Dấu dương nghĩa là K19 cao hơn Duel. Với số đổi và nối sai, dấu dương là bất lợi.

| Tình huống | Biên chênh IDF1, điểm phần trăm | Biên chênh số đổi BOX-T | Biên chênh số nối sai tại cửa sổ |
|---|---:|---:|---:|
| Giữ nguyên | +1,75 đến +3,99 | −12 đến 0 | 0 |
| Mất 0,5 giây | +2,36 đến +4,39 | −11 đến +4 | 0 |
| Mất 1 giây | +0,47 đến +3,11 | −17 đến −10 | −1 đến +1 |
| Mất B+1 toàn ảnh | +8,53 đến +14,97 | −46 đến −31 | +1 đến +3 |
| Mất B+1 bên trái | +6,19 đến +12,83 | −31 đến −11 | 0 đến +2 |
| Mất B+1 bên phải | +3,63 đến +5,57 | −26 đến −17 | 0 đến +1 |

**IDF1 gộp vẫn tăng ở cả 48 phép bỏ cảnh.** Chỉ mẫu sạch giữ được điều kiện không tăng cả số đổi và nối sai trong mọi phép bỏ. Ví dụ khi mất nửa giây, bỏ ShopAssistant1 thì K19 đổi ít hơn 11 lần, bỏ ThreePastShop2 hoặc TwoEnterShop3 lại nhiều hơn 4 lần. Khi mất một giây, bỏ EnterExitCrossingPaths1 hoặc TwoEnterShop3 thì K19 nối sai nhiều hơn một lần, bỏ EnterExitCrossingPaths2 hoặc OneLeaveShop1 thì ít hơn một lần.

Các khoảng là cực trị quan sát được, không phải khoảng tin cậy. Gộp 11 clip theo tổng đích và dự đoán khác với trung bình đều trên ba clip bổ sung. Cả hai cần được báo cáo. Các phép lập lại từ bảng không thêm người, video hoặc nguồn dữ liệu mù.

[Giao thức](EXTERNAL_SCENE_PROTOCOL.md) · [54 hàng gồm sáu đối chứng đủ clip](CAVIAR_SCENE_STRESS.csv) · [Biên nhận hai lượt](EXT_SCENE_EVIDENCE.json)

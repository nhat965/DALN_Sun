# Điều gì làm kết quả chuyển miền thay đổi?

Tất cả phép tách yếu tố ở đây là chẩn đoán sau khi đã có điểm chính. Không dùng để chọn tham số. Xem [giới hạn thước đo](EXTERNAL_VALIDATION.md), [bảng yếu tố](FACTORS.csv), [nguyên nhân ở từng nhánh](EXTERNAL_CAUSES.csv), [phiếu nguồn](BALLOTS.csv) và [biên nhận](EXTERNAL_EVIDENCE.json).

## D1 và D3 · Giữ từng phần cố định

WILDTRACK có 400 mốc ở 2 Hz. Gọi bộ quản lý ID của Core 2 là Manager. So với Duel, các hàng chỉ đổi một thành phần giữ nguyên các thành phần còn lại tại điểm vào. Khi đổi cách phân nhóm, vị trí trung bình được tính lại từ nhóm mới. Chỉ nhánh fixed khóa chính xác từng tọa độ Duel.

| Cách gom | Tâm | Gán mã | Spatial IDF1 | Đổi liền | Thừa / thiếu | Mốc lẫn |
|---|---|---|---:|---:|---:|---:|
| Gốc | Trung bình | Duel | 47,7056% | 552 | 5.232 / 1.931 | 530 |
| Gốc | Trung bình | Manager, fixed | 48,5741% | 706 | 5.232 / 1.931 | 627 |
| Gốc | Bền vững | Duel | 49,7829% | 558 | 5.239 / 1.938 | 529 |
| Đồ thị | Trung bình | Duel | 43,3469% | 991 | 5.995 / 1.929 | 589 |
| Đồ thị | Bền vững | Duel | 42,2821% | 1.012 | 6.000 / 1.934 | 604 |
| Đồ thị | Bền vững | Manager, K01R | 40,4294% | 1.165 | 6.000 / 1.934 | 675 |
| Như K01R | Giữ nguyên | K07 | 42,2215% | 1.068 | 6.000 / 1.934 | 678 |
| Như K01R | Giữ nguyên | K14R | 42,1955% | 1.068 | 6.000 / 1.934 | 678 |
| Như K01R | Giữ nguyên | K19 | 40,7670% | 1.016 | 6.000 / 1.934 | 1.758 |

**Gom nhóm là nguyên nhân lớn đã tái hiện.** Chỉ đổi cách gom làm tăng 439 lần đổi liền. Trên 19.315 nguồn có phiếu tương hỗ, các cặp cùng người được giữ chung giảm từ 81,98% xuống 75,60%, độ chính xác cặp giảm nhẹ 95,79% → 95,57%. Trên 5.058 mốc-người có từ hai phiếu, số mốc tách tăng 1.402 → 1.919. Dù tổng nhóm lẫn giảm 390 → 374, nhiều khách bị tách hơn. Với phiếu bền khi dời ±3 px, 799 → 1.196 mốc tách trên 4.288 cơ hội. Tâm bền vững trên nhóm cũ tăng điểm nhưng không giảm số đổi và làm tăng bỏ sót.

**Tần số và bằng chứng quá khứ.** Bước WILDTRACK là 0,5 giây. Cơ chế đòi ba lần ủng hộ trong một giây trước không tích đủ bằng chứng ở nhịp này. Trong 1.165 lần đổi K01R, 911 lần cạnh về mã trước nằm trong nhóm thiếu hỗ trợ khi bước thời gian dài, 247 lần còn cạnh khả dụng. Chỉ thay Manager trên nhóm cũ làm tăng 154 lần đổi liền so với Duel. IDF1 hộp chung mã tăng lên 42,8486% nhưng BOX-T tăng lên 2.623 lần đổi. Không cộng các chênh lệch như các nguyên nhân độc lập và không suy diễn tỷ lệ lỗi nếu đổi FPS thực tế.

**Chuyển hệ số đã học.** [D3](EXTERNAL_K20_PROTOCOL.md) dùng cả hai mô hình K20 joint, không học lại. Trên 2.470 đề xuất WILDTRACK, áp 44 với hệ số R0 và 92 với R1. R0 trực tuyến 39,2520% / 1.170 đổi, ngoại tuyến 41,3817% / 1.063. R1 trực tuyến 39,9879% / 1.165, ngoại tuyến 42,3167% / 1.062. Phương án cuối làm tăng mốc lẫn 678 → 693 so với K14R. Trên CITIC Y9 mỗi bộ hệ số có hai đề xuất, không áp đề xuất nào. Kết quả đó không kiểm chứng được khả năng sửa nhóm của K20.

## D5–D7 và D10 · Hai đầu ở cùng camera

[19.979 khớp hộp chung](MULTIVIEW.csv), giữ nguyên nguồn tại hai đầu. Duel → K14R có 2.463 → 2.805 lần đổi BOX-T. Tăng 46 liền mốc và 296 sau khoảng trống. Trên 1.804 cơ hội sau khoảng trống, gỡ 96 và phát sinh 392. Khi có góc khác khớp ở mọi mốc giữa, kể cả thay đổi góc hỗ trợ, 492 → 745. Cách đếm sau thu hẹp dần tập cơ hội, các dòng có giao nhau.

| Mức chứng cứ ở góc khác | Cơ hội | Duel | K14R | Đổi mới | Gỡ được |
|---|---:|---:|---:|---:|---:|
| Không đặt điều kiện | 1.804 | 725 | 1.021 | 392 | 96 |
| Một camera khớp xuyên suốt kể cả hai đầu | 1.207 | 384 | 604 | 301 | 81 |
| Đồng thời có ít nhất một tracklet liên tục tại góc khác | 1.150 | 350 | 566 | 291 | 75 |
| Đòi phiếu ổn định ở hai đầu và một camera xuyên suốt | 387 | 79 | 189 | 130 | 20 |
| Trong hàng trên, còn tracklet liên tục | 364 | 68 | 172 | 122 | 18 |

Ở 530 khoảng, tất cả tracklet hỗ trợ liên tục giữ một mã chung khớp cả hai đầu trong Duel. Đối chiếu trên **chính 530 khoảng đó**.

| Nhánh sau | Số đổi mới | Trong đó mã hỗ trợ vẫn thống nhất, chỉ còn khớp một đầu |
|---|---:|---:|
| K14R | 197 | 148 |
| Chỉ đổi cách gom | 197 | 153 |
| Chỉ đổi Manager | 3 | 0 |

Tập có phiếu ổn định tương ứng gồm 234 khoảng. K14R đổi 95 lần, 76 lần chỉ tách một đầu. Đổi cách gom có 93 và 79. Chỉ đổi Manager có 2 và 0. Hai tổng bằng nhau chưa bảo đảm cùng sự kiện. Trên toàn bộ mẫu, riêng thay cách gom đã làm tăng đổi sau gián đoạn từ 725 lên 1.022. Thay Manager trên nhóm cũ đưa số này lên 776. Trong 1.150 khoảng có tracklet hỗ trợ, hậu xử lý K01R → K14R giảm 573 xuống 566. Các số liệu cho thấy hạn chế chính xuất hiện trước sửa mã ngoại tuyến. Không quy mọi khoảng mất khớp cho khuất vật lý. [D7](WILD_GAPS.csv) · [D10](WILD_BRIDGE.csv) · [Tách thành phần](WILD_FACTOR_BOXES.csv).

## D11 · Cùng một người giữa các góc

Phép mới tách hai câu hỏi. Một người ở nhiều camera cùng lúc có cùng mã hay không? Nếu tập góc khớp thay đổi ngay mốc sau, mã duy nhất có còn nhất quán mà không có xung đột đã biết không? Không nhìn danh tính dự đoán khi chọn cơ hội. [Định nghĩa](EXTERNAL_HANDOVER_PROTOCOL.md) · [Cùng mốc](WILD_SIMULTANEOUS.csv) · [Mốc kề](WILD_HANDOVER.csv).

Trong cùng một mốc BOX-T, có 5.168 mốc-người khớp từ hai góc. Duel → K14R có 1.564 → 2.111 mốc tách. Số mã lẫn người ở cùng mốc giảm 519 → 477, nhưng số cặp đúng cũng giảm 19.251 → 17.693 và cặp cùng người bị tách tăng 4.686 → 6.244. Độ chính xác cặp đã khớp xấp xỉ 94,34% → 94,33%, độ phủ cặp đúng 80,42% → 73,91%. Tập ổn định 15.822 hộp cho cùng tổng cặp với D1. K19 chỉ nối mã giữa các mốc nên không sửa lỗi phân nhóm đồng thời.

Mỗi ô dưới đây là số lần giữ một mã thống nhất ở cả hai đầu và mã này không chạm người đã khớp khác ở hai mốc. Mỗi cặp mốc-người góp một lần. Nếu mỗi đầu có nhiều mã thì không tính đạt dù còn một mã chung.

| Tình trạng hai mốc liền | Cơ hội | Duel | Chỉ Manager | Chỉ đổi nhóm | K01R | K14R | K19 |
|---|---:|---:|---:|---:|---:|---:|---:|
| Tập góc khớp không giao nhau | 129 | 40 | 16 | 27 | 9 | 23 | 23 |
| Còn góc, không còn tracklet chung | 371 | 97 | 14 | 77 | 5 | 50 | 86 |
| Còn ít nhất một tracklet chung | 6.800 | 4.227 | 4.215 | 3.716 | 3.715 | 3.719 | 3.719 |

Ở 129 cơ hội không có góc khớp chung, Duel đạt 31,01%, K14R đạt 17,83%. K14R được thêm 1 và mất 18 so với Duel. Theo 88 người có cơ hội, 17 giảm ròng, 71 ngang, không ai tăng ròng. Trên 61 cặp có phiếu ổn định đầy đủ, kết quả là 20 → 11. Khi còn tracklet chung, K14R tăng ở 41 người và giảm ở 130. Các mẫu có thể phụ thuộc nhau. Thay tập góc khớp có thể do mất hộp hoặc phép chiếu. Đây không phải phép xác minh bàn giao vật lý giữa hai vùng không giao nhau.

## Phần cần kiểm tiếp

Phân nhóm tách người khi còn nguồn tốt và bộ nhớ quản lý ID thiếu bằng chứng ở nhịp thưa đều đã được quan sát. Trước khi đổi thiết kế, cần kiểm trên chuỗi phát triển có thời gian và camera đúng miền, tách tốc độ lấy mẫu khỏi mật độ người, giữ ca giao cắt để bắt lỗi gộp. Thử ràng buộc mềm từ tracklet có lịch sử ổn định khi chọn nhóm, có quyền từ chối nếu hai góc mâu thuẫn. Chặn nếu tăng gộp người, mất mốc, sai đếm hoặc ảnh hưởng xấu những quỹ đạo khác. Không chọn ngưỡng theo WILDTRACK và CITIC vừa chấm.

## Độ nhạy của từng công đoạn sau D13

- D15 thay vị trí lấy thưa tương đối với ByteTrack tại cùng tập mốc chấm. Tại 2 Hz, Duel / K14R lần lượt là 42,22 / 37,29% nếu lấy thưa sau, 36,36 / 46,04% nếu lấy thưa trước. Hai người và 71 vị trí trên mẫu 164 mốc chưa đủ xác nhận quy luật.
- D21 kiểm giới hạn B của ByteTrack. Từ B đến B+1, số mã cục bộ chung ngay sát hai mép ngắt giảm 287 → 0. D24 kiểm ngắt từng nửa ảnh. D28 bỏ đồng thời cả nhóm góc, không đếm hai góc như hai cảnh độc lập.
- D23 chỉ giữ nguồn đã ghép hộp nhãn. D25 tách từng trục. D27 giữ toàn bộ nguồn khi thay vị trí bằng nhãn. D27 giảm số điểm dư đã khớp ở cả Duel và K14R nhưng K14R vẫn dư thêm 942 điểm loại này trong phép thay đáy. Không so trực tiếp hai tập mẫu D23 và D27.
- [D26](ID_LOSS_COMPONENTS.csv) giải thích vì sao IDF1 và số lần đổi không luôn cùng chiều. [Các bảng đối chứng](EXTERNAL_STRESS_RESULTS.md) tách phép chẩn đoán dùng nhãn ra khỏi kết quả suy luận.

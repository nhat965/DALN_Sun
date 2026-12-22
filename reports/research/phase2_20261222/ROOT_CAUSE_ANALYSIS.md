# Nguồn gốc lỗi định danh G04

**Có bằng chứng lẫn trước bước gán ID.** Sáu trong bảy đoạn mà C06 nối trên đầu ra T50 của Retail 1 có ít nhất một nhóm chứa phiếu hộp thuộc hai người ngay trong A01. Nối lại ID khiến quỹ đạo trên sàn liền hơn nhưng vẫn giữ các nguồn mâu thuẫn. Đây là cơ chế có thể giải thích việc một người xuất hiện bên nhiều camera, trong khi dữ liệu kệ bị gán sai. Chưa đủ bằng chứng quy toàn bộ sự cố cho detector hoặc một camera.

## Truy vết một đoạn

Trên `64am-retail_1` ở 15 Hz, khung 368–371 có cùng người được ghép sàn theo chuẩn 0,5 m. Tại 369 và 370, nhóm C1+C2+C5 có hai phiếu khác nhau. C1 trái với khớp sàn. Hai đầu không có xung đột này. C03 motion vẫn để nguyên xung đột. Không có đổi chủ phiếu trên các khóa đang so trong ví dụ. Sự lẫn có mặt ngay sau gom dựa vào khoảng cách.

| Neo C06 trên T50 | Khung thấy nhóm lẫn A01 | Nguồn trái khớp sàn |
|---|---|---|
| 197–199 | Không thấy | Không thấy |
| 368–371 | 369, 370 | C1 trong C1+C2+C5 |
| 411–413 | 412 | C1 trong C1+C2+C5 |
| 592–594 | 594, chính mốc neo | C1 trong C1+C2+C5 |
| 3282–3284, 3303–3305, 3363–3365 | 3283, 3304, 3364 | C2 trong C2+C3+C6 |

Các đoạn liên tiếp có thể là cùng một sự cố dài. Phiếu hộp D16 cần khớp tốt nhất hai chiều, IoU ≥ 0,5, cách hạng sau ≥ 0,1. Hộp mơ hồ không bỏ phiếu. Khớp sàn dựa trên vị trí tái dựng. Sự trái nhau chỉ ra ca cần xem lại, chưa xác định góc nào đúng vật lý. [Chi tiết E03](../../../.cache/phase2-20261222-1797905055088/v2/E03.json) · [Minh họa P06](Visualizations/README.md).

## Vòng đời bằng chứng

1. Đọc detection đã lưu từ YOLOv9, gắn chỉ số trước lọc. `packages/identity/source_lineage.py` kiểm thứ tự camera, hộp và mốc. Khóa gồm lần chạy, phiên, camera, local ID. Các camera được phép có cùng chuỗi local. ByteTrack phát lại với hộp quan sát gốc, không đưa LOST/PREDICTED vào phép chiếu. Từng hàng ACTIVE khớp đối chứng.
2. `scripts/mmptrack_market_transfer.py::View` dùng hình học và hiệu chuẩn cùng phiên. Chân tại đáy giữa hộp, thay thế theo `market_occlusion` khi đủ điều kiện. Trừ gốc dữ liệu, chuyển mm sang m. `retail640_residual_eval.Adjusted` chỉ hiệu chỉnh điểm còn hợp lệ. Không có căn cứ tự dịch C4. Đồng hồ chỉ khớp metadata.
3. `market_fusion.group` ghép cặp gần nhất, các cặp trong nhóm cách nhau tối đa 0,72 m và khác camera. Điều này vẫn cho phép hai người đứng gần rơi vào cùng nhóm. `multiview_replay.proposals` loại logit âm. Tệp `A01/<phiên>/source.jsonl.gz` lưu detector, track, trạng thái, chân, tọa độ hiệu chỉnh, trọng số và nhóm kể cả nhóm bị loại. Ghép sang `duel.json` bằng t và danh sách sources. Không dùng ReID trong đường này, không có gallery để nhiễm.
4. `core30_camera.temporal` tạo prior, `retail4_route.paired` ghép vào tâm thô. `g04_main.replay` dùng lịch sử nguồn và Hungarian một đối một. Thưởng 0,4 vẫn có thể được cộng khi chỉ mất camera, khác với can thiệp Duel theo cạnh tranh chủ. Retail 0 C, 1, 3 lần lượt có 1, 0, 1 can thiệp. Không thể quy 553 lần đổi cho can thiệp Duel. `g04_duel_fusion._join` có ngưỡng 0,82 m ở bước riêng. Không tăng ngưỡng.
5. Tại các nhánh thử, tính lại prior sau đổi phân hoạch. Đối chiếu SHA Duel khi tắt, khóa tệp trước khi đọc nhãn. `scripts/phase2_links.py` và `phase2_origins.py` kiểm sàn và nguồn của đoạn đã nối.

## Phạm vi của lỗi

| Phiên | Detection | Nhóm lẫn trước lọc | Qua lọc | Đổi liền | Có nhóm lẫn ở ít nhất một đầu | Có phiếu local đổi chủ |
|---|---:|---:|---:|---:|---:|---:|
| Retail 0 C | 29.969 | 223 | 200 | 33 | 4 | 0 |
| Retail 1 | 121.310 | 1.140 | 1.079 | 553 | 233 | 6 |
| Retail 3 hồi cứu | 109.230 | 1.504 | 1.439 | 453 | 136 | 7 |

Retail 1 có 320 lần đổi thiếu bằng chứng nhóm lẫn tại hai đầu. Một lần thuộc cả hai cột cuối. Phiếu local thay đổi không đồng nghĩa tracker đã chắc chắn sai. Các trạng thái trước gán, lịch sử và sự dịch tâm có thể cùng tác động. Trong 145 mã Duel, 24 mã có khớp với nhiều người và 74 không khớp lần nào. T50 và C06 both còn 23 mã gắn nhiều người. Ràng buộc một đối một từng khung không bảo đảm mỗi mã là một người suốt phiên.

**C3** có 3.985/16.217 quan sát không qua phép chiếu. Tia chân đều giao mặt phẳng. Miền gốc loại 3.923 vì X âm, trong đó 3.417 cũng vượt giới hạn Y. Miền Retail loại thêm 62. Có 3.834 hộp sát mép trên. Chỉ 4 mốc có phiếu nghiêm ngặt và cả 4 đều có góc khác qua lọc. Không ép điểm về biên. **C6** có 10.492/18.646 quan sát thuộc nhóm logit âm, tách khỏi lỗi miền. MAE C3/C4/C6 là 0,298/0,259/0,327 m trên lần lượt 7.009/9.349/6.164 điểm đủ phiếu. Các mẫu khác nhau, chưa đủ kết luận C4 lệch giờ hay C6 sai hiệu chuẩn. [Từng góc](PER_CAMERA_RESULTS.csv).

## Đọc đúng thay đổi T50

Cùng 163 lần bắt đầu, 24.450 mốc, Duel → ID5 gap có 104 nhầm → thiếu, 1 chưa ghép → thiếu, 6 đúng → thiếu và 6 thiếu → đúng. ID5 gap → T50 có 44 đúng → thiếu và 50 chưa ghép → đúng. Các bước giữ đủ người đã khớp ở từng khung nhưng thay mã đang bám. Tổng nhầm giảm 104 chủ yếu do mất mã. Trong [hình minh họa](../../../.cache/phase2-20261222-1797905055088/v2/V02/id.png), P06 có 53 lần đổi trong 10 giây, thiếu mã gốc 68 mốc dù khớp sàn đầy đủ. Không dùng số thiếu này làm số lần detector bỏ sót.

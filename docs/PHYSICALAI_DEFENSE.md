# Bảo vệ đồ án · SmartStore AI

## Mở demo

Từ repo, chạy `node packages/replay2d/physicalai.mjs --defense` và mở địa chỉ loopback mà lệnh in ra, mặc định `http://127.0.0.1:18766/`. Demo dùng Node 24, thư viện đã khai báo của repo, FFprobe cục bộ đã pin, và dữ liệu cùng artifacts của FULL-02 trong workspace. Server chỉ phục vụ mười file MP4 gốc của Scene041 synthetic qua các URL camera cố định, sau khi kiểm tra hash, resolution và PTS. Mỗi URL phục vụ byte ranges của file gốc để trình duyệt tua. Giao diện giới hạn playback và overlay trong 300 frame đã xử lý. Tab này không yêu cầu tải asset từ Internet.

- **Camera video** phát phần 300 frame đã có prediction của camera được chọn. Overlay chỉ xuất hiện khi trình duyệt xác nhận frame video có PTS khớp. Dùng **Box-only** nếu trình duyệt hoặc máy chiếu không phát được video.
- **Predictions** cho xem box và confidence. **Ground truth** cho xem annotation trên cùng frame khi artifact hợp lệ, cắt box theo biên hiển thị như policy primary. **Compare overlays** chồng hai lớp theo cùng tọa độ và PTS. Màu xanh lá là prediction, nét đứt màu hổ phách là GT. Demo không gắn nhãn matching cho mỗi box.
- Bảng **Detection evaluation** hiển thị AP50, AP50:95, precision, recall, F1 và TP/FP/FN của tập gộp và camera đang chọn. Coverage là số frame có annotation trên số frame đã inference. Detection count đếm box theo frame, không đại diện số người duy nhất.
- `--experiment` mở chế độ prediction box-only hiện tại. Bỏ cả hai cờ để mở fixture tổng hợp của demo. Site03 có đường replay riêng.

## Kiến trúc bằng chứng

```mermaid
flowchart LR
    M["Manifest Scene041 và video gốc đã pin"] --> D["FFprobe PTS và FFmpeg decode theo camera"]
    D --> Y["YOLOX-Tiny · CPU FP32"]
    Y --> P["FULL-02 · coverage và Prediction 1.2"]
    P --> S["SEALED_FULL"]
    G["GT và availability đã pin"] --> E["Evaluator · hai lượt SCORING"]
    S --> E
    E --> R["Kết quả theo annotation · cùng semantic digest"]
    M --> V["Media loopback · allowlist và byte ranges"]
    V --> UI["Replay · camera, frame, PTS và XYXY"]
    S --> UI
    R --> UI
    G --> UI
```

Manifest khóa nguồn, revision, camera và tọa độ. FULL-02 lưu prediction theo camera-frame; SEAL xác minh bundle trước khi evaluator nhận GT. Hai lượt evaluator dùng lại cùng prediction bundle và cùng hai artifact GT, availability. Replay lấy dữ liệu từ bundle đã seal và kết quả đã lưu. Media route mở file theo danh sách đã pin và kiểm tra lại identity của file khi phục vụ byte range.

## Đối chiếu yêu cầu dự án

| Hạng mục | Trạng thái và bằng chứng |
|---|---|
| Manifest, provenance, hash và PTS | Đã xác minh cho lát cắt Scene041. Camera, frame index, timebase và kích thước ảnh được đối chiếu trước khi hiển thị video. |
| Detection và đánh giá lặp lại | FULL-02 xử lý 3.000/3.000 frame; hai lượt SCORING trùng semantic digest. Primary AP50 81,79% và AP50:95 53,63% trên 2.980 frame có annotation. |
| Replay, kiểm tra và truy xuất tài liệu | Có video cục bộ, box-only fallback, lớp GT/prediction tách biệt và bảng pooled/theo camera. |
| Tracking, ReID, liên kết nhiều camera | Các kết quả Scene041 của lượt này chỉ đánh giá detection. Các milestone đã có evidence Site03 nằm trong [roadmap](ROADMAP.md). |
| Đồng bộ vật lý, GT đầy đủ, khả năng tổng quát | Đồng bộ vật lý `UNVERIFIED`. Annotation completeness, visibility và ignore semantics chưa xác minh. |
| POS, tồn kho và quyết định vận hành | Hướng phát triển theo [yêu cầu dự án](PROJECT_REQUIREMENTS.md); chưa được chứng minh qua demo. |

## Dàn ý trình bày trong 7 phút

| Thời lượng | Nội dung và thao tác |
|---|---|
| 1 phút | Bài toán retail, phạm vi anonymous detection và vì sao chọn một scene có annotation để đánh giá. |
| 1 phút | Sơ đồ provenance: cùng manifest, source PTS, prediction bundle, SEAL và GT riêng. |
| 2 phút | Demo camera 0361: frame 0 không có annotation, frame 2 có GT. Chuyển giữa Predictions, Ground truth và Compare overlays. Tua tới 299, kiểm tra PTS và thử Box-only. |
| 2 phút | Bảng điểm: giải thích 3.000 frame inference, 2.980 frame đánh giá, 20 frame bị loại; so sánh Primary và sensitivity; giải thích pooled và theo camera. |
| 1 phút | Chứng minh hai lượt SCORING cùng digest. Chốt các giới hạn về annotation, tracking, ReID và đồng bộ vật lý. |

Nguồn số liệu, phương pháp, resource metrics và bảng cả 10 camera nằm trong [báo cáo Stage D-2](P2_01_STAGE_D2_RESULTS.md).

## Nghiệm thu demo

Chrome desktop/mobile đạt 26/26, gồm tua theo PTS, đổi camera, lớp GT, box-only và các kiểm tra truy cập media. Full regression model-free đạt 601 PASS, 0 FAIL, 0 SKIP, gồm security 98/98 và Site03 Replay 17/17. Hai file cần inference được chặn theo phạm vi nghiệm thu. [Tổng hợp regression](../reports/generated/physicalai-defense-acceptance-de1c16c45a5445409f5c647c19a457f4/acceptance-summary.json) · [Chrome trên bản giao diện cuối](../reports/generated/physicalai-defense-browser-d9119265fd4c4e86870653202b19fd36/frontend.stdout)

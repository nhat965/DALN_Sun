# SS-03 · Phát lại camera cùng mặt bằng nghiên cứu

Trong SmartStore, chọn **Nghiên cứu → Digital Twin → CITIC · lịch sử**. Có thể mở trực tiếp `/app/?source=RESEARCH&dataset=citic#twin`. Chọn `HallSeg` hoặc `HallWide`, phát, dừng, tua hoặc bước từng khung. Chọn một quỹ đạo trên video, trên mặt bằng hoặc từ danh sách. Màn hình hiển thị mốc PTS và lý do khi có phát hiện mà chưa có vị trí chiếu hợp lệ.

## Nguồn và hợp đồng

- **SIMULATION** dùng cấu hình SS-02 đã lưu để xem bố trí. Luồng phát lại và các phép tính vẫn dùng mặt bằng mẫu `r11-graph-v1` và cửa sổ mô phỏng `0–240 s`.
- **RESEARCH** có nguồn CITIC Capture 3, sảnh HA, `citic_publisher_map` tại revision `7b2f3a6e2564f179ef33947bf2ef890d82817b02`. Video gốc và mặt bằng nhà phát hành có provenance `real`. Đoạn MP4 giới hạn và quỹ đạo suy ra từ dự đoán là sản phẩm dẫn xuất `reconstructed` của nguồn `real`. Giao diện ghi rõ dự đoán YOLOX-Tiny/ByteTrack. Annotation nền giữ riêng.
- **RETAIL_PILOT** vẫn dùng hồ sơ tiếp nhận và trạng thái chưa kết nối.

`GET /twin/citic.json` giữ contract v1 của bundle replay gồm camera, boxes native, tracks (`CAMERA_LOCAL_SESSION_ONLY`), `mappingStatus`, map và timeline. `GET /twin/citic-video.json` v1 bổ sung các camera có MP4 đã đủ điều kiện, SHA-256 của asset, model, artifact, scope và frame window `[0,750)`. MP4 chỉ phục vụ qua hai URL cố định với byte range và same-origin. Video gốc có tiếng. Clip dẫn xuất được giới hạn 30 giây, giữ kích thước và thứ tự khung nguồn, mã hóa lại H.264, bỏ audio và metadata. Clip, dữ liệu và artifacts nằm ngoài Git.

Backend kiểm bundle canonical, nguồn đã ghim, run/prediction lineage, tái dựng mặt bằng và phép chiếu từ nguồn, đối chiếu view với bundle rồi kiểm SHA-256 clip. Độ chính xác định vị vật lý chưa được đánh giá. Studio hạ về màn phát lại theo khung với thông báo rõ nếu native MP4 không đủ điều kiện và bundle nghiên cứu cũ vẫn hợp lệ.

## Tọa độ và PTS

- Ảnh encoded mono đầy đủ, gốc trái trên, X sang phải, Y hướng xuống. `HallSeg` 720×576 dùng homography công bố. `HallWide` 1280×720 dùng pinhole và mặt phẳng tính toán `z=0`. `bottom-center` của bbox là ước lượng điểm chân. Kết quả ở hệ mét X sang phải, Y hướng xuống. Ảnh mặt bằng 765×405 tại 25 px/m.
- Điểm sai miền ảnh, map hoặc polygon quan sát có `position: null` và lý do trong `mappingStatus`. Quỹ đạo chỉ nối hai điểm hợp lệ kề khung, cùng segment. Tua ngược xóa phần quỹ đạo ở tương lai. Vệt cũ còn là lịch sử, dấu vị trí hiện tại chỉ hiện khi có điểm hợp lệ ở đúng frame.
- Khung nguồn `i` có PTS `512*i` đơn vị `1/12800` giây, từ `0` đến `383488`. Video trình duyệt là clock phát lại. Lớp phát hiện và bản đồ cùng đọc `requestVideoFrameCallback().mediaTime` và chỉ hiển thị mốc có sai lệch tối đa nửa tick nguồn. Tua nhắm giữa khoảng hiển thị một khung để tránh làm tròn ở biên khung. Đổi camera về khung đầu và bỏ chọn quỹ đạo. Đồng bộ vật lý giữa hai camera `UNVERIFIED`.

## Chạy lại

```powershell
node scripts/validate_spatial_setup.mjs
node scripts/qualify_citic_replay.mjs --build-clips
node scripts/qualify_citic_replay.mjs
npm run frontend:build
npm run spatial:citic
```

Lệnh trên yêu cầu raw CITIC, bundle `r1-capture3-750-canonical` và FFmpeg/FFprobe cục bộ. Build dùng FFmpeg đã kiểm trong evidence. Có thể chỉ định `SMARTSTORE_FFMPEG` và `SMARTSTORE_FFPROBE` nếu cần. Lệnh build clip chỉ công bố bản có SHA-256 và PTS đã ghim, kiểm lại và tái sử dụng file có sẵn hợp lệ. Với môi trường encoder khác tạo ra byte khác, luồng MP4 sẽ báo chưa khả dụng đến khi có clip đúng pin. Giữ quyền sử dụng CC BY-NC-SA 4.0 của nguồn. Dừng server bằng `Ctrl+C`.

```powershell
$env:SMARTSTORE_SS03_DATA = (Get-Location).Path
$env:SMARTSTORE_REPLAY_PLAYWRIGHT = '<đường dẫn module Playwright đã cài>'
node --test tests/ss03_citic_replay.test.mjs tests/ss03_citic_browser.test.mjs
node --test tests/store_configuration.test.mjs tests/store_configuration_browser.test.mjs
npm --prefix frontend test
```

Đặt `SMARTSTORE_SS03_CAPTURE` thành thư mục đã tồn tại để tạo ảnh nghiệm thu. Kết quả và inventory chi tiết nằm trong `reports/generated/ss-03/2026-12-07-citic/`.

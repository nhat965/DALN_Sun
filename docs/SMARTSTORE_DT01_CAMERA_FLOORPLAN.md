
# SmartStore DT-01 · Mặt bằng từ Site03

Tái dựng một phần sàn quan sát được tại Site03, phiên 007. Mô hình 2D và 3D cùng dùng hệ `dataset_world` mét. Video là tệp H.264 của C0001056_v2/sensor0, 90 khung. Phát lại gắn bbox, quỹ đạo camera-local và điểm sàn với khung được trình duyệt trình chiếu. Heatmap chỉ cộng khoảng thời gian giữa hai điểm có quan sát hợp lệ và liền khung trong cùng track.

## Chạy bản đã nghiệm thu

Chạy từ root của branch `codex/camera-driven-digital-twin`. Cần Node.js 24, npm, dependency đúng lockfile và trình duyệt hỗ trợ H.264, `requestVideoFrameCallback` và WebGL cho 3D. Khi thiếu dependency, chạy `npm.cmd ci` và `npm.cmd --prefix frontend ci`. Đường dẫn bundle tương đối dưới đây dùng bản bàn giao cục bộ.

```powershell
Set-Location -LiteralPath 'D:\Đồ án liên ngành'
npm.cmd --prefix frontend run build
$env:SMARTSTORE_DT01_BUNDLE = (Resolve-Path -LiteralPath 'reports/generated/dt-01/2026-12-08-site03').Path
npm.cmd run product:start
```

Mở [Site03 tái dựng](http://127.0.0.1:18767/app/?source=RESEARCH&dataset=site03#twin-reconstructed). Từ Digital Twin Site03, có thể chọn **Mở mặt bằng Site03 tái dựng**. Mở 2D hoặc 3D, chọn quỹ đạo và bước khung. Khung 45 có PTS 46080 và media time 3 s. Nhấn Ctrl+C để dừng. Khi cổng bận, đặt `$env:SMARTSTORE_FRONTEND_PORT = '18787'` và dùng URL tương ứng.

API `/twin/dt01.json` yêu cầu bundle đã qua kiểm. `/twin/dt01-video.mp4` chỉ phát clip nếu metadata và tệp đều khớp seal. Nếu thiếu nguồn hoặc hash lệch, DT-01 báo unavailable. Simulation và replay CITIC giữ cổng dữ liệu riêng. Bundle cục bộ gồm bốn tệp `dt01-bundle.json`, `spatial-model.json`, `camera-replay.json` và `site03-C0001056_v2-sensor0.mp4`. Tệp dẫn xuất theo giấy phép Perceive CC BY-NC 4.0. Không cần sao chép raw video hay weights cho replay đã nghiệm thu.

## Kiểm lại và tái tạo

```powershell
node --test tests/dt01_replay.test.mjs tests/ss08_release.test.mjs
npm.cmd --prefix frontend test
```

Với nguồn đã có quyền và pin khớp, tái tạo theo `site03-media-notes.md` và `reconstruction-notes.md` trong hồ sơ, tại thư mục output mới. Sau khi đã có ba artifact đầu vào, lệnh sau kiểm stream H.264, kích thước, toàn bộ PTS và ghi SHA-256 từng tệp. Lệnh từ chối ghi đè seal cũ.

```powershell
node scripts/qualify_dt01_bundle.mjs $newBundle '.tools/ffmpeg/bin/ffprobe.exe'
```

Bản đồ chỉ bao gồm phần sàn trống và mốc mép thảm. Điểm quan sát có thể nằm trong miền hiệu chuẩn nhưng ngoài phần mặt bằng đã dựng. Kệ, tường, cửa, quầy và chiều cao chưa đủ căn cứ để dựng. Chiếu ảnh–sàn theo model polynomial và pose cùng rig, sai số tự chiếu lại không đo accuracy vật lý. Gói này chạy `FILE_REPLAY`, còn webcam, RTSP và định vị nhiều camera chưa được kiểm.


# SmartStore DT-02 · Showroom Site03

DT-02 thêm tuyến Research `#twin-semantic`. Mô hình dùng hệ `dataset_world` theo mét, mặt phẳng publisher z=0, Site03 phiên 007. Sàn có bằng chứng ảnh, các cụm nội thất minh họa và vùng thăm dò được lưu với trạng thái riêng. Phạm vi chưa quan sát giữ unknown. Mô hình SS-08 và tuyến DT-01 vẫn dùng các endpoint trước.

## Chạy trên Windows

Cần Node.js 24, dependencies theo lockfile, Chromium hỗ trợ phát H.264 và WebGL. Từ canonical root:

```powershell
Set-Location -LiteralPath 'D:\Đồ án liên ngành'
npm.cmd --prefix frontend run build
$env:SMARTSTORE_DT02_BUNDLE = (Resolve-Path 'reports/generated/dt-02/2026-12-08-site03-semantic').Path
$candidateRoot = Join-Path $env:TEMP ('smartstore-dt02-' + [guid]::NewGuid())
$null = New-Item -ItemType Directory -Path $candidateRoot
$env:SMARTSTORE_DT02_CANDIDATES = $candidateRoot
$env:SMARTSTORE_PYTHON = (Resolve-Path '.tools/python-embed/python.exe').Path
npm.cmd run product:start
```

Mở [Showroom Site03](http://127.0.0.1:18767/app/?source=RESEARCH&dataset=site03#twin-semantic). Hai panel lấy cùng mốc PTS theo timeline. Mỗi panel vẽ box theo frame video đã được trình duyệt trình chiếu. Đổi góc máy hoặc chọn nguồn heatmap để truy đúng camera. Nhấn Ctrl+C để dừng. Nếu không cần sửa mô hình, có thể bỏ cấu hình thư mục ứng viên. Python NumPy local chỉ cần cho thao tác đánh dấu điểm tiếp đất trên ảnh.

## Phiên bản hình học và phân tích

2D/3D đọc cùng danh sách đối tượng và revision. Chọn đối tượng để kiểm tình trạng/evidence. Chỉnh đỉnh XY, dịch chuyển, xoay và nhập chiều cao trong trình sửa. Khi đủ mốc, camera z=0 chiếu điểm trên ảnh sensor0 đang dừng, ngoài miền hiệu chuẩn hoặc khung không hợp lệ bị từ chối. Lưu ứng viên dùng revision tăng dần trong thư mục cấu hình riêng. Có thể tải lại bản đã lưu. Bản gốc giữ nguyên. Model ứng viên dùng để xem trước và không thay đầu vào phân tích.

Occupancy và heatmap báo theo từng camera. Khung ảnh không hợp lệ có occupancy null. Heatmap chỉ cộng cặp quan sát có điểm hợp lệ và liền khung trong cùng local ID. Vùng sàn có bằng chứng dùng để tính dwell fragments và transitions trên quan sát. Vùng trưng bày gần thảm đang ở mức thăm dò. Quy tắc mặc định ghi nhận tiếp cận khi vượt vào vùng từ khoảng cách tối đa 0,75 m trong cặp khung liền nhau, đi ngang khi hoàn tất cả vào/ra dưới 2 s và dừng gần khi có đoạn quan sát từ 2 s. Có thể đặt `SMARTSTORE_DT02_APPROACH_METRES` và `SMARTSTORE_DT02_STOP_SECONDS` trước khi khởi động. Các số phản ánh quan sát gần vùng; chưa đo chú ý, tương tác sản phẩm hoặc hành vi mua.

## Phát lại, hiệu chuẩn và kiểm thử

Bundle cục bộ gồm spatial model, calibration contract, seal và từng cặp JSON/MP4 trong `replays/`. Nếu cần tái tạo từ dữ liệu có quyền, xem `site03-replay-report.md` và `camera-survey-and-reconstruction.md` trong hồ sơ. Qualifier dùng ffprobe xác minh H.264, số khung, PTS và liên kết hash. Tạo thư mục output mới để sinh seal.

```powershell
node scripts/qualify_dt02_bundle.mjs $newBundle '.tools/ffmpeg/bin/ffprobe.exe'
$env:SMARTSTORE_DT02_TEST_BUNDLE = $env:SMARTSTORE_DT02_BUNDLE
node --test tests/dt02_semantic.test.mjs tests/dt01_replay.test.mjs tests/ss08_release.test.mjs
npm.cmd --prefix frontend test
```

Video Perceive đã qua xử lý riêng tư và đi kèm CC BY-NC 4.0. `PTS_ALIGNED_FILE_REPLAY` đồng mốc media, chưa xác minh đồng hồ vật lý giữa các rig. Local ID luôn theo camera và phiên. Phép đo accuracy vị trí, fusion danh tính, webcam/RTSP và triển khai camera thật chưa nghiệm thu.

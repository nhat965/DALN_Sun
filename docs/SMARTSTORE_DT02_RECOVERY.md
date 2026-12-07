
# SmartStore · Digital Twin Foundation Recovery

Recovery mở rộng màn Showroom Site03 hiện có. Sáu nguồn tiếp tục dùng `PTS_ALIGNED_FILE_REPLAY`. Công cụ đối chiếu camera đọc lại ảnh sensor0 gốc tại khung được chọn, dựng ảnh pinhole rectified từ lens Polynomial<8>, và hiển thị cùng pose/nội tại cho góc nhìn 3D. Wireframe gốc được chiếu qua model méo theo từng điểm, ngắt đoạn ngoài miền hợp lệ. Một lớp thể hiện hình học đã qualify, lớp còn lại dành cho vật thể ước lượng và bản ứng viên. Với đối tượng có chiều cao ước lượng, các cạnh cao vẫn thuộc lớp ước lượng.

## Khởi động

Từ canonical checkout Windows có Node.js 24, dependency đúng lockfile, FFmpeg và Python NumPy/OpenCV cục bộ. Dùng raw nguồn Perceive Site03 và YOLOX-Tiny đã được xác minh cho nghiên cứu.

```powershell
Set-Location -LiteralPath 'D:\Đồ án liên ngành'
npm.cmd --prefix frontend run build
$env:SMARTSTORE_DATA_ROOT = (Get-Location).Path
$env:SMARTSTORE_DT02_BUNDLE = (Resolve-Path 'reports/generated/dt-02/2026-12-08-site03-semantic').Path
$env:SMARTSTORE_DT01_BUNDLE = (Resolve-Path 'reports/generated/dt-01/2026-12-08-site03').Path
$env:SMARTSTORE_PYTHON = (Resolve-Path '.tools/python-embed/python.exe').Path
$editorRoot = Join-Path $env:TEMP ('smartstore-recovery-' + [guid]::NewGuid())
$null = New-Item -ItemType Directory -Path $editorRoot
$env:SMARTSTORE_DT02_CANDIDATES = $editorRoot
npm.cmd run product:start
```

Mở [Showroom Site03](http://127.0.0.1:18767/app/?source=RESEARCH&dataset=site03#twin-semantic). Có thể bỏ kho ứng viên nếu chỉ xem. Giữ báo cáo và tệp nguồn Perceive trong phạm vi CC BY-NC 4.0, với attribution. Raw videos, model và Python runtime nằm ngoài Git và ngoài reviewer ZIP.

## Lưu bản sửa và kiểm nguồn liên tục

1. Chọn **Đối chiếu camera**, một camera và mốc khung. Công cụ hiển thị ảnh encoded gốc, ảnh rectified và góc nhìn ảo. Chọn một mốc tiếp đất, sau đó chọn cùng mốc trên camera khác ở cùng frame. Sai lệch pixel giữa hai dấu được hiển thị để đối chiếu. Đồng bộ vật lý và sai số vị trí vẫn chưa xác minh.
2. Thêm mốc vào bộ sửa đa giác. Xem wireframe từ các góc tương ứng, nhập footprint/chiều cao, và lưu thành revision ứng viên riêng. Phép chiếu z=0 dành cho mốc tiếp đất. Không dùng đỉnh kệ hoặc mặt bàn làm mốc sàn.
3. Chọn **Suy luận từ tệp**. Server chạy một worker đã kiểm SHA source/model, tại C0001056_v2/sensor0, [0,150). Mỗi bản ghi NDJSON gồm ảnh JPEG thực vừa giải mã, PTS, bbox, observed track và điểm chiếu có điều kiện. Từng khung cập nhật 2D/3D. Khi hủy phiên, worker dừng. Không giữ hàng đợi khung ngoài đường ống backpressure và cửa sổ vệt phía trình duyệt.

Chế độ thử là `FILE_STREAM_INFERENCE`. Webcam và RTSP chưa thử, không dùng tọa độ Site03 cho camera khác. Độ chính xác định vị vật lý và liên kết danh tính xuyên camera cần dữ liệu độc lập. Recovery giữ lại hình học phân tích của DT-02 vì các lần kiểm mới chưa đủ để mở rộng vùng đã qualify.

## Kiểm thử có dữ liệu

```powershell
$env:SMARTSTORE_DT02_TEST_BUNDLE = $env:SMARTSTORE_DT02_BUNDLE
$env:SMARTSTORE_RECOVERY_DATA_ROOT = $env:SMARTSTORE_DATA_ROOT
node --test tests/dt02_recovery.test.mjs tests/dt02_semantic.test.mjs
npm.cmd --prefix frontend test
```

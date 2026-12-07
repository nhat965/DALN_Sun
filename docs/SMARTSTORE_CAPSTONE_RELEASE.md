# SmartStore · Bản bàn giao trình diễn

SmartStore tích hợp video/dự đoán offline đã xác minh với Digital Twin và phân tích camera-local. Cửa hàng mô phỏng có POS, tồn, dự báo lượng bán và so sánh kịch bản. Pilot hiển thị yêu cầu kết nối.

## Cài đặt và chạy

Dùng Git và Node.js 24. Bản nghiệm thu dùng Node 24.16.0, npm 11.13.0. Chạy từ thư mục nguồn bằng PowerShell. Hai lệnh `ci` chỉ cần ở máy chưa có dependency đúng lockfile. Chúng có thể cần registry npm do người vận hành chọn.

```powershell
npm.cmd ci
npm.cmd --prefix frontend ci
npm.cmd --prefix frontend run build
npm.cmd run product:start
```

Mở [SmartStore Tổng quan](http://127.0.0.1:18767/app/#overview). Ứng dụng nghe trên 127.0.0.1. Dùng Ctrl+C để dừng. Nếu cổng 18767 bận, đặt `$env:SMARTSTORE_FRONTEND_PORT = '18787'` rồi chạy lại và dùng cổng mới trong URL. Nếu thiếu build, chạy lại lệnh build từ root.

## Kho cấu hình an toàn để trình diễn

Để sửa vùng/camera mà không ảnh hưởng cấu hình đang dùng, chạy một instance Simulation từ root cấu hình tạm sau khi dừng instance hiện tại.

```powershell
$demoRoot = Join-Path $env:TEMP ('smartstore-demo-' + [guid]::NewGuid())
$null = New-Item -ItemType Directory -Path $demoRoot
$env:SMARTSTORE_DATA_ROOT = $demoRoot
npm.cmd run product:start
```

Sau demo, nhấn Ctrl+C rồi `Remove-Item Env:SMARTSTORE_DATA_ROOT` trong cùng shell. Để xác minh startup, fallback khi thiếu CITIC, số học, save/restart và gate revision, chạy `node --test tests/ss08_release.test.mjs` sau build. Test tự tạo và dọn kho tạm, kiểm xung đột cổng và dừng các server nó đã mở.

## Nguồn Research

Bản mã nguồn không đi kèm raw media, weights, dự đoán hay kết quả nghiên cứu. Simulation vẫn chạy từ fixtures. Để dùng Research, cần checkout có đúng manifest, quyền sử dụng và artifacts trong layout tương đối được các verifier yêu cầu. Với CITIC, từ canonical root chạy:

```powershell
node scripts/validate_manifest_schema.mjs --scope semantic --json datasets/manifests/citic-mtmc-capture3.json
node scripts/qualify_citic_replay.mjs
```

Giữ phiên Capture 3, HallSeg/HallWide, calibration và bản phát lại cùng scope. Khi qualifier thành công và server chạy, mở [CITIC HallWide khung 261](http://127.0.0.1:18767/app/?source=RESEARCH&dataset=citic&camera=HallWide&frame=261#twin). Gặp nguồn thiếu hoặc không hợp lệ, giữ thông báo unavailable hoặc chọn Simulation trên thanh nguồn. Nhà phát hành CITIC áp dụng CC BY-NC-SA 4.0 cho dữ liệu và MIT cho mã riêng. Các nguồn khác có quy định riêng. Không phân phối bộ dữ liệu hoặc artifacts nếu quyền chưa rõ.

Xem hướng dẫn trình diễn, giấy phép và số liệu trong hồ sơ SS-08. Chế độ Pilot chờ nguồn cùng cửa hàng và chấp thuận sử dụng. Sai số vật lý, đồng bộ giữa camera và hiệu quả kinh doanh thực chưa được xác minh.

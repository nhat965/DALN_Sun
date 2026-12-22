# Kế hoạch tiếp tục và điều kiện dừng

## Tình trạng theo phiên

Xem [trạng thái cập nhật](AUTONOMOUS_STATE.json) trước khi chạy. Nhật ký chi tiết có tại [EXPERIMENT_LOG.md](EXPERIMENT_LOG.md). Các lệnh dưới đây dành cho PowerShell trong thư mục gốc. Thư mục `.cache` và các tệp chưa commit có vai trò thiết yếu. Không chạy lệnh xóa hoặc khôi phục toàn bộ thư mục làm việc.

1. Xác minh hai checkpoint, dấu băm dự đoán, giao thức phát triển và 12 bộ chỉ số theo [BEST_MODEL.md](BEST_MODEL.md).
2. Các lô S01 đến S12 đã kết thúc. Các lệnh trong trạng thái cũ trỏ đến thư mục đã dùng và giờ hết hạn cũ. Giữ nguyên mọi thư mục có dấu niêm phong. Khi cần tái lập dùng đích mới. Lệnh bên dưới dành cho bản mã cuối.
3. Kiểm tra `EXPERIMENT_RESULTS.csv` và các cờ của từng biến thể, giữ riêng phiên phát triển khác nhau và chỉ công bố phương án khi có phiên độc lập.

## Lệnh nghiên cứu ngoại tuyến

```powershell
$env:SMARTSTORE_MMPTRACK_ROOT = (Resolve-Path ../MMPTRACK).Path
$env:OMP_NUM_THREADS = '1'
$env:OPENBLAS_NUM_THREADS = '1'
$env:CUDA_VISIBLE_DEVICES = '-1'
$py = "./.tools/python-embed/python.exe"
$parent = ".cache/g04-id5-1797873778278/verified"
$trial = ".cache/replay-" + [guid]::NewGuid().ToString("N")
& $py -X utf8 -B -m scripts.g04_crossing_study predict $parent $trial --base settle_history_recover
if ($LASTEXITCODE) { throw 'Dự đoán lỗi' }
$pin = (Get-FileHash "$trial/seal.json").Hash.ToLowerInvariant()
& $py -X utf8 -B -m scripts.g04_crossing_study score $parent $trial $pin --base settle_history_recover
```

Hai tiến trình độc lập, dùng cùng mã đến khi chấm xong. T11 có thể dùng `--base duel` cho cả hai lệnh trong một thư mục mới. Không đồng nhất sự kiện ID với quan sát tại quầy hoặc hóa đơn.

```powershell
$map = "../ShopMap/Site03-Runtime/venv/Scripts/python.exe"
$out = ".cache/geometry-" + [guid]::NewGuid().ToString("N")
New-Item -ItemType Directory -Path $out
& $map -X utf8 -B -m scripts.shopmap_floor_audit ../ShopMap "$out/planes.json"
& $map -X utf8 -B -m scripts.shopmap_depth_audit ../ShopMap "$out/depth.json"
& $map -X utf8 -B -m scripts.shopmap_scale_audit ../ShopMap "$out/scales.json"
$scene = "../ShopMap/Site03/Crop/VGGT-Height/scene.json"
$pin = "e4fd4fd36287333bc0871db308a25234d627a00d78f9a15679173721f14bfe61"
node scripts/shopmap_vertical_audit.mjs $scene Site03 $pin "$out/visibility.json" 1024
node --test tests/shopmap.test.mjs tests/shopmap_vertical.test.mjs
& $map -X utf8 -B -m unittest discover -s tests -p "test_shopmap_*.py"
```

## Các điều kiện cần cho bước tiếp theo

- **P0**. Xác minh riêng đồng hồ vật lý, méo còn dư, hướng trục và độ chính xác XY qua mốc đo ở mỗi vùng. Không dịch camera C4 dựa vào sự giống nhau của quỹ đạo.
- **P1**. Bổ sung một phiên kiểm chứng độc lập, khóa ngưỡng trước khi mở nhãn. Không dùng Retail 5/6 để chọn ngưỡng. Đánh giá từng điểm đổi và hậu quả dài hạn lên bám 10 giây và hành trình tại kệ. Tách riêng lỗi chia nhóm với lỗi gán ID.
- **P1**. Có điểm đo trên mặt sàn, cạnh kệ, hướng camera, tỷ lệ và video cùng phiên của cửa hàng dựng bản đồ. Cần tập ảnh có thị sai và vùng chồng lấn. Mười tám ảnh có sáu vị trí không tương đương mười tám vị trí độc lập. Không gán topology của Retail cho Site03.
- **P2**. Đo thời gian từ video đến Global ID khi có cùng máy và tải, sau đó mới xem xét chuyển sang trực tuyến. Chỉ dùng bản đồ chưa kiểm định để hiển thị và chẩn đoán. Khi đủ dữ liệu, kiểm chứng quyết định bố trí nhân sự bằng số người đồng thời, quyết định kệ bằng thời gian dừng có khoảng bất định, đối chiếu giao dịch bằng POS độc lập.

## Tái lập riêng T50 và D20

Cần giữ kho bằng chứng đêm gồm T20, T46, T50, S09, S12 và dữ liệu nguồn đúng phiên bản. Hai tiến trình dự đoán và chấm tách biệt. Không thay mã giữa hai lệnh. Chạy tại gốc dự án. D20 đối chiếu với T50 đã niêm phong của phiên nghiên cứu.

```powershell
$root = ".cache/overnight-20261222-1797880874870"
$env:SMARTSTORE_MMPTRACK_ROOT = (Resolve-Path ../MMPTRACK).Path
$env:OMP_NUM_THREADS = '1'
$env:OPENBLAS_NUM_THREADS = '1'
$env:CUDA_VISIBLE_DEVICES = '-1'
$py = "./.tools/python-embed/python.exe"
$dest = ".cache/t50-" + [guid]::NewGuid().ToString("N")
& $py -X utf8 -B -m scripts.g04_cycle_segments predict "$root/T20" $dest
if ($LASTEXITCODE) { throw 'Không tạo được dự đoán' }
$pin = (Get-FileHash "$dest/seal.json").Hash.ToLowerInvariant()
& $py -X utf8 -B -m scripts.g04_cycle_segments score "$root/T20" $dest $pin
if ($LASTEXITCODE) { throw 'Không tái lập được thí nghiệm' }
& ./.venv/Scripts/python.exe -X utf8 -B -m scripts.verify_g04_repeat "$root/T50" $dest
if ($LASTEXITCODE) { throw 'Dự đoán hoặc chỉ số khác bản gốc' }
& ./.venv/Scripts/python.exe -X utf8 -B -m scripts.g04_cycle_replay $root "$dest/doi-chieu.json" --trial T50
```

Mỗi lượt có thời điểm tạo riêng. Bộ kiểm đối chiếu SHA-256 của từng đầu ra, kiểm mối liên kết giữa dấu và bộ chấm, sau đó so chính sách và chỉ số giữa hai lượt. Tệp niêm phong gốc T50 có SHA-256 `b6567c995901f5edabc093de3e7b65ebbe4969960b527b6fe5fdb4d3b512d16d`. Các thử nghiệm cũ kiểm chặt phiên bản, chẳng hạn S12 yêu cầu mã T46. Mã T46 và S12 ở `b480940` cùng bộ ba phụ thuộc trong `T03-final-code.zip`. Giữ trong nơi tái lập riêng nếu cần chạy bản cũ. Tránh đổi đè lên tệp làm việc. Dùng D20 để đối chiếu 388 tệp trên bản mới. Tên module nghiên cứu ID6 mới là `scripts.g04_segment_boundary`.

## Tái lập hồ sơ

```powershell
$root = ".cache/overnight-20261222-1797880874870"
$tag = [guid]::NewGuid().ToString("N")
$python = "./.venv/Scripts/python.exe"
& $python -X utf8 -B -m scripts.export_overnight_evidence $root "$root/detail-$tag.csv"
if ($LASTEXITCODE) { throw 'Kiểm tra nguồn thất bại' }
& $python -X utf8 -B -m scripts.summarize_overnight_evidence $root "$root/detail-$tag.csv" "$root/index-$tag.csv"
& $python -X utf8 -B -m unittest discover -s tests -p "test_*overnight_evidence.py"
node --test tests/shopmap.test.mjs tests/shopmap_vertical.test.mjs tests/shopmap_vertical_observer.test.mjs tests/shopmap_source_review.test.mjs
```

Đối chiếu truy vết trước khi tiếp tục. Một lần chạy thêm có thể tạo thêm ID kiểm thử, thay đổi số dòng xuất. Đối chiếu các dòng cùng ID, dấu nguồn và các cột chỉ số. Chỉ dùng thư mục bằng chứng nội bộ đã được xác minh.

## Việc nên làm ở phiên mới

1. Khóa giao thức trước khi mở phiên phát triển khác có cùng quy ước. Xác minh ID switch, thời gian bám và mức phân bổ theo quỹ đạo. Không dùng lại số lần nhiễu để tăng kích thước mẫu. Tách lỗi sàn với lỗi ghép nguồn bằng kiểm tra thủ công các đoạn khó.
2. Thu thêm góc Site03 cho những vùng kệ chỉ có một mặt nhìn thấy, đo các đoạn chuẩn và độ lệch đồng hồ. Kiểm tra ngoại kiểm trên bố cục khác trước khi dùng vùng che khuất làm chi phí cho MOT.
3. Khi đủ nhãn và đồng bộ, đánh giá độc lập TrackEval và phục hồi qua che khuất. Đo từ khung ảnh đến màn hình trên cùng máy, tách chi phí giải mã, phát hiện, theo dõi và hiển thị. Giữ các cổng nghiệm thu giai đoạn hiện hành.

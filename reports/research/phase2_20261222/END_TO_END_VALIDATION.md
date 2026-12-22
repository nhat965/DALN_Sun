# Xác minh đầu cuối và tiếp quản

Nhánh `research/smartstore-20261222`, mốc trước sửa `012d90c`, nhánh bảo toàn `research/phase2-start-012d90c`. Mã nghiên cứu đã thử ở `319e2eb`. Dữ liệu, cache, trọng số và mã cũ chưa theo dõi phải có tại máy. Chỉ checkout Git chưa đủ. Core giữ cấu hình cũ. Mọi thử nghiệm mới chỉ chạy khi gọi riêng.

```mermaid
flowchart LR
  D[Hộp Retail đã lưu] --> B[ByteTrack theo camera]
  B --> A[Kiểm nguồn và chiếu sàn A01]
  A --> G[Nhóm 0,72 m và logit]
  G --> P[Prior và G04 Duel]
  P --> I[ID theo phiên]
  G -. C01 đến C03 .-> P
  T[T50 đã khóa] --> R[Nối đoạn C04 đến C06]
  I --> R
  R --> Q[Đối chiếu sàn và hộp E02 E03]
  S[Scene Site03] --> M[ShopMap MAP_ONLY]
  M --> F[D01b kiểm thước đo]
  X[Hai cảnh mô phỏng] --> H[Hộp mô phỏng và ByteTrack]
  H --> L[Liên kết đã biết]
  L --> V[Chiếu và xem trên bản đồ tương ứng]
```

## Kiểm đã chạy

| Lô | Đầu vào và kiểm tra | Kết quả |
|---|---|---|
| A00 | Chạy lại Core từ quan sát lưu, đối chiếu ID5 | Mã 0, 101,30 giây, trùng B00–02 |
| R-A01 và R-A01-dup | Hộp → track → nhóm → Duel, không nhãn | Mã 0, lần lượt 79,34 và 79,76 giây. Mười cặp tệp giống từng byte |
| R-A02, R-A03 | Chấm độc lập và phân loại miền | Mã 0, 30,32 và 22,77 giây |
| R-C01b, R-C02, R-C03 | Phát lại sau sửa niêm phong | Mã 0, 88,30 / 75,40 / 88,96 giây. Chỉ mục dự đoán và sự kiện trùng bản trước sửa |
| C04, C05, C06 | Đối chiếu mỗi nhánh tắt, chạy và chấm | Mã 0, 30,47 / 43,55 / 39,80 giây |
| S01, E02, E03 | Tái lập nối trực tiếp, kiểm từng đoạn và nhóm | Mã 0, 28,05 / 19,76 / 20,57 giây |
| D00, E01, D01b | Kiểm adapter, hai mô phỏng và phiếu đo | Mã 0, 10 kiểm thử mở đầu, 2 cảnh, chặn Site03 |
| V02 | Xuất bốn hình bằng Matplotlib | Mã 0, [hình tại máy](Visualizations/README.md) |
| QA-final, QA-shop, QA-node | Hồi quy theo phạm vi tracking, hình học Python và ShopMap Node | Mã 0, lần lượt 826, 80 và 38 bài đạt. D00 nằm trong bộ Node |
| Export, R-replay | Kiểm SHA và tiếp quản thư mục có sẵn | Mã 0, 83 dòng cấu hình, 581 dòng quỹ đạo, 18 dòng camera |

Chạy trên Windows, Python nhúng 3.12, CPU một luồng, không chạy training. Máy có RTX 3050 Laptop 4 GiB, không dùng GPU cho các lô này. Thời gian từng lô có thể chồng lấn. Không dùng các số này làm độ trễ trực tiếp của camera.

## Chạy lại

Từ gốc SmartStore trong PowerShell, cần Node và hai môi trường đã cài tại máy. Lệnh tiếp quản đã chạy với cache v2. Lệnh chạy mới gọi tuần tự các bước đã kiểm riêng. Không chạy từ thư mục trống toàn bộ lần thứ ba bằng trình điều phối. Khi một thư mục lô hỏng dở, dùng đầu ra mới để bảo toàn bằng chứng.

```powershell
$py = './.tools/python-embed/python.exe'
$mapPy = '../ShopMap/Site03-Runtime/venv/Scripts/python.exe'
$previous = '.cache/overnight-20261222-1797880874870'
$id5 = '.cache/g04-id5-1797873778278/verified'
$logs = '.cache/phase2-20261222-1797905055088'
$v = "$logs/v2"
& $py -X utf8 -B -m scripts.phase2_replay $v $previous ../MMPTRACK $id5 --resume
if ($LASTEXITCODE) { throw 'Sai bằng chứng' }
$copy = '.cache/export-' + [guid]::NewGuid().ToString('N')
& $py -X utf8 -B -m scripts.phase2_check $v --export $copy
```

Chạy mới toàn bộ tracking và kiểm độ nhạy khi cần tái tạo từ nguồn. Trình chạy từ chối tệp khác dấu băm. Nếu gián đoạn giữa các lô hoàn tất, thêm `--resume` với cùng thư mục.

```powershell
$new = '.cache/phase2-' + [guid]::NewGuid().ToString('N')
& $py -X utf8 -B -m scripts.phase2_replay $new $previous ../MMPTRACK $id5 --sensitivity
```

Để chạy lại nhánh ShopMap và xuất hình, dùng cache tracking đã kiểm. E01 đặt cạnh thư mục v2. Mỗi lệnh cần tên đích mới. Đoạn dưới sao chép hai tệp JSON bằng chứng đã khóa trong máy, không sao chép dữ liệu video.

```powershell
node --test tests/shopmap.test.mjs tests/shopmap_vertical.test.mjs tests/shopmap_vertical_observer.test.mjs tests/shopmap_source_review.test.mjs
& $mapPy -X utf8 -B -m unittest discover -s tests -p 'test_shopmap_*.py'
$demo = '.cache/demo-' + [guid]::NewGuid().ToString('N')
New-Item -ItemType Directory -Path "$demo/v2/C06" -Force
& $mapPy -X utf8 -B scripts/qa_shopmap.py ../ShopMap/ShopMap-Source --out "$demo/E01"
& $mapPy -X utf8 -B -m scripts.phase2_field_test $demo ../ShopMap "$demo/v2/D01b"
Copy-Item -LiteralPath "$v/A03-events.json" -Destination "$demo/v2/"
Copy-Item -LiteralPath "$v/C06/metrics.json" -Destination "$demo/v2/C06/"
& $mapPy -X utf8 -B -m scripts.phase2_figures "$demo/v2" ../ShopMap "$demo/v2/figures"
```

QA tracking dùng [lệnh kiểm thử](QA_TRACKING.ps1). Chạy bằng `& ./reports/research/phase2_20261222/QA_TRACKING.ps1`. Kiểm tra `$LASTEXITCODE` sau từng lệnh.

## Phạm vi bằng chứng

Mỗi cảnh giả lập E01 có 4 camera, 236 quan sát gồm 4 dự đoán, 59/60 khung có điểm. Sai số lớn nhất khoảng 0,002102 m khi chiếu thuận nghịch trên mô phỏng. Quan hệ camera đã biết trước. Cảnh 1 có một kệ, cảnh 2 có hai. [Hướng dẫn Studio](../../../docs/SHOPMAP_INTEGRATION.md) mô tả cách nhập hai tệp. Không đưa Retail lên ShopMap Site03. Chưa có một phiên thực đồng thời gồm ảnh đầu vào bản đồ, thước đo, calibration, đồng bộ, video và nhãn người theo cửa hàng.

## Đối chiếu độc lập

Công cụ gọi agent trực tiếp lỗi tên mô hình. Đã dùng Codex CLI hiện có ở chế độ chỉ đọc, đối chiếu riêng [tracking](../../../.cache/phase2-20261222-1797905055088/cause3.md), [hình học](../../../.cache/phase2-20261222-1797905055088/geo2.md), [review](../../../.cache/phase2-20261222-1797905055088/review2.md), [phản biện](../../../.cache/phase2-20261222-1797905055088/crit2.md) và [QA](../../../.cache/phase2-20261222-1797905055088/qa2.md). Các nhận định quan trọng được kiểm lại bằng script. Lô v2 cố định timestamp gzip và xuống dòng, ghim thêm tám phụ thuộc chấm, tách mẫu số còn nhãn. Bộ chấm cũ vẫn nguyên. QA xác nhận sửa phản ví dụ tỷ lệ. Chưa mở rộng phạm vi vận hành.

[Cache lô chạy](../../../.cache/phase2-20261222-1797905055088/) có log và thời gian JSON theo mã lô. Dừng gọi các script phase2 và chạy [cấu hình Core](../overnight_20261222/BEST_MODEL.md) để trở lại đường cũ, không cần xóa hoặc reset Git.

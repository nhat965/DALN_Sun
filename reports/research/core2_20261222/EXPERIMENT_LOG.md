# Nhật ký và cách kiểm chứng

Nhánh làm việc `research/smartstore-20261222`. [Trạng thái và lịch sử](AUTONOMOUS_STATE.json) lưu quyết định theo vòng. [Giao thức nghiên cứu gốc](PROTOCOL.md) và [giao thức ngoài miền](EXTERNAL_PROTOCOL.md) tách tiêu chí khóa trước khỏi chẩn đoán sau khi xem kết quả. Dùng [bảng Q13 rút gọn](EXPERIMENT_RESULTS.csv) cho Retail và [bảng EXT](EXTERNAL_RESULTS.csv) cho miền ngoài. Tên EXT phân biệt với những thí nghiệm cũ trùng số. Tất cả công việc là kiểm chứng nội bộ ở Stage 00.

## Sổ đối chiếu

[RUNS.csv](RUNS.csv) chứa mỗi lượt chạy dữ liệu, thời gian bắt đầu và kết thúc có múi giờ, commit, đối số sau `-m`, mã thoát, SHA nhật ký, SHA biên nhận, bộ nhớ nếu đã đo. [Bản kê](EXTERNAL_EVIDENCE.json) ghim mã nguồn, cấu hình, dữ liệu, thước đo, chính sách và bảng kết quả. Các lượt lặp không cộng vào số mẫu. D12 chỉ tổng hợp lại cùng bảng X01, không chạy thêm detector.

| Phép | Câu hỏi và giao thức | Dữ liệu, kết quả, quyết định |
|---|---|---|
| I00–B03 | [Đối chứng ban đầu](BASELINE_REPORT.md) | B01 trên cùng track camera từng phiên. Dùng để so trên Retail |
| O01–D34, G01R–K20 | [Giới hạn](ORACLE_ANALYSIS.md), [đồ thị](ASSOCIATION_GRAPH_REPORT.md), [ID](GLOBAL_IDENTITY_REPORT.md), [Fusion](FUSION_VALIDATION.md) | Q13 kiểm 591 dòng, 193 ứng viên bị loại. Giữ nguyên bộ chấm |
| M02 và E01 | [ShopMap](SHOPMAP_CORE_2_REPORT.md), [kiến trúc](CORE_2_ARCHITECTURE.md) | Kiểm xem bản dựng và mô phỏng cùng hệ. Chưa xác minh thực địa |
| X00a/b | Có thể lặp lại cùng hộp trên 17 luồng? | Đủ 24.954 khung, hai lần cùng chuỗi hộp và thông số, băm nội dung 474db281… |
| X01a/b | 11 CAVIAR và 4 MP4 | Hai lần trùng 5d4079d9… K14R hòa IDF1 CAVIAR, MP4 chỉ chẩn đoán |
| X02a/b | Hai camera CITIC, Y9 và đối chứng YOLOX riêng | Hai lần trùng 86cf5b8b… Tăng điểm, chưa đạt tiêu chí nhiều người |
| X03a/d | 400 mốc WILDTRACK và đoạn 40 mốc khởi tạo lại | Hai lần trùng 2620162f… Giảm cả trực tuyến và ngoại tuyến |
| X03b/c và EXT-CRC | [Bảo toàn dữ liệu](../../../scripts/core2/transfer_integrity.py) | Loại hai lượt lỗi, giữ nhật ký. Kiểm lại toàn bộ ảnh trước X03d |
| EXT-Clock | [Kiểm thứ tự giải mã](../../../scripts/core2/transfer_clock.py) | Tách ảnh hưởng của Meet_Crowd. Chưa chứng minh đồng bộ vật lý |
| EXT-D1C/W | [Phân nhóm, tâm và gán ID](EXTERNAL_DIAGNOSTICS.md) | 12 tổ hợp mỗi bộ đa góc. Chỉ đổi nhóm cũng phát sinh mất nhất quán |
| EXT-D2a/b | [Mẫu tranh chấp ban đầu](EXTERNAL_DIAGNOSTICS.md) | 48 đánh dấu, khóa trước mở hướng. Tái dựng cùng quyết định |
| EXT-D3C/W | [K20](EXTERNAL_K20_PROTOCOL.md) | Hai bộ hệ số, không học lại. Không vượt Duel trên cả hai miền |
| EXT-D4 | [Mẫu không chọn theo lỗi](EXTERNAL_VIDEO_PROTOCOL.md) | 24 đoạn, 47 bộ ba mốc. Cả hai lượt chấm trùng 00bbae89… |
| EXT-D5 | [Hộp nhiều góc](EXTERNAL_MULTIVIEW_PROTOCOL.md) | Trùng 62d80184… K14R kém ở cả bảy góc |
| EXT-D6C/W | [TrackEval](EXTERNAL_TRACKEVAL_PROTOCOL.md) | Trùng bffc9efb… và 761a63e2… HOTA WILDTRACK giảm, K19 cải thiện CAVIAR |
| EXT-D7 | [Cùng góc, hai đầu khớp](EXTERNAL_GAPS_PROTOCOL.md) | Trùng a48c58a4… 296 lần đổi tăng ròng sau gián đoạn |
| EXT-D8a–d | [Rà lại từng loại cạnh](EXTERNAL_VIDEO_EDGES.md) | 158 dải hình mới, 311 cạnh tổng hợp. Hai lần chấm trùng f77fb326… |
| EXT-D9 | [Quỹ đạo CITIC](EXTERNAL_HALL_PROTOCOL.md) | Trùng ef25985f… Lợi ích tập trung, khác người hưởng lợi khi đổi detector |
| EXT-D10 | [Nguồn giữ liên tục ở camera khác](EXTERNAL_BRIDGE_PROTOCOL.md) | Trùng 17b97661… Phân biệt hộp, tracklet và mã toàn cục |
| EXT-D11 | [Bàn giao giữa các tập góc khớp](EXTERNAL_HANDOVER_PROTOCOL.md) | Trùng 93797392… Hai tập góc không có giao, mã nhất quán 40 → 23 trên 129 cơ hội |
| EXT-D12 | [Bỏ nhóm cảnh CAVIAR](EXTERNAL_HANDOVER_PROTOCOL.md) | Lặp bảng 44 dòng trùng 097e81a6… Điểm K19 gộp vẫn tăng trên 11 tệp khi bỏ từng nhóm, không ổn định riêng trên ba tệp bổ sung |

## Lặp tại máy nghiên cứu

Dùng PowerShell từ thư mục gốc, Python có sẵn, không cài thư viện. Để kiểm lại hoàn toàn từ biên nhận mà không chạy detector, cần giữ nguyên đầu vào gốc, mã ngoài Git, các sổ đánh dấu, gói R11 và thư mục bên dưới. Tên đích phải mới. Mỗi lệnh đối chiếu thành công trả 0. Khác một băm thì dừng và đối chiếu nguồn, không sửa băm chuẩn.

```powershell
$py = '.tools/python-embed/python.exe'
$root = '.cache/core2-20261222-0313'
$doc = 'reports/research/core2_20261222'
$out = "$root/check-$(Get-Date -Format yyyyMMdd-HHmmss)"
$env:OMP_NUM_THREADS = '1'
$env:OPENBLAS_NUM_THREADS = '1'
$env:MKL_NUM_THREADS = '1'
& $py -X utf8 -B -m scripts.core2.transfer_report $root $out --check
if ($LASTEXITCODE) { throw 'Lệch kết quả EXT' }
& $py -X utf8 -B -m scripts.core2.transfer_plot $doc "$out/EXTERNAL_COMPARISON.png"
```

Để chạy lại từ video và ảnh gốc, tạo thư mục mới, giữ dữ liệu gốc và gói mã đã ghim. Ví dụ dưới đây cần đúng GPU, trọng số, ZIP, manifest, hiệu chuẩn, nhãn, các dự đoán cũ dùng đối chiếu cùng thư viện hiện có. Chỉ chạy một tác vụ GPU mỗi lúc. Mỗi lần thu có timestamp riêng, nên băm niêm phong X00 sẽ khác. So nội dung hộp bằng `transfer_check.captures` với lượt chuẩn làm đối số thứ nhất. Không thay tên hay băm của lượt chuẩn trong các bước kiểm.

```powershell
$trial = "$root/replay-$(Get-Date -Format yyyyMMdd-HHmmss)"
& $py -X utf8 -B -u -m scripts.core2.transfer_capture "$trial/X00"
if ($LASTEXITCODE) { throw 'Không thu đủ 17 luồng' }
$source = (Get-FileHash -LiteralPath "$trial/X00/seal.json" -Algorithm SHA256).Hash.ToLowerInvariant()
& $py -X utf8 -B -u -m scripts.core2.transfer_video "$trial/X00" $source "$trial/X01" video
if ($LASTEXITCODE) { throw 'Kiểm tra đầu vào X01' }
& $py -X utf8 -B -u -m scripts.core2.transfer_video "$trial/X00" $source "$trial/X02" citic
if ($LASTEXITCODE) { throw 'Kiểm tra đầu vào X02' }
& $py -X utf8 -B -u -m scripts.core2.transfer_integrity "$trial/CRC"
if ($LASTEXITCODE) { throw 'Kiểm tra nguồn WILDTRACK' }
$proof = (Get-FileHash -LiteralPath "$trial/CRC/seal.json" -Algorithm SHA256).Hash.ToLowerInvariant()
& $py -X utf8 -B -u -m scripts.core2.transfer_integrity "$trial/X03" --proof "$trial/CRC" --sha $proof
if ($LASTEXITCODE) { throw 'Không đủ bằng chứng X03' }
```

X01/X02 ghi băm nguồn trong niêm phong. Khi nguồn được thu ở thời điểm khác, so sánh phần predictions, diagnostics và scores sau khi xác nhận đầu vào giống nhau. Với D1–D11, giữ đối số nguồn là thư mục chứng cứ chuẩn của lần chạy. Đổi **riêng đích ghi** sang thư mục hoặc tên tệp mới theo mẫu trong [RUNS.csv](RUNS.csv). Không chạy lại X03b/c nhằm tìm lỗi đọc ngẫu nhiên. D2, D4 và D8 phụ thuộc ghi nhận bằng mắt đã khóa. Không phát tán ảnh hoặc sổ chi tiết. Hai lần tổng hợp cùng sổ không phải hai người đánh giá.

## Thời gian và tài nguyên

GPU RTX 3050 Laptop, PyTorch 2.5.1+cu121. Detector X00 hai lượt mất 384,49 và 386,59 giây cho quy trình thu 17 video. WILDTRACK X03a/d chạy detector 161,81 và 162,18 giây trên 2.800 ảnh. Đỉnh bộ nhớ cấp phát PyTorch tương ứng khoảng 626 MiB với video và 512 MiB với ảnh. Đây không phải toàn bộ VRAM của tiến trình hay máy.

Trong [TIMINGS.csv](TIMINGS.csv), liveP50ms và liveP95ms đo lệnh step sau khi có quan sát. WILDTRACK P50 là 22,16 và 20,93 ms, P95 là 41,51 và 36,98 ms mỗi mốc đa camera. Bước ngoại tuyến tới K14R tốn thêm 6,40 và 6,55 giây mỗi phiên đầy đủ. duelSeconds chỉ đo bước sửa trên prior. Không tính lợi thế tốc độ giữa hai khoảng đo không cùng ranh giới. Thời gian chạy nhiều nhánh, đọc tệp và chấm điểm không đại diện cho FPS camera vận hành.

## Kiểm không cần dữ liệu gốc và QA

Bộ báo cáo ở commit `0cd8f2c`. Sau sửa xuống dòng trên Windows, dùng bản từ `1b93529` trở đi. Chạy đoạn sau từ gốc repo để kiểm bằng Python chuẩn, không cần ảnh, trình xử lý video, cache, mô hình hay GPU. Có thể thay đường dẫn Python bằng Python 3.11 tương thích. SHA đầu vào là băm bản kê đã đối chiếu, không lấy băm mới của tệp đang cần kiểm.

```powershell
$py = '.tools/python-embed/python.exe'
$root = '.cache/core2-20261222-0313'
$doc = 'reports/research/core2_20261222'
$pin = 'a4963454080585f5f5d2ef7d488406f56e59c5aa8036e01dda6b3ba5e9fa9a39'
& $py -I -X utf8 -B scripts/core2/transfer_audit.py $doc $pin
```

Trình kiểm đọc các bảng đã niêm phong và tính lại các mẫu số, điều kiện đề cử, tổng sau loại cảnh, so sánh TrackEval và phân hoạch qua gián đoạn. Việc tái lập từ RGB cần thêm các nguồn tại máy. 35 trong 100 tệp phụ thuộc của bản kê nằm ngoài Git, gồm 30 tệp scripts, bốn tệp scripts/simulation và một cấu hình. Hai gói nguồn cục bộ dùng trong kiểm cây tách được khóa riêng. Không gửi các gói hoặc dữ liệu ra ngoài.

| Lệnh hoặc lượt | Mã thoát | Bằng chứng |
|---|---:|---|
| `node --test tests/shopmap.test.mjs` | 0 | 10/10, QA-EXT-FINAL-shopmap.log |
| `unittest discover -s tests -p test_core2_external_*.py -v` | 0 | 51/51, QA-EXT-FINAL-ext |
| `unittest discover -s tests -p test_g04_*.py -v` | 0 | 615/615, QA-EXT-FINAL-g04 |
| `unittest discover -s tests -p test_wildtrack*.py -v` | 0 | 5/5, QA-EXT-FINAL-wild |
| `unittest discover -s tests/core2 -p test_*.py -v` | 0 | 346/346, QA-EXT-FINAL-core |
| QA-EXT-ISOLATE-e và R11-l | 0 | Cây Git tách kiểm lại 51 và 346 ca. E01 giữ băm dự đoán bbee2754… và điểm 27e924bc… |
| EXT-FINAL-a/b/c, hai lần sau có `--check` | 0 | 43 biên nhận, 25 bảng, 2.321 dòng và 100 phụ thuộc. Bản kê cùng băm đã công bố |
| QA-EXT-audit-a/b, EXT-PLOT-a/b | 0 | Trình kiểm đọc cả nguồn cache và bản giao. Hai hình trùng SHA-256 0dded196cdaace852572bdc4f84f35972f32e6cbc570a22812d4378745746c34 |
| QA-EXT-CHECKOUT-e | 0 | Index riêng chỉ dùng HEAD, autocrlf=true, 103 tệp Git đúng byte, kiểm portable thành công |
| QA-EXT-PRODUCTION | 0 | Core 1.0 phát lại đúng cấu hình, 1.218 mốc và 8.475 quan sát |

Các lệnh unittest sử dụng tiền tố `& $py -X utf8 -B -u -m`. Để dựng lại cây tách, dùng tên đầu ra chưa có. Cần hai tệp ZIP nội bộ và các phụ thuộc đã ghim, không tự tải.

```powershell
$check = Get-Date -Format yyyyMMdd-HHmmss
& $py -X utf8 -B -m scripts.core2.transfer_isolate $root "$root/verify-ext-$check" --archive "$root/QA-EXT-ISOLATE-a/extra.zip"
if ($LASTEXITCODE) { throw 'Chưa qua kiểm tra EXT' }
& $py -X utf8 -B -m scripts.core2.isolate $root "$root/verify-core-$check" --suite
```

Xem [sự cố và cách xử lý](FAILED_EXPERIMENTS.md). Các lượt chạy lại để kiểm tính tái lập không làm tăng số mẫu hay số người được theo dõi.

## EXT-D13 · 23/12/2026, đối chiếu nguồn trước và sau phép chiếu

[Giao thức](EXTERNAL_VISIBILITY_PROTOCOL.md) tại 034cd16. EXT-D13a trên 140ef84 và EXT-D13b trên c4f458f, lần lượt 283,10 và 274,01 giây kể cả khởi động. Không cần đọc lại ảnh lỗi ở hai lượt. Cả hai kết thúc mã 0 và trùng băm cấu hình, đầu ra, chẩn đoán. Hai lần tạo bảng cùng băm. [Bằng chứng](EXT_VISIBILITY_EVIDENCE.json) giữ thời gian, mã, đường dẫn, bộ nhớ, lệnh và băm. [Kết quả](EXTERNAL_VALIDATION.md) 116/129 trường hợp đã thiếu góc chung trước chiếu. Chấp nhận chẩn đoán, chưa có bằng chứng về đổi vùng xem vật lý. Không thay phiên bản.

Từ gốc dự án dùng Python chuẩn để đối chiếu cả D5, D11 và D13. Lệnh đã chạy thành công với 9.171 cặp. Để tái tạo từ ảnh cần bộ nguồn đã khóa, hai thư mục kết quả mới và hai nhật ký lệnh như trong biên nhận. Giữ nguyên 25 bảng đã niêm phong từ trước.

```powershell
& .tools/python-embed/python.exe -X utf8 -B -m scripts.core2.transfer_visibility_report reports/research/core2_20261222 --verify 1dfb984eabbbfec2c0dbf0729e54447c65c72a8f10e39cbd7d7cf5d6e3fc8f89
```

QA-EXT-VIS-suite, QA-EXT-ISOLATE-f, R11-m và EXT-FINAL-d đều trả 0. Qua 60 kiểm thử EXT ở cả workspace và cây tách, 346 kiểm thử Core 2 ở cây tách, băm 25 bảng chính được xác nhận lần thứ tư. Kiểm bổ sung D14–D16 theo [giao thức riêng](EXTERNAL_STRESS_PROTOCOL.md).

## Chốt kiểm chứng ngoài miền ngày 23/12/2026

[Giả thuyết, dữ liệu, kết quả, quyết định theo từng phép](EXTERNAL_STRESS_RESULTS.md) · [Bảng 34 biên nhận D13–27](EXTERNAL_EXPERIMENT_INDEX.csv) · [Hai biên nhận D28](EXT_SCENE_EVIDENCE.json). Hạt cho các lần suy luận là 22012. Từng lượt ghi lệnh sau tiền tố Python, thời điểm UTC+7, commit, thời lượng, mã thoát và băm log. Chỉ lấy số liệu một lượt khi hai lượt khớp. D17 kiểm bằng mắt một lần, hai lần dựng mẫu không phải hai người đọc ảnh.

| Phép | Giao thức và bằng chứng | Kết quả |
|---|---|---|
| D14–16 | [Giao thức](EXTERNAL_STRESS_PROTOCOL.md), [biên nhận](EXT_STRESS_EVIDENCE.json) | Hai lượt đạt mỗi phép, D15a/b lỗi và bị loại. Kiểm bỏ camera, lấy thưa và cảnh đông |
| D17–20 | [Mẫu cửa sổ](EXTERNAL_WINDOW_PROTOCOL.md), [truy nguồn](EXTERNAL_ATTRIBUTION_PROTOCOL.md), [biên nhận](EXT_WINDOW_EVIDENCE.json) | Kiểm 86 đoạn, phát lại hai nguồn MOT20, tách loại điểm dư WILDTRACK |
| D21–25 | [Thời hạn, phố và oracle](EXTERNAL_MECHANISM_PROTOCOL.md), [trục và mất cục bộ](EXTERNAL_LOCALIZATION_PROTOCOL.md), [biên nhận](EXT_MECHANISM_EVIDENCE.json) | 1.224 hàng, chỉ D23 và D25 dùng nhãn can thiệp |
| D26 | [Phân rã IDTP](EXTERNAL_ID_LOSS_PROTOCOL.md), [biên nhận](EXT_ID_EVIDENCE.json) | 85 điểm, 85 đối chiếu, cùng đầu ra đã khóa |
| D27 | [Tác động tọa độ](EXTERNAL_FOOTPOINT_CHAIN_PROTOCOL.md), [biên nhận](EXT_CHAIN_EVIDENCE.json) | D27a/b lần lượt 311,25 và 313,91 giây, cả hai mã 0, băm trùng. Giữ đủ 25.776 nguồn chiếu được. Không xếp hạng đối chứng dùng nhãn |
| D28 | [Bỏ cả cảnh](EXTERNAL_SCENE_PROTOCOL.md), [biên nhận](EXT_SCENE_EVIDENCE.json) | Hai lượt trên fbbd96f, 0,53 và 0,51 giây, mã 0, cùng 54 hàng |

Đỉnh bộ nhớ tiến trình lớn nhất trong D13–27 khoảng 5,19 GiB tại D14b. Cấp phát CUDA đỉnh do PyTorch báo tối đa khoảng 626 MiB ở D16. Không phải tổng VRAM cả hệ thống. Thời gian đã gồm đọc nguồn, kiểm chứng, khởi động và chấm nhiều nhánh, không quy đổi thành FPS thời gian thực. D28 tính lại từ bảng. Chỉ mục giữ ô trống khi không đo, không gán bằng 0.

### Kiểm nhanh tại máy không cần GPU

Từ gốc dự án. Có thể dùng Python chuẩn 3.11 trở lên với đường dẫn thay thế. Lệnh thứ nhất đối chiếu 50 bảng X01–03, D1–27 và 5.074 dòng. Lệnh thứ hai chạy lại bước kiểm và tính lại 54 hàng D28 từ bảng đã xác minh. Không sửa hoặc tải dữ liệu.

```powershell
$py = '.tools/python-embed/python.exe'
$report = 'reports/research/core2_20261222'
$pin = '1a048455d32e7c77a8e1924164b483fa4e2a7f66ca3fa4c1d1d65bb2841f8cf5'
& $py -X utf8 -B -m scripts.core2.transfer_validate $report --chain $pin
if ($LASTEXITCODE) { throw 'Không khớp dữ liệu đến D27' }
& $py -X utf8 -B -m scripts.core2.transfer_scene_review $report
if ($LASTEXITCODE) { throw 'Không khớp bảng D28' }
```

QA-TRACKED-CLOSURE-b chạy bằng Python tách biệt, chỉ lấy 103 tệp từ cây Git 4a84550, không nạp thư viện học máy, cache, ảnh hay bộ dữ liệu. Kiểm cả D28 trả 0. Thử sửa từng bản sao của bốn bảng, một giao thức và chỉ mục trên cây tách đều bị từ chối, mã 1 như dự kiến. Sau khi phục hồi bản sao, lệnh kiểm đạt lại. Bản kê nguồn ghim hợp nhất 128 tệp, 46 ngoài Git. Việc phát lại từ ảnh cần đủ môi trường và các nguồn tại máy, khác với kiểm các CSV độc lập. Giữ riêng [bằng chứng nội bộ](../../../.cache/core2-20261222-0313/QA-TRACKED-CLOSURE-b/verification.json).

### Hồi quy và bản giao

| Lệnh sau tiền tố Python, trừ lệnh Node | Mã thoát | Kết quả tại máy |
|---|---:|---|
| `node --test tests/shopmap.test.mjs` | 0 | 10 đạt, QA-1800-SHOPMAP |
| `unittest discover -s tests -p test_core2_external_*.py -v` | 0 | 120 đạt, QA-1800-EXT |
| `unittest discover -s tests -p test_g04_*.py -v` | 0 | 615 đạt, QA-1800-G04 |
| `unittest discover -s tests -p test_wildtrack*.py -v` | 0 | 5 đạt, QA-1800-WILD |
| `unittest discover -s tests/core2 -p test_*.py -v` | 0 | 346 đạt, QA-1800-CORE |
| `scripts.core2.transfer_isolate` và `scripts.core2.isolate --suite` cùng tham số theo hướng dẫn trước | 0 | QA-EXT-ISOLATE-i, R11-p, kiểm lại 120 và 346 ca ở hai cây tách |
| `scripts.core_ai_replay` | 0 | QA-1800-PRODUCTION trùng từng byte, 1.218 mốc và 8.475 quan sát |
| `scripts.core2.transfer_report` với `--check` | 0 | EXT-FINAL-h, cùng băm 25 bảng chính |
| `scripts.core2.transfer_validate` và `scripts.core2.transfer_scene_review` | 0 | QA-RELEASECHECK-BUNDLE, QA-1800-SCENE, gồm D28 ở lệnh thứ hai |

[Biểu đồ](../../../.cache/core2-20261222-0313/EXT-MECHANISM-FIG-a/EXTERNAL_MECHANISMS.png) từ `scripts.core2.transfer_mechanism_plot` có SHA-256 `2648d9dafe542d94d990ac10600d648088e8567d59c2d0729fc53fe0568fb95d`. [Bản PDF](../../../output/pdf/SmartStore_Kiem_chung_2026-12-23.pdf) từ `scripts.core2.transfer_pdf` có SHA-256 `34c5603659e99275965b060dfa67270f01d25709e342e87d00dbbbca9fdc5dec`. Mỗi tệp xuất hai lần trùng băm. Đã kiểm bốn trang hình và văn bản PDF, đủ 15 tên video, không có ảnh khách. PDF tóm tắt đến D27. D28 ở [báo cáo chi tiết](EXTERNAL_STRESS_RESULTS.md). Tạo lại trong thư mục tạm mới với Pillow, ReportLab và Segoe UI có sẵn tại máy.

```powershell
$dest = ".cache/core2-20261222-0313/print-$(Get-Date -Format yyyyMMdd-HHmmss)"
& $py -X utf8 -B -m scripts.core2.transfer_mechanism_plot $report "$dest/EXTERNAL_MECHANISMS.png"
& $py -X utf8 -B -m scripts.core2.transfer_pdf $report $pin "$dest/SmartStore_Kiem_chung_2026-12-23.pdf"
```

[Bản kê chốt tại máy](EXTERNAL_CLOSEOUT.json) chứa 20 biên nhận kiểm tra và xuất báo cáo, trong đó có hai lượt D28. Tổng cộng 43 biên nhận ban đầu, 34 lượt D13–27 và hai lượt D28, gồm bốn lượt bị loại khỏi chấm điểm. Các lượt lặp không tăng số mẫu. Sau khi thêm D28, cả 51 bảng với 5.128 dòng qua phép đối chiếu từ 103 tệp Git trên cây QA-TRACKED-CLOSURE-b. Sáu phép kiểm thay đổi trên bản sao đều bị phát hiện. Bản [PDF](../../../output/pdf/SmartStore_Kiem_chung_2026-12-23.pdf) và ảnh được giữ tại máy, ngoài Git.

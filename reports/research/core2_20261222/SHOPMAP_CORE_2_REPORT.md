# ShopMap Core 2.0 · Bằng chứng thay đổi theo góc

**Site03 giữ MAP_ONLY.** Không có kích thước, hướng, gốc đo độc lập hoặc cặp quỹ đạo cùng hệ đã xác minh để ghép với người thật. Điểm lợi của phiên này là có thể truy nguồn từng ô tới góc đỡ nó, phát hiện ô yếu và đề xuất ảnh kiểm chứng. Không có bằng chứng rằng hình học 2D hoặc 3D đã chính xác hơn thực địa.

## M02 · Tái dựng thay được backend

```mermaid
flowchart LR
  I[18 ảnh gốc, 6 tâm] --> C[Cache VGGT và SegFormer có khóa]
  C --> A[Bộ dựng đã ghim của ShopMap]
  A --> B[Reconstruction]
  B --> D[Đối chiếu đám mây, lưới, K, E và H]
  D --> G[Bản đồ 2D và điểm 3D]
  D --> N[Đếm camera phân biệt và rút từng góc]
  N --> M[Đề xuất chụp bổ sung]
  G --> V[Kiểm mốc độc lập]
  V --> H[MAP_ONLY]
```

[Backend](../../../packages/core2/reconstruction.py) trả scene v1, đám mây `xyz, semantic, camera_index`, hai lớp số điểm và bước lưới, mã thuật toán và cặp băm scene cùng support. [Bộ chuyển đổi](../../../scripts/core2/shopmap.py) kiểm nguồn, dùng đúng nhánh VGGT-Height, chạy lại hàm dựng từ cache và gọi adapter Node. Không chạy lại mạng từ ảnh, không dùng bản Stereo hoặc khối minh họa. Đối chiếu 1.008.799 điểm và từng lớp lưới khi dựng, so 201.760 điểm đóng gói lấy mỗi điểm thứ năm cùng nguồn và lớp. So ma trận quay, tâm, `H = K [r₁ r₂ t]`, nghịch đảo và chiều trục. Độ khớp mặt sàn trong bộ dựng 73,16%. RMSE 15 khoảng cách giữa sáu tâm so với hồ sơ dựng là 0,10294 m **danh định**. Chúng cùng phụ thuộc giả định độ cao. Hai lần M02-c/d trùng băm, thời gian 1,47 và 1,51 giây chưa bao gồm suy luận mô hình.

Scene 6,142 × 11,395 đơn vị mét danh định, lưới 163 × 88, bước 0,07. Giữ đúng diện tích ô biên. Ba phía tường khả dĩ và năm mã kệ do bộ dựng đề xuất, trong đó kệ 06 nằm trong 01. Chưa kiểm tra thực địa. Không vẽ thêm vật thể. Chưa có mesh kín, nhãn cửa, IoU sàn, Chamfer hay sai số định vị kệ đáng tin cậy.

| Mức chứng cứ | Ô | Diện tích danh định (m²) | Cách hiểu |
|---|---:|---:|---|
| observed | 2.592 | 12,7008 | Sàn hoặc vật thể đủ điểm, ít nhất hai camera riêng, không mâu thuẫn lớp |
| low_confidence | 6.055 | 29,64178 | Một góc hoặc sàn và vật cản cùng xuất hiện |
| unknown | 5.697 | 27,64551 | 39,50% diện tích không có đủ dấu hiệu ban đầu |
| inferred | 0 | 0 | Không nội suy |

Sàn nhiều góc 10,3096 m². Trừ ô giao hình chữ nhật vật cản còn **9,7412 m² ứng viên** có thể khảo sát lối đi. Cần kiểm tra độ cao, cửa, vật cản di động và mép tủ. Không dùng lớp này ép vị trí khách hoặc chỉ đường. Chưa có xác nhận hướng ống kính, vùng che hay hành trình người thật.

| Rút camera | Ô có điểm sàn | Ô có điểm vật thể | Vùng chưa rõ tăng thêm (m² danh định) |
|---|---:|---:|---:|
| C1 | 2.159 | 739 | 6,7319 |
| C2 | 0 | 380 | 0,2352 |
| C3 | 200 | 366 | 0,3185 |
| C4 | 0 | 457 | 0,84028 |
| C5 | 2.818 | 1.218 | 9,0405 |
| C6 | 4.144 | 1.036 | 9,702 |

Đếm lại sau khi rút toàn bộ điểm của một tâm. Lớp sàn nhận mã ADE20K 3 hoặc 28 với |z| < 0,15, lớp vật cần trên một điểm được bộ dựng coi là vật cản. Không cộng các mức tăng vì có tương tác giữa góc. C2/C4 chưa cho điểm đủ điều kiện sàn. Kiểm tra phân đoạn, pose và các mép kệ tại chỗ trước khi di chuyển thiết bị. C6 ở đây chỉ thuộc Site03.

## M03 · Chọn bốn hướng chụp

[Tối ưu phủ](../../../packages/core2/capture.py) lấy tối đa 60 điểm đứng đã có bằng chứng sàn từ hai tâm, có khoảng trống danh định, xét 12 hướng mỗi điểm. Chỉ xét phần chưa biết ngoài kệ dự đoán và dấu hiệu vật cản. Mỗi lần chọn tối đa diện tích mục tiêu mới, không đếm lặp. Tia kiểm mỗi nửa ô, tầm ngang giả định 0,5–4 m, góc mở 75°. Ngừng khi thiếu mục tiêu, điểm đứng hoặc đường nhìn. Trên 24 bố cục synthetic đã khóa, kiểm riêng tia với giao hình chữ nhật liên tục của cả các vật ẩn, đo diện tích sàn mới thấy, dùng cùng số lần và vị trí chụp.

| Hướng | Diện tích mới trung bình (m² mô phỏng) | Số bố cục bộ chọn tốt hơn |
|---|---:|---:|
| Cố định +X | 11,705 | 24/24 |
| Quay bốn hướng chính | 13,070 | 24/24 |
| Hướng đề xuất | 29,837 | — |

Dự báo trung bình 37,438 m² cao hơn kết quả 7,602 m² vì không biết vật ẩn, kể cả đất dưới vật. Lợi ích trên mô phỏng chỉ đo chọn hướng có điều kiện, chưa đo chất lượng ảnh hoặc SfM/MVS. Các vị trí Site03 dưới đây là gợi ý để đối chiếu từ ảnh tại chỗ. Góc tính từ +X về +Y trên sàn. Không đi theo tọa độ khi chưa kiểm tra an toàn. Lấy thêm ảnh chồng lấn ở độ cao đã đo, kiểm tra thị sai và bề mặt thực. Không gộp cảnh cũ sau khi thay camera.

| Lần | X | Y | Góc | Mục tiêu danh định mới (m²) |
|---:|---:|---:|---:|---:|
| 1 | 2,975 | 3,815 | 240° | 3,62110 |
| 2 | 2,625 | 9,065 | 150° | 3,17975 |
| 3 | 2,765 | 8,015 | 240° | 2,10700 |
| 4 | 5,145 | 3,675 | 270° | 1,46510 |

Tổng 10,37295 m² mục tiêu dự kiến trong 24,55151 m² có thể thử. **Diện tích tăng thực tế chưa đo.** Chạy lại sau khi thu thêm ảnh và so lớp bằng chứng cùng mốc độc lập. [Kết quả M03](../../../.cache/core2-20261222-0313/M03-a-report.json).

## M04 · Hệ tọa độ và các bước tái lập

[Hướng dẫn kiểm mốc XY](SHOPMAP_CALIBRATION_GUIDE.md) bổ sung kiểm góc, gốc và sai số theo từng camera cho [phép đo chiều dài](../phase2_20261222/SHOPMAP_CALIBRATION_GUIDE.md). Kết quả thực hiện tại là MISSING_REFERENCE. Mọi đường đều giữ release=false. Chạy trong PowerShell từ gốc dự án.

```powershell
$py = '../ShopMap/Site03-Runtime/venv/Scripts/python.exe'
$run = '.cache/map2-' + [guid]::NewGuid().ToString('N')
& $py -B -m scripts.core2.shopmap ../ShopMap "$run/rebuild" --store site03-height
$pin = (Get-FileHash -Algorithm SHA256 "$run/rebuild/seal.json").Hash.ToLowerInvariant()
& $py -B -m scripts.core2.capture "$run/rebuild" $pin "$run/plan.json"
& $py -B -m scripts.core2.survey "$run/rebuild" $pin "$run/survey"
```

[M02](../../../.cache/core2-20261222-0313/M02-c/seal.json) · [M04](../../../.cache/core2-20261222-0313/M04-a/seal.json) · [Mặt bằng](../../../.cache/core2-20261222-0313/M02-c/map.json). Kiểm băm với biên nhận đã lưu trước khi dùng nguồn cũ. Không ghi ảnh, đám mây hay mốc thật vào Git. Khi tắt, không gọi các lệnh nghiên cứu. Adapter cũ và Core 1.0 hoạt động nguyên trạng.

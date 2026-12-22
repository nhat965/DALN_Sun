# Đo kiểm tỷ lệ ShopMap tại cửa hàng

Dùng `scripts/shopmap_survey_check.py` ngoại tuyến, chỉ xuất kết quả mới. Đầu vào là scene v1 gốc đã được xác nhận đúng cửa hàng. Adapter Node kiểm camera và tạo khóa như [Studio](../../../docs/SHOPMAP_INTEGRATION.md). Công cụ chỉ ước lượng một hệ số tỷ lệ chung trên sàn, không xác định gốc, hướng, độ cao, biến dạng cục bộ hay đồng bộ vật lý.

## Chuẩn bị

1. Ghi mã cửa hàng, tệp nguồn và revision của từng camera. Chụp 15–20 ảnh tĩnh với chồng lấn, thị sai, ánh sáng ổn định và điểm mốc phân bố cả góc xa. Ảnh lặp cùng tâm không tạo thêm đường cơ sở. Lưu cả K, E, méo, raster, thao tác crop và cặp ảnh gốc. Kiểm lại mốc trên ảnh đã đổi raster.
2. Đánh dấu tối thiểu tám điểm riêng trên mặt sàn, mỗi điểm có ít nhất hai góc trực tiếp. Lưu ảnh đối chứng tại chỗ. Không lấy điểm trong vùng nội suy, chưa thấy hoặc sát mép một kệ minh họa. Đo khoảng cách ngang bằng thước đã kiểm, lặp lại và ghi sai số tối đa. Dùng mét, không nhập mm từ DXF.
3. Chia trước ít nhất hai đoạn fit và hai đoạn check. Mỗi tập phải có cặp phương lệch tối thiểu 30° tính theo phương vô hướng. Đặt các đoạn giữ lại ở vùng xa, cửa, kệ hoặc lối đi có ý nghĩa. Không dùng lại điểm, kể cả đổi tên. Đặt dung sai trước khi xem điểm check.
4. Chọn XY trên bản đồ đúng phiên bản, X sang phải, Y về sau, Z lên. Ghi sai số chiều dài trên bản đồ bằng đơn vị danh định. Nếu cần hiệu chỉnh góc hay biến đổi cứng, phải đo thêm điểm tọa độ tuyệt đối và kiểm trên điểm giữ lại.

## Lập phiếu và chạy

```powershell
$py = '../ShopMap/Site03-Runtime/venv/Scripts/python.exe'
$scene = '../ShopMap/Site03/Crop/VGGT-Height/scene.json'
$dir = '.cache/survey-' + [guid]::NewGuid().ToString('N')
New-Item -ItemType Directory -Path $dir
& $py -B -m scripts.shopmap_survey_check site03-height $scene "$dir/scope.json"
```

Khi chưa có số đo, mã thoát 0 với `MISSING_REFERENCE` cho biết đã đọc đúng tệp. Dùng trường scope của chính bản dựng, kiểm chéo với sổ thu nhận. [Phiếu ví dụ mô phỏng](../../../.cache/phase2-20261222-1797905055088/v2/D01b/form-0.json) chỉ minh họa định dạng. Không sao chép số đo hoặc tọa độ của mẫu sang cửa hàng.

- `version=survey-v1`, `measurement_source=real` với bản dựng thực địa hoặc `synthetic` khi thử. `unit=m`, `tolerance_m` là biên nghiệm thu đã chọn.
- `scope` gồm store_id, map_version, calibration_version, frame_id, measurement_unit và provenance. `segments[]` gồm split, a, b, distance_m, error_m và map_length_error. Mỗi đầu mốc có id, xy, views và support bằng observed. Danh sách views do người đo xác nhận. Bộ kiểm đối chiếu mã camera, chưa tự xác minh nội dung ảnh hoặc trường nhìn.
- Khi đã lưu phiếu thật đúng scope dưới tên `survey.json` trong thư mục mới, chạy lệnh sau.

```powershell
& $py -B -m scripts.shopmap_survey_check site03-height $scene "$dir/check.json" --survey "$dir/survey.json"
```

## Đọc kết quả

Với chiều dài danh định d ± p và số đo m ± e, mỗi đoạn fit cho khoảng [(m−e)/(d+p), (m+e)/(d−p)]. Giao rỗng trả INCONSISTENT_SCALE. Cắt nghiệm bình phương tối thiểu Σdm/Σd² vào giao đó. Tính sai số có dấu, MAE, RMSE và cận bảo thủ trên fit và check. Cận vượt dung sai trả OUTSIDE_TOLERANCE. REVIEW_ONLY chỉ cho rà soát. Mọi kết quả đều giữ `release=false`, `scale_verified=false` và `physical_accuracy=null`. Không tự thay scene.

D01b trên mô phỏng gán hệ số 1,5 thu lại 1,5, MAE hai đoạn giữ lại 1,0→0 m. Kéo dài một đoạn kiểm thêm 0,2 m thì MAE thành 0,1 m và bị chặn. Một phản ví dụ có giao khả thi nhưng nghiệm tự do nằm ngoài đã được sửa. Mẫu chỉ kiểm công thức.

## Site03

Crop/VGGT-Height gồm 18 ảnh từ 6 góc. Kích thước 6,142 × 11,395 m **danh định**, tỷ lệ dựa trên chiều cao. Mặt phẳng có 73,16% điểm khớp. [Lưới hỗ trợ](../../../.cache/phase2-20261222-1797905055088/v2/D01b/coverage.json) chia diện tích thành sàn 40,44%, vật cản 13,70%, chưa biết 39,50%, xung đột 6,36%. Chưa có lớp nội suy độc lập, không tạo thêm. 10/21 hộp chỉ có một góc hỗ trợ. Tâm camera và khối 3D không phải mốc khảo sát.

Thiếu số đo tại chỗ, ánh xạ camera nguồn, kiểm raster và đồng bộ. Kết quả MAP_ONLY. Cần đo cả C2/C4 và điểm sát chân kệ, kiểm lại K/E, méo và sai số chiếu trên mốc độc lập theo [tiêu chí](../../../docs/ACCEPTANCE_CRITERIA.md) trước khi đề xuất dùng cho hành trình. Không lấy chiều rộng lối đi này làm căn cứ di chuyển kệ.

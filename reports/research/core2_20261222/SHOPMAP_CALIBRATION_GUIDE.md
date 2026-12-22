# Kiểm định mốc độc lập trên sàn XY

M04 đo mức phù hợp với một phép đồng dạng trên mặt sàn. Chỉ tiếp nhận số đo thực cùng cửa hàng và revision đã ghim. [Hướng dẫn Phase 2](../phase2_20261222/SHOPMAP_CALIBRATION_GUIDE.md) vẫn phù hợp nếu chỉ có chiều dài. Chiều dài đơn thuần không xác định được hướng và gốc.

## Thu thập và chia mốc

1. Ghi trước cửa hàng, ngày đo, người phụ trách, máy đo, sai số thiết bị, gốc sàn và hai trục vuông góc theo hệ tay phải. Đặt giới hạn sai số mét và pixel theo nhu cầu kiểm tra vị trí khách tại mép kệ. Không điều chỉnh ngưỡng sau khi xem mốc kiểm.
2. Trên tệp bản đồ và đám mây đã ghim, chọn tối thiểu ba điểm **fit** và ba điểm **check** riêng, phân bố xa nhau theo hai chiều trong mỗi tập. Nên dùng nhiều hơn và trải đến vùng cửa, hai phía kệ, biên lối đi, góc xa. Không dùng tâm camera hoặc độ cao đã dùng dựng tỷ lệ. Không dùng lại mốc dưới tên khác hoặc hai mốc cùng ô. Kiểm tra sai số chọn điểm. Mốc kiểm phải độc lập với cả quá trình dựng và biến đổi.
3. Với mỗi điểm, đo tọa độ XY trên sàn bằng thiết bị được kiểm tra và lặp phép đo. Ghi tọa độ của đúng mốc trên bản dựng và pixel ở ít nhất hai **tâm camera khác nhau**, trong ảnh sau biến đổi có đúng trường `image_space=shopmap_input` và resolution của K. Không lấy điểm từ ảnh bị méo khác quy ước. Kiểm riêng crop, méo, độ cao và đồng bộ phần cứng. Một mốc nằm trong miền dự đoán trống chưa đủ bằng chứng an toàn.
4. Công cụ đòi hỏi mỗi ô có điểm sàn từ từng góc được khai báo, ngoài hình chữ nhật vật cản, đủ mức observed. Khi hết điểm đủ điều kiện, cần thu thêm ảnh và dựng revision mới. Chưa đổi camera trong cùng hồ sơ. Tách video người khỏi hồ sơ đo.

## Phiếu survey-xy-v1

[Chạy M02 và M04](SHOPMAP_CORE_2_REPORT.md) để nhận `template.json` đúng khóa. Tạo tệp mới riêng tư ngoài Git. Không sao chép dữ liệu [ví dụ synthetic](../../../.cache/core2-20261222-0313/M04-a/example-synthetic.json) vào phiếu thực địa.

| Trường | Yêu cầu |
|---|---|
| scope | Giữ cả store_id, map_version, calibration_version, measurement_unit, provenance và frame_id của bản dựng |
| survey_frame | Tên hệ đo độc lập, khác hệ bản đồ |
| measurement_source, unit, independent | real, m, true chỉ khi người đo đã kiểm chứng nguồn |
| max_error_m, max_error_px | Biên nghiệm thu dương được chọn trước |
| marks[] | Mỗi hàng có id, split bằng fit hoặc check, support bằng observed |
| map_xy, survey_xy_m | Cặp tọa độ trên scene và cặp đo theo hệ ngoài |
| pick_error, measure_error_m | Biên sai số chọn mốc danh định và sai số đo mét, đều dương |
| pixels | Từ điển camera_id tới cặp [u,v] quan sát trực tiếp, gồm cả mốc kiểm |

Sau khi điền phiếu, giữ nguyên `$run`, `$py` và `$pin` đã kiểm ở M02.

```powershell
& $py -B -m scripts.core2.survey "$run/rebuild" $pin "$run/field-test" --survey "$run/measurements.json"
```

## Đọc kết quả

[Thuật toán](../../../packages/core2/survey.py) khớp `y = s R x + t` theo bình phương tối thiểu với SVD và det R dương. Tỷ số giá trị kỳ dị nhỏ/lớn ở cụm mốc mỗi phía phải đạt 0,05 để hạn chế suy biến. Hệ số 0,05 là điều kiện số của công cụ, không phải tiêu chí chính xác thực địa. Báo riêng tỷ lệ chênh kiểm so với fit. Không điều chỉnh nghiệm theo check. Với mỗi điểm đo y, đưa về bản đồ bằng `Rᵀ(y−t)/s`, chiếu qua H và so với pixel gốc. Biên sai số cộng vào phần dư gồm `s × pick_error + measure_error_m`. Không bao gồm sai số ước lượng biến đổi, hiệu chuẩn ống kính, sai số liên quan giữa mốc hay độ không phẳng của sàn.

- `MISSING_REFERENCE` khi thiếu số đo. Sai phiên, thẳng hàng, phản xạ, mốc trùng hoặc sai nguồn gây lỗi và không xuất kết luận đạt.
- `OUTSIDE_TOLERANCE` khi vượt biên. Đối chiếu trước sai số check theo camera và vùng, sau đó xem lại trục và méo. Không bỏ tùy ý mốc khó.
- `REVIEW_ONLY` cho phép con người xem xét, kể cả khi một số góc chưa có mốc kiểm. Đọc `unverifiedCameras` trước mọi đề xuất. Cả ba trạng thái giữ `MAP_ONLY`, `release=false`, `scale_verified=false`, `physical_accuracy=null`. Chuyển sang dùng cho tracking cần thẩm định riêng về độ phủ, kết quả độc lập từng vùng, vật cản, hiệu chuẩn, đồng hồ và revision.

M04-a/b tái lập trùng băm. Trên mô phỏng, 3 mốc fit cho tỷ lệ 1,25, quay 90° và dịch (8, −2). 5 mốc kiểm có RMSE dưới 10⁻¹² m. Dịch riêng mốc kiểm 0,20 m hoặc pixel 12 px vượt ngưỡng mô phỏng 0,06 m và 2 px. Năm mẫu khác bị chặn vì trùng, phản xạ, suy biến, sai cửa hàng hoặc tự đo lại từ bản dựng. Đây là kiểm công thức. Site03 chưa có mốc đo thực.

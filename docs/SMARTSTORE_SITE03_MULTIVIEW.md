# Site03 · Đối chiếu tái dựng đa góc nhìn

Bản chẩn đoán là lớp xem thử của Showroom Site03. Gói cung cấp 3.800 điểm độ sâu DA3 Small sáu góc, ba đoạn kệ dựng từ ảnh và một ứng viên sửa mép thảm R01. Hình học, số liệu nhiệt và quỹ đạo phân tích vẫn đọc từ nguồn DT-02 đã niêm phong.

## Chạy ứng dụng

Từ canonical checkout, sau khi cài dependencies frontend theo lockfile:

```powershell
$env:SMARTSTORE_DATA_ROOT = (Get-Location).Path
$env:SMARTSTORE_DT01_BUNDLE = (Resolve-Path 'reports/generated/dt-01/2026-12-08-site03').Path
$env:SMARTSTORE_DT02_BUNDLE = (Resolve-Path 'reports/generated/dt-02/2026-12-08-site03-semantic').Path
$env:SMARTSTORE_PYTHON = (Resolve-Path '.tools/python-embed/python.exe').Path
$env:SMARTSTORE_SITE03_MULTIVIEW_DIAGNOSTIC = (Resolve-Path 'reports/generated/dt-02-multiview/2026-12-08-site03/reviewer-package/geometry/multiview-diagnostic.json').Path
npm.cmd --prefix frontend run build
npm.cmd run product:start
```

Mở [Showroom Site03](http://127.0.0.1:18767/app/?source=RESEARCH&dataset=site03#twin-semantic), chọn **Bản chẩn đoán**, rồi bật/tắt đám mây hoặc đường cấu trúc ở 2D, 3D và góc nhìn ảo hiệu chuẩn. Chọn **Bản hiện tại** để trở về lớp gốc hoặc sửa một ứng viên riêng trong editor. **Suy luận từ tệp** dùng camera 1056 và giữ frame, bbox, điểm chiếu cùng bản ghi.

## Chạy lại ảnh đầu vào, phân tích và xuất bản

Từ checkout, trỏ các biến sau vào bản Recovery đã bàn giao, gói Foundation trước đó và thư mục staging có quyền ghi. Cài mô hình vào môi trường nghiên cứu tách riêng theo file \`learned/LEARNED_RECONSTRUCTION.md\` trong gói reviewer. Dùng \`structural/structural-experiment.md\` để chạy lại đối chiếu điểm/đường. Nguồn và dẫn xuất camera có hạn chế nghiên cứu phi thương mại theo CC BY-NC 4.0 của PRCV Labs.

```powershell
$repo = (Get-Location).Path
$python = (Resolve-Path '.tools/python-embed/python.exe').Path
$recovery = (Resolve-Path 'reports/generated/dt-02-recovery/2026-12-08-site03-foundation/reviewer-package').Path
$foundation = (Resolve-Path 'reports/generated/dt-02-foundation/2026-12-08-site03-focused/reviewer-package').Path
# Set $run to the research directory containing learned and structural outputs.
& $python scripts/site03_multiview_inputs.py $repo $recovery "$run/inputs" --sensor1
& $python scripts/site03_multiview_geometry.py $repo "$run/inputs" "$run/learned/six" $recovery $foundation "$run/analysis/six"
& $python scripts/site03_multiview_candidate.py $repo "$run/inputs" "$run/analysis/six" $recovery $foundation "$run/structural" "$run/candidate/selected"
```

Pose quang học OpenCV X sang phải, Y xuống, Z tới trước. Tọa độ `dataset_world` tính bằng mét theo calibration, với Z hướng lên và z=0 là mặt phẳng tham chiếu của publisher. Camera xuất ảnh native 896×672 mỗi sensor. Ảnh rectified 640×480 lấy từ Polynomial<8>; NPZ ánh xạ rectified về native. Độ sâu DA3 đo theo trục quang học Z. Bản thử dùng ngoại tại publisher và scale ước lượng từ tâm camera. Hai scale của phép thử hai và sáu ảnh được lưu riêng. Không suy ra kích thước vật lý hoặc ranh giới toàn cửa hàng từ đám mây.

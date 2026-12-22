# Hình đối chiếu trong máy

Các ảnh vẽ lại từ kết quả cục bộ, không chứa ảnh hay tên khách. Liên kết cần giữ thư mục bằng chứng ở máy đã chạy. Bộ tạo ảnh [visualize_store_study.py](../../../../scripts/visualize_store_study.py) chạy trong môi trường ShopMap, nhận lần lượt thư mục đêm nghiên cứu, thư mục ID5, thư mục ShopMap và một thư mục đích chưa tồn tại.

| Hình | Phạm vi | Diễn giải |
|---|---|---|
| [Không gian 2D và 3D](../../../../.cache/overnight-20261222-1797880874870/figures/khong-gian.png) | Site03, reconstructed | Tỷ lệ danh định, thống kê so sánh độ sâu trên cùng miền. Không suy vị trí kệ đo thực địa |
| [Sàn và khả năng quan sát](../../../../.cache/overnight-20261222-1797880874870/figures/san.png) | Site03, reconstructed | Vùng chưa biết, vật cản, trường nhìn chân và đoạn thẳng đứng, chỉ kiểm tra hình học |
| [Hành trình trước và sau](../../../../.cache/overnight-20261222-1797880874870/figures/hanh-trinh.png) | Retail 1, real, đầu ra dự đoán | Điểm cùng nhóm, đổi mã cục bộ trong biến thể T11, chưa phải kết quả phát hành |
| [Luồng mô phỏng](../../../../.cache/overnight-20261222-1797880874870/figures/mo-phong.png) | synthetic | Hai cửa hàng giả lập. Chỉ kiểm tra truyền dữ liệu, không đánh giá chất lượng thực địa |

Các bản dựng và quỹ đạo không có hệ tọa độ đã xác nhận chung được vẽ riêng. Không đặt quỹ đạo Retail lên bản đồ Site03.

## Đối chiếu sau kiểm định

| Hình | Nguồn | Cách đọc |
|---|---|---|
| [Bản đồ trước và sau chuẩn hóa trục](../../../../.cache/overnight-20261222-1797880874870/figures-v03/truc-ban-do.png) | Site03, reconstructed | Màu đỏ và vàng là hộp không ghép được giữa hai lần trích. Không suy diễn thay đổi hàng hóa. |
| [Đổi mã và chất lượng bám](../../../../.cache/overnight-20261222-1797880874870/figures-v03/doi-id.png) | Retail 1, real, tham chiếu reconstructed | T20 giảm đổi mạnh nhưng tăng thiếu. T36 cải thiện IDTP ở một sự kiện nhưng thêm phân mảnh. |
| [Trượt mốc bắt đầu bám](../../../../.cache/overnight-20261222-1797880874870/figures-v03/pha-bam.png) | Retail 1, D03-T34 | Màu đỏ chỉ pha có thêm mốc thiếu so với ID5 gap. |

Tái lập từ thư mục gốc SmartStore với một thư mục đích mới.

```powershell
$root = ".cache/overnight-20261222-1797880874870"
& ../ShopMap/Site03-Runtime/venv/Scripts/python.exe -X utf8 -B -m scripts.visualize_overnight_results $root "$root/figures-$([guid]::NewGuid().ToString('N'))"
```

## Chẩn đoán nguồn và điểm sàn

- [Sáu góc camera](../../../../.cache/overnight-20261222-1797880874870/figures-v04/goc-camera.png) so hộp gốc với hộp dịch theo KLT. Mỗi phép so dùng đúng cặp khung gốc của camera tương ứng ở Retail 1.
- [Điểm sàn cạnh tranh](../../../../.cache/overnight-20261222-1797880874870/figures-v04/khop-san.png) tách số lần đổi giữa hai khung liên tiếp khỏi độ nhạy ở khung 1702. Không lấy 5 lần gây nhiễu làm 5 khách.

Dùng lệnh vẽ ở trên với module `scripts.visualize_source_evidence` và thư mục đích khác, chưa tồn tại.

## Kết quả chốt

- [Số lần đổi ID và các mốc mất dấu](../../../../.cache/overnight-20261222-1797880874870/figures-v05/doi-id-va-mat-dau.png). Retail 1, tổng 4.089 khung. D18 và D19 cho thấy 134 lần giảm so với ID5 gap tập trung trên cùng một quỹ đạo tham chiếu. T50 có cùng kết quả với T48.
- [Độ ổn định kệ khi thiếu điểm](../../../../.cache/overnight-20261222-1797880874870/figures-v05/mat-mau-ke.png). ShopMap Site03. Các cột dùng cảnh gốc với mặt nạ mô phỏng. Mỗi mức có 32 lần lấy mẫu, tương ứng 160 lượt kệ.

```powershell
$root = ".cache/overnight-20261222-1797880874870"
& ../ShopMap/Site03-Runtime/venv/Scripts/python.exe -X utf8 -B -m scripts.visualize_overnight_gate $root "$root/figures-$([guid]::NewGuid().ToString('N'))"
```

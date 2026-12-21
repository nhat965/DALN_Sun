# Đối chứng đầu phiên

Đã kiểm tra trạng thái, mã và môi trường trước chỉnh sửa. Thư mục làm việc trên nhánh `research/iga-v1-p0`. Mốc `research/smartstore-20261222-start` giữ commit HEAD ban đầu. Git không lưu thay đổi chưa commit trong nhánh này. [Danh sách ban đầu](../../../.cache/overnight-20261222-1797880874870/git-before.txt) có 2.888 dòng khi liệt kê mọi tệp chưa theo dõi. Chỉ sao lưu phần liên quan trong [checkpoint](../../../.cache/overnight-20261222-1797880874870/checkpoint.json). Giữ nguyên mã ID6 dang dở trong bản chụp. Không lấy thư mục `first` bị gián đoạn làm kết quả.

## Máy và giới hạn

Ryzen 5 6600H, RAM khoảng 15,2 GiB khả dụng cho hệ điều hành, còn khoảng 3,34 GiB khi bắt đầu. Ổ D còn 45,5 GiB. RTX 3050 Laptop 4 GiB còn 3.977 MiB khi kiểm tra, driver 537.70. Python 3.12.10, PyTorch 2.5.1+cu121 nhận CUDA 12.1. Chạy đo CPU với CUDA tắt. Bộ tracking có NumPy 2.5.5, SciPy 1.18.1. ShopMap dùng môi trường riêng có NumPy 2.4.4, SciPy 1.15.3. Node 24.16.0, FFprobe 9.0.1. Không đo tốc độ suy luận toàn hệ thống.

## Theo dõi trên tập phát triển

[Chỉ số](../../../.cache/overnight-20261222-1797880874870/baseline.json) · [log](../../../.cache/overnight-20261222-1797880874870/baselineMOT.log) · [dấu thời gian](../../../.cache/overnight-20261222-1797880874870/baselineMOT.json). Mã 0 trong 98,86 giây cho cả tái lập và chấm CPU. Core khớp dấu băm dự đoán `815cad036b5cec55613ddbfc83f44729ec8f44637b1ca6915e501c80272eef49` trên 1.218 khung với 8.475 quan sát. Phát lại ID5 khớp 64/64 dự đoán, bốn nhật ký và chấm lại 12 bộ chỉ số bằng đúng evaluator. Không huấn luyện. Bốn đầu vào là hai đoạn phát triển. A, C và legacy là cùng Retail 0 [1600,2818), Retail 1 [0,4089). Nhịp danh định 15 Hz. Dữ liệu nguồn `real`, điểm tham chiếu sàn `reconstructed`.

| Phương pháp và phạm vi | Spatial IDF1 tại 0,5 m | Đổi liền | Sau trống | Khớp | Bám trọn 10 giây |
|---|---:|---:|---:|---:|---:|
| Core 1.0 Retail 0 | 65,3256% | 94 | 26 | 8.126 | 18/56 |
| Duel Retail 0 A | 74,7133% | 111 | 15 | 8.120 | 19/56 |
| Duel Retail 0 C | 85,1770% | 33 | 8 | 8.316 | 30/56 |
| Duel Retail 0 legacy | 88,9499% | 23 | 7 | 8.321 | 33/56 |
| Duel Retail 1 | 52,5854% | 553 | 65 | 24.464 | 80/187 |
| ID5 lịch sử và phục hồi Retail 1 | 56,8071% | 544 | 65 | 24.464 | 80/187 |

Core có pipeline đầu vào riêng. Mức chênh với Duel không đo tác động của riêng liên kết. Giữ riêng Spatial IDF1 và IDF1 theo ảnh. Không chấm HOTA, AssA, DetA, MOTA hay ReID khi chưa có giao thức GT tương ứng. Bản gốc, lựa chọn và nhánh phát triển theo [quyết định](../../../docs/DECISIONS.md).

## ShopMap

[Kiểm thử và Stereo](../../../.cache/overnight-20261222-1797880874870/baselineMap.log) · [Crop](../../../.cache/overnight-20261222-1797880874870/baselineCrop.log). Cả hai lượt mã 0. Đạt 10 kiểm thử Node và hai cảnh `synthetic`, mỗi cảnh 236 quan sát trong đó 4 dự đoán. Có điểm ở 59/60 khung, sai số cực đại khoảng 0,00211 m trong mô phỏng biết trước quan hệ các góc.

Từ 18 ảnh của 6 góc ở các mốc 45, 89, 400, đã đối chiếu crop theo pixel, sha ảnh gốc đã chỉnh méo và phép đổi raster. Chạy lại `reconstruct` từ độ sâu và nhãn đã lưu trong 0,530 giây. Hộp, tường, chất lượng và camera khớp bản xuất. Cảnh Crop/VGGT-Height gồm 1.008.799 điểm, 21 vật thể, 10 vật thể chỉ một góc, 5 kệ, bao vùng quan sát 6,142 × 11,395 m danh định. Tỷ lệ khớp sàn trên mẫu RANSAC 73,16%. RMSE 15 khoảng cách giữa các camera so với hiệu chuẩn là 0,10294 m, phụ thuộc chiều cao đã dùng. C4 không có điểm sàn, C2 có 1.702 điểm nhưng không điểm nào trong ±0,15 m. Không suy ra kích thước cửa hàng hay sai số kệ.

Stereo, bản rời với tư thế đầu vào, kiểm tra số học cần tỷ lệ 1,11688 và góc nghiêng 6,865° để đổi hệ. Không ghép với Retail hoặc lấy mức khớp camera đó làm độ chính xác vật lý. Site03 vẫn `MAP_ONLY`. [Kiểm chéo](../../../.cache/overnight-20261222-1797880874870/map.md).

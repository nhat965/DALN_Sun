# Mốc xuất phát đã đối chiếu

Nhánh nghiên cứu `research/smartstore-20261222` tiếp quản các mốc 012d90c, 319e2eb và b790ab8. Nhánh giữ chỗ `research/core2-start-b790ab8` bảo vệ commit gốc. Cây làm việc ban đầu có thay đổi chưa ghi Git. Phần thử nghiệm chỉ chọn tệp Core 2.0 để ghi commit. Các nguồn tại máy nằm ngoài Git được ghim riêng trong [bảng phụ thuộc](DEPENDENCIES.json) và [bảng đầu vào](TEST_INPUTS.json).

**Mốc vận hành** là Core 1.0, cấu hình `configs/research/core-ai-active.json`. Tệp điểm Core trên R0 A dùng detector khác, chưa đủ cơ sở tính mức hơn kém trực tiếp với các dòng R0 C và R1. Không thay trọng số. G04 Duel, ID5 gap, T50, C05, C06 là các mốc ngoại tuyến của nghiên cứu trước. T50 là đối chứng chính trên hai phiên phát triển. R3 chỉ dùng G04 và đọc hồi cứu. Chưa có mô hình nghiên cứu qua đủ điều kiện nhận.

## Kiểm tái lập

* I00–I02 đã chạy lại kiểm ShopMap, bộ kiểm Phase 2 và [bảng xuất phát](../../../.cache/core2-20261222-0313/I02-control/baseline.json). Dấu băm SHA-256 của baseline `689f5bfc84c2baf073e94e2b0f87464f67897fefccbc628d8e23c64d9195f670` trùng nguồn. Có 83 cấu hình, 581 dòng theo quỹ đạo, 18 hàng camera theo phiên ở lần kiểm này.
* A01 khóa luồng 9.847 khung theo đồng hồ danh định 15 Hz, 211.037 quan sát từ các mã cục bộ. SHA-256 tệp seal `52db851d5d2ed1e44c4e75c727345082c489564c63436c2ef875d245d2cdbf07`. B01 [chấm lại các mốc chính](../../../.cache/core2-20261222-0313/B01-metrics.json) và B03 [đối chiếu 150 pha](../../../.cache/core2-20261222-0313/B03-report.json). Không chạy lại detector trên RGB cho phép so sánh này.
* Mỗi cửa hàng, recording, camera, phiên bản hiệu chuẩn và biến thể detector đều có phạm vi riêng. Nguồn ảnh thực, nhãn và vị trí tham chiếu tái dựng. Đồng bộ vật lý chưa xác minh. Cách chia và thời gian kiểm ở [giao thức](PROTOCOL.md).

## Các kết quả B01

Nhầm và thiếu tính trên các cửa sổ 10 giây tại pha chính với nhãn có sẵn. Đổi liền yêu cầu cùng người khớp sàn ở hai khung kề nhau. Nhóm lẫn là nhóm có phiếu hộp D16 ủng hộ nhiều người. Các tổng này khác mẫu số.

| Phiên | Mốc | Spatial IDF1 | Đổi liền | Nhầm | Thiếu | Nhóm lẫn |
|---|---|---:|---:|---:|---:|---:|
| R0 A | Core 1.0 | 65,3256% | 94 | 42 | 971 | 168 |
| R0 C | G04 Duel | 85,1770% | 33 | 8 | 156 | 200 |
| R0 C | ID5 gap | 85,1869% | 33 | 8 | 156 | 200 |
| R0 C | T50 | 85,1869% | 33 | 8 | 156 | 200 |
| R0 C | C05 | 85,1519% | 31 | 8 | 159 | 200 |
| R0 C | C06 | 85,1869% | 33 | 8 | 156 | 200 |
| R1 | G04 Duel | 52,5854% | 553 | 327 | 2.145 | 1.079 |
| R1 | ID5 gap | 56,8107% | 541 | 223 | 2.250 | 1.079 |
| R1 | T50 | 56,9063% | 407 | 223 | 2.294 | 986 |
| R1 | C05 | 56,9205% | 387 | 223 | 2.291 | 986 |
| R1 | C06 | 56,9170% | 393 | 223 | 2.294 | 986 |
| R3 hồi cứu | G04 Duel | 53,1287% | 453 | 1.082 | 3.425 | 1.439 |

Spatial IDF1 bằng hai lần IDTP chia tổng số điểm dự đoán và tham chiếu sau đối chiếu sàn ở 0,5 m danh định và ghép mã một đối một trên toàn phiên. Không chuyển thành IDF1 chuẩn, HOTA hoặc MOTA. C05 và C06 có lần lượt 8 và 9 trong 150 pha R1 có nhầm hoặc thiếu tăng so T50 trên tập mốc chung. C05 còn 145 pha như vậy ở R0 C. Sự khác nhau của các pha không phải phép dịch camera. Đọc [kiểm độ bền](GENERALIZATION_REPORT.md), [phân tích giới hạn](ORACLE_ANALYSIS.md) và [bảng chi tiết](EXPERIMENT_RESULTS.csv) trước khi dùng kết quả.

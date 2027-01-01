# Phạm vi và ngân sách lưu trữ

**Còn 2.562.353.371 byte được phép** tại mốc 17:32:32 UTC, 01/01/2027. [Bảng đo theo thư mục](storage_usage.json) dùng byte thập phân. [Cấu hình chung](../../../configs/storage/project-datasets.json) đặt trần 50.000.000.000 byte và giữ 1.500.000.000 byte trống trên đĩa. [Bộ đo](../../../packages/dataset_manifest/inventory_storage.py) kiểm kê các vùng đã chỉ định. [Bộ kiểm tra trước khi ghi](../../../packages/dataset_manifest/inventory.py) dùng kích thước logic. Mọi số dưới đây là số đo tại mốc ghi, kể cả log, tệp tạm và tệp nghiên cứu gián đoạn đã có khi đo.

## Đối chiếu với mức được cấp

| Mục | Byte logic |
|---|---:|
| Mức cấp trước đây | 40.000.000.000 |
| Cấp thêm | 10.000.000.000 |
| Phần cũ được kiểm kê lúc 03:38 UTC, chưa gồm Inventory v1 | 41.942.691.879 |
| Kho kết quả cũ được nhận diện riêng sau lần đo đầu | 185.914.733 |
| Mức bảo lưu thực dùng cho phần cũ | 42.128.606.612 |
| Nguồn của đợt này, gồm bản gốc đối chiếu | 1.717.767.255 |
| Kết quả của đợt này, gồm chỉ mục, nghiên cứu, ảnh, video và thư mục thử phục hồi | 3.591.272.762 |
| Tổng hai vùng Inventory v1 | **5.309.040.017** |
| Tổng dự án trong các vùng được tính | **47.437.646.629** |
| Trống trên ổ D khi đo, trước dự phòng | 86.755.319.808 |

Phần cũ đã cao hơn 40 GB ngay khi bắt đầu. Trước khi tính phần cũ vượt mức, số còn trên khoản bổ sung là 4.690.959.983 byte. Phép kiểm tra thực lấy số nhỏ hơn giữa phần này và 50.000.000.000 trừ tổng đã tính. Số còn khả dụng vì vậy là **2.562.353.371 byte**. Kết quả trùng với `reserve(0)`. Không cộng dung lượng trống trên ổ D vào ngân sách.

## Phân loại loại trừ lẫn nhau

| Nhóm | Byte logic |
|---|---:|
| Vùng nguồn nghiên cứu công khai, gồm tệp train và eval dùng chung | 22.423.132.846 |
| Kết quả sinh ra, dữ liệu đã xử lý, nghiên cứu và các tệp dẫn xuất trong khu vực FreshRetailNet | 24.784.841.402 |
| Thư mục mô hình độc lập | 23.573.989 |
| Thư mục trung chuyển cũ | 20.183.659 |
| Kho kết quả cũ chuyên biệt | 185.914.733 |

Khi lọc theo đuôi tệp, có **1.045.186.209 byte mô hình hoặc checkpoint** và **27.442.668 byte tệp tạm** nằm trong các nhóm trên. Đây là lát cắt chồng nhau với bảng, không cộng thêm. Mô hình nằm bên trong SQLite đã tính trong dung lượng cơ sở dữ liệu. Chưa bóc riêng phần nội dung mô hình đó. Hai thư mục FreshRetailNet chỉ tính `train.parquet` và `eval.parquet` vào nguồn, các tệp khác vào kết quả sinh ra. Trong 432.284.413 byte Parquet đã có, 421.834.865 byte là train và 10.449.548 byte thuộc eval được giữ nguyên, không mở lại để xác nhận P5.

**Dung lượng vật lý đo được tối thiểu 45.432.071.528 byte.** Dùng `FILE_STANDARD_INFO.AllocationSize` và nhận diện hard link. Windows từ chối trả thông tin cấp phát của 535 tệp trong thư mục kết quả cũ, tổng 4.220.559 byte logic. Không bỏ chúng khỏi tổng theo ngân sách. Số đo đầu dùng `GetCompressedFileSizeW`, không lấy hiệu giữa hai phương pháp làm mức tăng vật lý. Dữ liệu nhận bàn giao riêng, đường dẫn liên kết và thư mục ngoài danh sách cho phép không được duyệt. Không đo toàn bộ ổ, Git, mã nguồn hay môi trường cài đặt như dữ liệu dự án.

## Nguồn tải và đỉnh dự trù

- Trước đối chiếu CGC, [danh mục](dataset_inventory.json) có **1.530.959.240 byte** nội dung nguồn mới theo phiên bản để phát lại, trong đó giữ lại **1.488.878.104 byte** sau khi lọc các trường không cần thiết. Cộng 147.106.893 byte công bố gốc C/D và 26.749.609 byte bản tin NHI đăng lại khi thẩm định cho tổng 1.704.815.742 byte ban đầu. Sáu buổi NHI bổ sung đọc 247.117.708 byte, nâng tổng thẩm định lên **1.951.933.450 byte**. Ba tệp ECO5RD đọc trong bộ nhớ chỉ để sàng lọc thêm 185.780 byte, giữ 0 byte dữ liệu nguồn. Tổng tại mốc trước khi thêm CGC là 1.952.119.230 byte. Không tính giao thức, truy vấn metadata hay truyền lại do lỗi vào con số này.
- CGC thêm **30.735.771 byte**, gồm tệp CSV 24.732.752 byte và 52 bảng tuần 6.003.019 byte. Tải lại từ đầu dự trù toàn bộ 30.735.771 byte đầu vào và kiểm tra riêng 8.000.000 byte trống trước khi dựng chỉ mục. Giới hạn mỗi bảng là 250.000 byte nén, 9.000.000 byte sau giải nén, 180 mục, mỗi mục tối đa 2.000.000 byte. Tệp lớn nhất sau giải nén theo thư mục ZIP là 753.020 byte. Đọc trong bộ nhớ và không ghi tệp giải nén ra đĩa.
- Sau tích hợp, nội dung để tái lập theo danh mục là **1.561.695.011 byte**, giữ **1.519.613.875 byte**. Tổng tải phục vụ thẩm định và sử dụng là **1.982.669.221 byte**. Phần đọc thử ECO5RD, CEMADOJA và CGC là 1.430.607 byte. Hai lần tải cùng đoạn dữ liệu khi sàng lọc và khi lấy tệp chính thức được tính riêng. Tổng cộng **1.984.099.828 byte** nội dung. Không lưu thêm bản xem trước trong kho dữ liệu.
- Tệp đã giữ gồm phần phát lại, phần gốc C/D, 7.058.859 byte bản chiếu NHI trùng của lần thẩm định đầu và 43.987.628 byte bản chiếu riêng của sáu buổi sau, tổng **1.717.767.255 byte**. Những tệp đã có trước lần thử tiếp tục được giữ nguyên. Không tạo bản sao để chạy từ worktree.
- Ước lượng trước khi tải từ đầu gồm 15.252.721 byte cho bảy tệp LemeBase, không cần giải nén. Tệp lớn nhất là AgriShelf 1.457.289.209 byte. Kiểm tra trước phần còn thiếu của chính tệp này. Lần tiếp tục truyền 920.418.297 byte sau khi xác minh phần đầu. Giới hạn ZIP là 45.000 mục, 1.500.000.000 byte sau giải nén, tối đa 200.000 byte mỗi mục, 65.536 byte mỗi nhãn. Thực tế 43.352 mục, 1.449.404.985 byte theo danh mục ZIP. Đọc từng mục trong bộ nhớ, ghi **0 byte giải nén** ra ổ đĩa.
- NHI giới hạn 950.000 byte đầu vào và 350.000 byte tệp chiếu mỗi bản. Chỉ lưu bảng đã rút gọn. Đợt thẩm định đọc 122 bản, phát lại chỉ cần 83 nội dung riêng biệt. Không lưu trường liên hệ. Sáu buổi tiếp theo có 366 lần lưu, chỉ cần 245 tệp có tổng kích thước nguồn 165.386.487 byte khi chuẩn bị lại. Đợt thẩm định giới hạn tổng truyền 347.700.000 byte trước khi xác định tệp trùng, dự trù tối đa 128.100.000 byte bản chiếu, 2 MB nhật ký và 340 MB trống khi dựng mỗi buổi. Không giải nén ra đĩa.
- Các tác vụ ghi giữ khóa chung và kiểm tra riêng dung lượng còn lại trước mỗi lần ghi. Dự trù trống 900 MB cho chỉ mục chính, 950 MB cho chỉ mục P5 hoặc thử phục hồi, 480 MB cho dự báo, 450 MB cho hàng đợi, 420 MB cho chỉ mục NHI. Đây là mức kiểm tra trước tác vụ. Chúng không phải đỉnh sử dụng đã quan sát cùng lúc. Thông tin thời gian và tốc độ có trong [kết quả đo](performance_metrics.json).

Nguồn tải cố định theo manifest. Kiểm tra dung lượng, độ dài và SHA-256 trước khi công bố. Tệp tải lỗi tách ở tên tạm. Nguồn có sẵn nhưng sai nội dung chặn xử lý và được giữ nguyên để kiểm tra. Không ghi đè tệp sai. Thư mục đã xác minh còn nguyên sau thử gián đoạn.

## Phạm vi của từng giới hạn

- `project-datasets.json` là cấu hình chung được kế thừa từ #18. Nhánh này bổ sung mức bảo lưu đo được và khóa tác vụ ghi trên cả vùng dữ liệu và nghiên cứu Inventory.
- Ngưỡng 12.000.000.000 byte trong `packages/physicalai_source`, `packages/physicalai_detection` và `configs/evaluation/physicalai-detection-1.0.0.json` thuộc trình xử lý PhysicalAI trên nhánh. Trên checkout gốc Windows, `configs/storage/physicalai-budget.json` quy định mức tổng riêng 40.000.000.000 byte. Bộ đếm cũ ở lần đo đầu là 37.200.907.164 byte. Các phép đo này chồng lấn với phần đã bảo lưu. Không thay đổi chúng và không chạy lại công việc PhysicalAI.
- Hạn mức 2.000.000.000 byte trong `packages/dataset_manifest/freshretail.py` áp dụng cho vùng trung chuyển nghiên cứu tương ứng. Giữ nguyên các giới hạn nhỏ, checkpoint, Historical Batch 1 và dữ liệu có sẵn.

## Đo lại trên máy đã chuẩn bị

Chạy tại worktree. Lệnh đầu ra chỉ chứa tổng và trạng thái theo vùng, không liệt kê tên tệp. Nếu không đặt các biến tùy chọn, chỉ hai vùng Inventory được quét và mức cũ vẫn được bảo lưu. Dùng các thư mục công khai tương ứng nếu bố cục máy khác.

```powershell
$env:SMARTSTORE_STORAGE_WORKSPACE = 'D:\Đồ án liên ngành'
$env:SMARTSTORE_STORAGE_STAGING = 'D:\SmartStore_Archive\2026-12-29\staging'
$env:SMARTSTORE_STORAGE_ARTIFACTS = 'D:\SmartStore_Archive\2026-12-29\smartstore_artifact_store\v1'
$usage = npm run --silent retail:inventory:storage | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or $null -eq $usage) { throw 'Chưa đo được dung lượng' }
$usage | Select-Object timestamp, logical, allocated, prior, charged, remaining, freeOutput
$env:SMARTSTORE_INVENTORY_PRIOR_BYTES = [string]$usage.prior
```

Nếu phần cũ tăng, dùng mức cao hơn trong cùng phiên khi chạy tiếp. Lệnh nạp mặc định không quét các thư mục cũ ngoài phạm vi Inventory. Nếu phần còn lại không đủ, dừng phần tải hoặc dựng đó, giữ dữ liệu nguồn hiện có.

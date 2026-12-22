# Cấu hình được giữ lại

**Core 1.0** vẫn là mốc tham chiếu nghiên cứu trên Retail 0. Trạng thái vận hành BLOCKED. [Cấu hình](../../../configs/research/core-ai-active.json) chọn YOLOX-Tiny 640, ByteTrack và Kalman, ghép Hungarian, phục hồi theo phiên. Mã và trọng số cũ giữ nguyên. Cần checkout cục bộ đầy đủ cùng các tệp chưa theo dõi ban đầu. Commit gốc `61f7ee5` tự nó chưa đủ tái lập.

| Thành phần | Dấu SHA-256 |
|---|---|
| Vị trí, epoch 11 | `7d43c2024cd22a7b3b4ee27d798603970fdcd4ddbb086b288b7815bafce5cc79` |
| Hỗ trợ, epoch 20 | `c29e915e10765dd925a599e94ac52af6cf02415628c4c9f7583892686076dc0a` |
| Dự đoán Core | `815cad036b5cec55613ddbfc83f44729ec8f44637b1ca6915e501c80272eef49` |
| Niêm phong ID5 | `d8f2879ab750e13e4df05ac54b880c7a279286aaf65ee5bd5d18b8210d661d9b` |
| B00, B01 và B02 | `689f5bfc84c2baf073e94e2b0f87464f67897fefccbc628d8e23c64d9195f670` |

## Tái lập tại thư mục gốc SmartStore

Lệnh sau chạy lại Core từ các quan sát đã lưu, xác nhận dự đoán G04-ID5, chấm ba đối chứng mỗi đầu vào, kiểm dấu băm và tạo thư mục riêng. Dùng Python nhúng, CPU một luồng và bộ dữ liệu đã được cấp quyền. Đầu ra nằm trong thư mục gán cho `$out`. Không ghi vào đầu ra Core cũ.

```powershell
$out = ".cache/control-" + [guid]::NewGuid().ToString("N")
$parent = ".cache/g04-id5-1797873778278/verified"
$py = "./.tools/python-embed/python.exe"
& $py -X utf8 -B -m scripts.replay_research_control $out --parent $parent --retail ../MMPTRACK
if ($LASTEXITCODE) { throw 'Không khớp đối chứng' }
Get-FileHash "$out/baseline.json"
```

## Đối chứng G04

Trên Retail 1, so các phương án với chính Duel cùng nguồn đầu vào và so bổ sung với ID5 `settle_history_recover`. Đây là hai mốc nghiên cứu khác nhau. Không có kết quả nào ở đây nâng quyền chạy trên cửa hàng thật. Không suy chất lượng của Core Retail 1 từ chênh lệch đó.

## ShopMap

Giữ bản dựng Crop/VGGT-Height từ 18 ảnh thuộc sáu góc. Trạng thái `MAP_ONLY`. Bản đồ giữ tỷ lệ theo giả định chiều cao, chưa có kiểm chứng đo đạc. Các công cụ bổ sung chỉ nhận dữ liệu khi được gọi tường minh. Để quay lại đường cũ, chạy Core theo cấu hình sẵn có và bỏ qua các script nghiên cứu. Không xóa cache hoặc thay trọng số. Không cấp quyền ghép ID theo Site03.

Xem [báo cáo gốc](BASELINE_REPORT.md), [nhật ký](EXPERIMENT_LOG.md) và [trạng thái](AUTONOMOUS_STATE.json).

## Xác minh cuối

B02 trả mã 0, 105,86 giây. [Kết quả](../../../.cache/overnight-20261222-1797880874870/B02/baseline.json) trùng từng byte B00 và B01. Các lệnh này chỉ chạy lại từ dữ liệu trung gian, không đo thông lượng từ video. Bản đầy đủ cần giữ các cấu hình, mã cục bộ và hai trọng số đã nêu. Không dùng nhánh Git đơn lẻ để thay thế các tệp đó.

Nhánh ngoại tuyến T50 dùng cùng dữ liệu phát triển, tắt mặc định. Giữ Core 1.0 vì IDTP của T50 không tăng so với ID5 gap trên Retail 1, số mốc thiếu tăng ở pha đầu và lợi ích về số lần đổi chỉ tập trung ở một quỹ đạo. Không sửa bộ phát hiện, trọng số, mô hình gốc hoặc gán liên phiên.

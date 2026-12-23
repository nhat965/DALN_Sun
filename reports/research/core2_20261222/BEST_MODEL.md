# Phiên bản đang giữ và cách chạy lại

**Core 1.0 vẫn là phiên bản chính được chủ dự án chọn.** Tệp [core-ai-active.json](../../../configs/research/core-ai-active.json) khai báo trạng thái research, bản recovered, YOLOX-Tiny 640, ByteTrack. Tên Production Champion chỉ vai trò trong quy trình so sánh. Không có hành động phát hành lên dịch vụ hoặc chứng nhận thành phẩm trong lượt kiểm này.

| Vai trò | Lựa chọn | Lý do |
|---|---|---|
| Cấu hình chính | Core 1.0 | Giữ nguyên cấu hình, mã và trọng số gốc, phát lại trùng băm |
| Research Champion | Chưa có | 193 ứng viên Q13 không đạt toàn bộ tiêu chí. Không nhánh đa camera chính nào trong EXT vượt đầy đủ điều kiện |
| Đối chứng ngoài miền | G04 Duel | Đầu vào giống ứng viên trong từng phép đo. G04 và Duel cho kết quả trùng nhau tại các lần chuyển miền |
| Trực tuyến | K01R control, K20 joint_live | Chỉ dùng dữ liệu đã đến. K20 kiểm hai bộ hệ số đã khóa |
| Ngoại tuyến | K07 peer_split, K14R stable, K19 handover | Tiếp tục là các nhánh nghiên cứu. Không cấp mã trực tiếp trong Studio |

## Kiểm tra Core 1.0

Từ thư mục gốc dự án trên Windows, với đúng dữ liệu và môi trường có sẵn, dùng lệnh dưới đây. Hai lệnh là hai cách gọi cùng một trình phát lại. Tệp đầu ra hiện có phải giống từng byte, chương trình từ chối khi lệch.

```powershell
npm run core:replay
# Hoặc chạy trực tiếp như QA-EXT-PRODUCTION
& .tools/python-embed/python.exe -X utf8 -B -u -m scripts.core_ai_replay
```

Đã chạy lệnh Python, mã thoát 0, 1.218 mốc và 8.475 quan sát. Bộ chạy tắt quyền truy cập GT trong phát lại. Số quan sát không phải số khách. Đầu ra dự đoán và biên nhận trùng băm trước và sau. Không dùng kết quả phát lại này để suy ra điểm của Core 1.0 trên WILDTRACK hay CITIC.

| Tệp | SHA-256 |
|---|---|
| Cấu hình đang chọn | `dd102f62f47dadd2d6a11d908c6b52a8151e00ccd3ffaae8388e1257937fe49e` |
| retail640-residual/best.pt, epoch 11 | `7d43c2024cd22a7b3b4ee27d798603970fdcd4ddbb086b288b7815bafce5cc79` |
| retail640-support-ft/full-best.pt, epoch 20 | `c29e915e10765dd925a599e94ac52af6cf02415628c4c9f7583892686076dc0a` |
| smartstore-core-1.0/predictions.json | `815cad036b5cec55613ddbfc83f44729ec8f44637b1ca6915e501c80272eef49` |
| smartstore-core-1.0/receipt.json | `2cf6bdf9d41af319918125a303af6c41e03d4aa5f272a8359d7635a94a8833d1` |

Bốn tệp sau cấu hình nằm trong `reports/generated` tại máy. [Hướng dẫn lặp kết quả EXT và kiểm thử](EXPERIMENT_LOG.md). [Bảng so sánh](FINAL_REPORT.md). [Điều kiện từ chối](FAILED_EXPERIMENTS.md).

## Dừng thử nghiệm hoặc quay về đường chuẩn

Các chương trình EXT chạy riêng và chỉ tạo kết quả ở thư mục mới trong bộ nhớ tạm. Dừng tiến trình thử nghiệm, khởi động lại trình chuẩn nếu cần. Không đổi tệp chọn mô hình, không nạp trọng số của bộ khác và không đặt lại cây Git. Khi kiểm tra một phiên khác, tạo phạm vi cửa hàng, phiên, camera, hệ trục và hiệu chuẩn riêng. Site03 chỉ xem bản đồ.

## Quyết định chốt ngày 23/12/2026

Sau D14–28, Core 1.0 vẫn là lựa chọn chính, chưa đề cử phiên bản nghiên cứu. Phát lại QA-1800-PRODUCTION thành công. K19 đạt 72,87% Spatial IDF1 với 141 đổi trên Retail 1 nhưng còn 40,77% với 1.016 đổi trên WILDTRACK. K14R cũng chưa đạt. Các phép thay điểm chiếu bằng nhãn chỉ dùng tìm nguyên nhân. Không chuyển điều kiện đó vào suy luận. Không cần khôi phục trọng số do không thay cấu hình hay checkpoint. Xem [bảng kiểm](EXTERNAL_STRESS_RESULTS.md) và [báo cáo tổng kết](FINAL_REPORT.md).

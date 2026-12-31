# P3 · Kiểm tra metadata bàn giao trước khi xét dữ liệu vận hành

**BLOCKED_PREFLIGHT.** Cửa hàng chỉ có thể đối chiếu rủi ro thiếu hàng với một vùng kệ sau khi kiểm tra được quyền, nguồn, đồng hồ và vùng cùng phạm vi. Không có bàn giao nào được mở trong lần này.

## Hợp đồng

Nhánh `feature/handoff-metadata-preflight` từ `49b73c7eb9edbc2f922743d20e460c6b999570d9` thêm `inspectPilotPreflight(manifest, review)` ở `packages/retail_dashboard/pilot_preflight.mjs`. Đây là validator trong facade hiện có. Hàm gọi lại `inspectPilotHandoff` để kiểm tra metadata cũ. Không có endpoint tiếp nhận, adapter dữ liệu, thao tác ghi, fallback sang fixture hay thay đổi API dashboard.

- `schemas/pilot-handoff-metadata-1.0.0.schema.json` định nghĩa bản kê phục vụ review. Mỗi nguồn chỉ có mô tả bằng chứng, ID kỹ thuật, SHA-256 và phạm vi. Không truyền bản ghi kinh doanh, nội dung tự do hoặc thông tin nhận dạng. Thuộc tính ngoài schema bị từ chối. Không dùng bản kê này thay hồ sơ gốc của owner.
- `review` do bên gọi đáng tin cậy cung cấp riêng, gồm `root`, `asOf` UTC và `approval` theo `$defs/ownerApproval`. Không tự suy ra approval từ manifest hay biến môi trường. Dùng đường dẫn tuyệt đối dạng native trùng với `approvedRoot`, nằm ngoài checkout và không chứa checkout. Khoảng hiệu lực là `[validFrom, retainUntil)`.
- `manifestSha256` là SHA-256 của JSON UTF-8 gọn theo `JSON.stringify`, sắp xếp khóa của từng object theo thứ tự mặc định JavaScript, giữ nguyên thứ tự mảng, không thêm LF. Đây là ràng buộc nội dung metadata. Tệp chứng cứ, chữ ký và nguồn cấp quyền vẫn cần xác minh độc lập.
- Đối chiếu tổ chức, cửa hàng, tầng, phiên bản layout và geometry, hệ tọa độ, clock, cửa sổ, calibration từng camera và danh sách vùng được phép. Đối chiếu digest biên nhận khử định danh với tài liệu privacy đã duyệt. Phải khai báo bằng chứng đo lệch đồng hồ. Từ chối khai báo đầu ra mô hình hoặc tham chiếu tái sử dụng nguồn làm chứng cứ độc lập.
- Phản hồi chỉ có trạng thái và mã lỗi. `BLOCKED` khi có thiếu sót. Kể cả bộ mô tả tương thích cũng chỉ được `EVIDENCE_REVIEW_REQUIRED`, luôn `materialized=false`, `physicalSynchronization=UNVERIFIED`, `physicalAccuracy=NOT_EVALUATED`. Kiểm tra cú pháp đường dẫn không thể xác nhận liên kết, alias, quyền truy cập, file tồn tại hay tính hợp lệ của dữ liệu. Những kiểm tra đó thuộc bước bàn giao sau khi được cấp quyền.

## Tái lập

Chạy từ gốc của checkout độc lập với Node 24.16.0. Tất cả đầu vào kiểm thử là mô tả tổng hợp trong bộ nhớ, kể cả giá trị literal của hợp đồng pilot. Không tạo gói bàn giao.

| Lệnh | Kết quả Windows |
| --- | --- |
| `npm ci` | exit 0 |
| `node --test tests/retail_handoff_metadata.test.mjs` | 6/6 |
| `node --permission --allow-fs-read="$PWD" --test-isolation=none --test tests/retail_handoff_metadata.test.mjs` | 6/6 cùng bộ test, chỉ cấp quyền đọc checkout |
| `node --test tests/retail_modern_data.test.mjs` | 2/2 trước và sau, gồm 10 digest phản hồi |
| `npm run test:contracts` | 19/19 |
| `npm run validate:manifests` | exit 0, 18 cảnh báo có trước |
| `node --check` trên validator và test | exit 0 |

Đã thử thiếu từng bằng chứng, sai digest, hết quyền, lịch không hợp lệ, root mơ hồ, thay đổi scope, thiếu phiên bản, mapping ngoài vùng, trùng chứng cứ, thêm field ngoài schema và che thông tin trong lỗi. Kiểm tra lại trạng thái mặc định bằng `node --input-type=module -e "import {inspectPilotPreflight} from './packages/retail_dashboard/pilot_preflight.mjs'; console.log(inspectPilotPreflight())"`.

Biên nhận cùng danh sách SHA-256 theo Git blob nằm ở `reports/continuous/runs/09-HANDOFF-METADATA-PREFLIGHT.json`. Bản kê nguồn và biên nhận pilot thật chưa được cấp. Không đọc row, không tạo nhãn hoặc thay đổi release. Real replay NOT_RUN, ground truth BLOCKED và business impact CANDIDATE_OR_BLOCKED.

**Rollback** · Đóng draft hoặc revert riêng commit P3 qua review, giữ biên nhận trong lịch sử. Không cần di chuyển dữ liệu hay đổi API.

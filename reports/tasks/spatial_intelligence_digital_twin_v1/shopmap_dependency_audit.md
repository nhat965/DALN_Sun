# P0 · Khả năng tái lập ShopMap

Nền `5dd5dd67e99b3c2b7b5f3d8f8b0625310d9c1af0` của PR 19 thiếu 5 mô-đun và bộ thử hợp đồng được nêu trong yêu cầu. Còn thiếu `viewer.mjs` và `scripts/shopmap.mjs` mà Core2 gọi. Ba bộ thử đã công bố dừng ngay lúc import với `ERR_MODULE_NOT_FOUND`.

## Nguồn

Đã kiểm tra remote, các worktree, trạng thái từng đường dẫn, `git log --all -- <paths>` và phụ thuộc trong packages, scripts, frontend, tests. Không thấy bản commit nào của 8 tệp trên các ref đã tải. Checkout chính tại 49b73c7 có cả 8 tệp chưa theo dõi. Manifest staging RC `smartstore-rc-20261230124219146/official/staging-manifest.json` ghi UNTRACKED_OVERLAY và EPHEMERAL_SOURCE cho phần nguồn địa phương. Có dấu vết dùng bản địa phương khi thử trên Windows. Không suy ra tác giả hay quyền phát hành từ trạng thái này.

Cả 8 tệp trong thay đổi này đều là **triển khai tương thích viết mới** từ đặc tả, các caller, kiểm thử công khai và hành vi của ví dụ tổng hợp. Không chép tệp chưa công bố hoặc thay đổi kết quả mong đợi cũ. Chưa kiểm chứng tương thích mọi gói lịch sử. Không cần mã mô hình hoặc trọng số để đọc scene.

## Quan hệ phụ thuộc

| Thành phần | Phụ thuộc trực tiếp và vai trò |
|---|---|
| geometry | Thuần JS. K, E, tâm camera, ma trận sàn hai chiều, chiếu XYZ, giao đa giác lồi |
| index | geometry và WebCrypto. Đọc scene v1, kiểm nguồn, băm văn bản và calibration, sinh StoreGeometry và scope |
| spatial | index và geometry. Kiểm ngân sách, phiên, đồng hồ, nguồn, đường đi và che khuất mẫu tổng hợp |
| mot | spatial, index, geometry và global_trajectory_fusion/core. Chỉ chiếu nhóm đã có quan hệ MATCHED/MERGED trong phiên tổng hợp |
| example, viewer | index, geometry và spatial. Mẫu M05/M07 trong bộ nhớ và đọc gói, tính lại chẩn đoán |
| vertical_visibility, vertical_observer | geometry, index, spatial. Kiểm cột đứng và tích phân phần nhìn thấy |
| source_review | index, geometry. Đối chiếu tệp M08 theo pin độc lập |
| scripts/shopmap.mjs | index, spatial. CLI JSON cho scripts/core2/shopmap.py |
| scripts/core2/map_session.mjs | index, geometry, spatial, mot, viewer. Phiên thử đã liên kết sẵn |
| scripts/shopmap_vertical_audit.mjs | index và spatial. So sánh chẩn đoán chân với cột đứng |
| contracts/spatial_inventory.mjs | Adapter hình dạng dữ liệu. Quyền gắn tồn kho được kiểm tra riêng |

Hệ trục thuận X phải, Y ra sau, Z lên, sàn Z=0. Pixel gốc trên trái, u sang phải và v xuống. `E = [R | -RC]` đổi world sang optical. H chỉ dùng cho sàn đã chỉnh méo. glTF dùng (X,Z,-Y). Đơn vị m theo schema cũ là đơn vị danh định. Bản dựng chỉ MAP_ONLY, không xác nhận tỷ lệ, biên vật lý, lối đi hoặc đồng bộ. Lệnh `node scripts/shopmap.mjs <store> <scene.json>` mặc định chỉ xem. Chế độ phiên cần `--synthetic`, scene khai báo tổng hợp và scope trùng khớp.

## Xác minh

Chạy `node --test tests/shopmap.test.mjs` trước ba tệp `tests/shopmap_{source_review,vertical,vertical_observer}.test.mjs` với Node 24. Số liệu tích hợp ở test_evidence.json. Độc lập đối chiếu giao hình chiếu, sai khác độ cao, 230.400 tia mẫu, biên khép kín và metadata sai ở từng cấp. Hai scene Site03 có thể đọc trong phạm vi xem. Tệp dữ liệu, nguồn dựng ngoài và đường dẫn owner không nằm trong cây Git.

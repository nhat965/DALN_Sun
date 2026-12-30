# P4 · Vị trí của công việc kiểm tra kệ trong mô phỏng

**SIMULATION_ONLY · bản cục bộ phụ thuộc PR #8.** Nhánh `feature/operational-zone-evidence` kế thừa `1c6020a07baf4c0028960ec4288333152928edcd`. Product base được duyệt là `49b73c7eb9edbc2f922743d20e460c6b999570d9`. Khi `integration-product` chưa có #8, không đẩy hoặc mở PR chứa luôn 9 file promotion. Không thay đổi nhánh promotion.

## Thay đổi

Cả alert và work item trước đây nhận `zoneId=null` do đọc trường không có trong catalog. `summarizeCompatibleCommerce` đối chiếu placement của fixture cùng cửa hàng, tầng, layout, đồng hồ và thời hạn. `buildSyntheticStoreProjection` kiểm tra đa giác và cung cấp tham chiếu hiệu chuẩn. Không thay đổi layout, tham số camera hay kịch bản `inventory-policy-v1`.

Snapshot chứa vùng của sản phẩm đang được đề xuất xem xét, phiên bản mặt bằng, frame cục bộ, phiên và các tham chiếu hiệu chuẩn tổng hợp. Nguồn replay chỉ tới hàm thực tế của facade. Bản sao mô phỏng giữ tọa độ riêng. Digest của vùng đi vào input và ID snapshot. Chuỗi quyết định, cảnh báo và công việc dùng cùng vị trí. Dashboard từ chối zone lệch nhau hoặc cờ xác minh vật lý. Vùng trên revision này là **Hàng nổi bật**. Vị trí này chỉ là vị trí của đối tượng được chọn bởi logic ứng viên ở #8. Việc chọn mục khi thiếu ngưỡng và cách xử lý stale/conflict cần P5 xem lại.

## Bằng chứng

- `npm ci` ở root và `npm --prefix frontend ci` trả 0. `node --test tests/retail_operational_zone.test.mjs` đạt 5/5. Thử sai store, session, object, zone, calibration, quyền xác minh, thay đổi geometry và nguồn thiếu.
- `npm run test:operational-vertical-slice` đạt 7/7. `npm run test:contracts` đạt 19/19. `npm run validate:manifests` trả 0 với 18 cảnh báo cũ. Node syntax cho runtime và test đạt. `node --test frontend/tests/api.test.mjs` đạt 4/4.
- `npm run frontend:build` đạt với cảnh báo chú thích Zod và chunk lớn. Chrome qua Playwright kiểm tra HTTP 200, SIMULATION_ONLY, tên vùng, chiều rộng 390 px và trường hợp thay zone trong phản hồi. Khi đó trang ẩn vị trí sai.
- Replay hai lượt cùng SHA-256 `273a0e1117e62622130b7628f7af5bfbeda8b09ea714717387ee02d699b5aea7`. Observed trước và sau `fb100a5844524b341ca4d431d3a8e88d64fdd248e7ffa45a730ea5b92ee6bd29`. Bản simulated `ad9f0024436e405e2538456e3fe50113324f90b944925e363316ecdb2ae5b659`. Biên nhận mới `reports/continuous/runs/09-OPERATIONAL-ZONE-EVIDENCE.json` gắn với delta P4. Không thay thế receipt của revision cũ.

## Giới hạn và rollback

Đây là kiểm chứng đường đi của **zone geometry có sẵn**. Checkout product thiếu importer, schema và fixture ShopMap chuẩn của checkout nghiên cứu. Không nhập nguồn untracked, không gán phiên ShopMap khác cho cửa hàng mô phỏng. `node --test tests/shopmap.test.mjs` đạt 10/10 trong checkout nghiên cứu riêng, chỉ là diagnostic tổng hợp. Không có bằng chứng từ ShopMap thực, không phát hành phép đo vật lý.

Không có handoff, raw media, POS hoặc tồn kho thật. Real replay NOT_RUN, ground truth BLOCKED và business impact CANDIDATE_OR_BLOCKED. Hoàn tác riêng patch P4 từ commit con về parent đã ghim qua review. Không sửa #8.

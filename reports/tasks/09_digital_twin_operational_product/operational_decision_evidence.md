# P5 · Căn cứ cho việc kiểm tra kệ và điều kiện giữ công việc

**SIMULATION_ONLY · bản cục bộ phụ thuộc P4 và PR #8.** Nhánh `feature/operational-decision-evidence` có parent `26f38dc9b80d17ba14a7fd160406fb670916cddf`. Chưa mở PR vào `integration-product` vì nhánh đích thiếu các parent. PR #8, hai tệp attestation và bằng chứng trước đây giữ nguyên.

## Câu hỏi vận hành

Cần kiểm tra mặt hàng nào, tại đâu và vào thời điểm nào của mô phỏng? Trước đây, code lấy số dư đầu kỳ, dùng ngưỡng không có trong catalog và mặc định chọn SKU đầu tiên. Bản này dùng trạng thái SS-05 của `readRetailSales` tại thời điểm chốt số dư. Chỉ xét hàng hết trước, tiếp theo mới đến hàng sắp hết. Trong mỗi nhóm sắp theo SKU để tái lập. Không có ứng viên thì không tạo công việc. Không đặt ngưỡng mới.

Trong fixture `inventory-policy-v1`, SKU **VN-MAT-01** ở **Hàng đặc sản** có số dư 0 tại giây 240. Bằng chứng áp dụng cho toàn kỳ [0, 240). Quyết định `INVENTORY_RISK_CANDIDATE` vẫn là `CANDIDATE`. Alert và công việc thuộc cùng snapshot và vùng `product-low`. Hạn xử lý kế thừa 900 giây của hợp đồng mô phỏng. Chưa xác minh hàng thật trên kệ, doanh thu, tác động hoặc quan hệ nhân quả. Mô phỏng chính sách sử dụng lịch giả định riêng.

## Bảo vệ bằng chứng

- Input ghi nhận digest số dư, vùng và giả định chính sách. Khi replay, pin sai bị từ chối. Tham chiếu trỏ tới frame số dư tại giây 240. Không dùng khung hành trình để suy ra tồn.
- Khi thiếu nguồn trả BLOCKED với state rỗng. Stale hoặc conflict giữ `HOLD_FOR_REVIEW`, mức `blocked` xuyên suốt, không đề xuất so sánh chính sách và không tự đóng việc. Nguồn xung đột được ưu tiên hiển thị khi đồng thời stale.
- Một lượt dựng chỉ ghi NOT_RUN cho replay. Server tự chạy hai lần và so toàn bộ kết quả. Dashboard từ chối bản thiếu khóa liên kết, thiếu state, sai checksum lặp, thăng hạng evidence hoặc sai zone. Hàm lập receipt đối chiếu lại kết quả đã cung cấp với fixture và bỏ danh sách file hardening gán sẵn. Khi đầu vào chỉ có một lượt dựng, hàm tự chạy hai lượt để xác nhận.
- Test vùng của P4 được cập nhật để yêu cầu placement phủ trọn [0, 240) và snapshot ghi đúng mốc chốt 240. Điều kiện cũ kiểm tra vị trí tại giây 239. Không sửa test gốc của PR #8. Một lỗi tương thích của hàm lập receipt trong quá trình sửa đã được xử lý trong runtime.

## Kiểm tra tại checkout độc lập

Hai lệnh `npm ci` và `npm --prefix frontend ci` trả 0. Dùng Node 24.16.0. Không chạy full regression ngoài phạm vi.

| Kiểm tra | Kết quả |
| --- | --- |
| `node --test tests/retail_operational_decision_evidence.test.mjs` | 6/6 |
| `node --test tests/retail_operational_zone.test.mjs tests/ss05_retail.test.mjs` | 5/5 + 7/7 |
| `npm run test:operational-vertical-slice` | 7/7 |
| `npm run test:contracts` | 19/19 |
| `npm run validate:manifests` | exit 0, 18 cảnh báo cũ |
| `npm run frontend:build` | exit 0, cảnh báo Zod và chunk |
| `node --test frontend/tests/api.test.mjs` | 4/4 |
| HTTP qua server hiện hành | `/retail/operational-vertical-slice.json` và alias `/product/` trả 200, `/research/shelf.json` trả 404 |
| Chrome, Playwright CLI | Desktop và chiều rộng 390 px. Bảy trường hợp thay phản hồi gồm stale, conflict, nguồn thiếu, sai vùng, sai digest, evidence vượt mức và thiếu snapshot |
| Node syntax và Git whitespace | PASS |

## Đối chiếu và hoàn tác

Biên nhận `reports/continuous/runs/09-OPERATIONAL-DECISION-EVIDENCE.json` gắn source, test và báo cáo với SHA-256 của Git blob. Replay `6525ddd0a51a8b1faa393d3306113946f8f56428fb8e8f41c71133791c5fb78a`. Observed trước và sau `f52daad9133051893bc571a8c568bc742e7eb3d07f960a3665ccd653697a9eb2`. Simulated `44b713af44c017039f908bd9c7dbef85dfe85552e7119661800b41f1b80026cc`. Chỉ áp dụng cho revision này.

Đóng draft nếu đã mở hoặc revert riêng commit P5 qua review về parent P4. Không sửa dữ liệu, geometry, hiệu chuẩn, hạn mức, evaluator hay release gate. Không có POS hoặc inventory thật. Real replay NOT_RUN, ground truth BLOCKED, business impact CANDIDATE_OR_BLOCKED.

# RA-08 — Trải nghiệm sản phẩm và demo

Tài liệu `synthetic`. RA-08 từ baseline `a3660b8` hoàn thiện luồng sản phẩm trong ứng dụng canonical. Overview Research dùng chung selection mẫu/model với RetailAction, hiển thị video và tiến độ review đúng scope. Review có lịch sử đầy đủ, xác minh digest/lineage và giữ bản nháp sau xung đột tới khi người xem xác nhận. Giải thích scenario dùng kết quả đã tính, tách số bắt đầu/hoàn tất/đang phục vụ/đang chờ. Wire `1.0.0`, công thức kinh doanh và model mặc định giữ nguyên.

Lead đã thao tác thực tế trên IAB desktop và mobile 390×844: hai video, review UNCERTAIN có note demo, lịch sử hai version, restart persistence, analytics, sales/forecast, what-if, Setup và Pilot readiness. Harness lỗi riêng kiểm 503, ngắt socket, loading 750 ms và 409 rồi đã đóng. Không có browser provider thứ hai, cross-browser NOT_RUN.

22/22 frontend và 14/14 Node mục tiêu đạt; build đạt với các cảnh báo bundle/Zod còn giữ. Bảy historical seal/2.276 mục và bốn product payload được bảo toàn. Chín path ACL vẫn từ chối operator, `USER_ACTION_PENDING`; RA-08 full 603 NOT_RUN. 558/603 thuộc lần chạy lịch sử RA-06.

Số đo local: một startup mới khoảng 3,21 giây; browser n=1 route 438 ms, chọn mẫu tới heading 76 ms, hai video ready 678 ms, lưu review 451 ms, có overhead automation/cache. HTTP checkout median 0,841 ms sau warm-up, n=5. Timing scenario CUA bị loại do selector cũ; không phải SLA hoặc bằng chứng scalability.

Scientific/engineering PARTIAL; product/demo PASS_WITH_WARNINGS; production NOT_READY. Không training, benchmark AI, weights/dataset mới, mở sealed test hoặc adapter MMPTRACK. RA-02 mặc định; RA-03/04/05 opt-in. Không ghép RetailAction với POS/geometry/identity giả.

```powershell
Set-Location -LiteralPath 'D:\Đồ án liên ngành'
npm --prefix frontend test
npm --prefix frontend run build
$env:SMARTSTORE_USE_PROJECT_TOOLS = '1'
$env:SMARTSTORE_PYTHON = Join-Path (Get-Location).Path '.tools/python-embed/python.exe'
$env:SMARTSTORE_FFMPEG_DIR = Join-Path (Get-Location).Path '.tools/ffmpeg/bin'
$env:SMARTSTORE_FRONTEND_PORT = '18787'
npm run product:start
```

Kiểm instance đang dùng cổng trước khi mở thêm. URL demo: http://127.0.0.1:18787/app/?source=RESEARCH#overview. Report root được ignore: `reports/generated/ra-08-product-experience/`, gồm executive report trả lời 23 câu, 15 gate, capability matrix, ảnh trước/sau, runbook, receipts và seal. Commit cục bộ; không push hoặc merge.

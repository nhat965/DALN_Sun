# SmartStore R0 · Algorithm decision record

## Lát cắt được chọn

Ưu tiên giữ chiều sâu của pipeline Camera → Detection → Local Tracking → Spatial Localization → Association → Fusion → Behavior → Digital Twin → Decision. Ở R0, lateral slice dùng dữ liệu đã lưu thay cho việc chạy lại pipeline. Site03 cho bản đồ kiểm tra tọa độ `dataset_world`, hai camera sensor0, timeline frame–PTS và các đoạn vệt có nguồn. BD-02/BD-03 cung cấp trải nghiệm zone, checkout, commerce trên fixture riêng. Scene041 tiếp tục lưu scientific evidence cho detection. [Registry](SMARTSTORE_RESEARCH_REGISTRY.md) · [Chọn nguồn](DATASET_SELECTION_MATRIX.md)

| Quyết định | Phương pháp và bằng chứng | Điều kiện mở bước tiếp theo |
|---|---|---|
| Dùng Perceive P0/P1/P2 | Giữ phép chiếu ground-contact của P0-09/P1-06, association P1-08 và late fusion P2-03. Site03 đã lưu 188 vị trí hợp lệ single-source, hai ứng viên ambiguous, zero accepted cross-camera link. Dùng các đoạn vệt riêng, trạng thái missing và giá trị tọa độ gốc. | Muốn báo continuity hoặc sai số chiếu cần GT độc lập, cùng scene/scope, visibility và timestamp gate. |
| Giữ baseline tracking và abstention | YOLOX-Tiny → ByteTrack giữ nguyên pin. Hard gates về site, binding frame, thời gian, hình học và motion trước matching. Appearance OSNet chỉ là evidence phụ trong phiên và không bao giờ vào UI. | Thử ablation geometry/time rồi motion, cuối cùng appearance theo phê duyệt. Dùng threshold từ development scope, báo ambiguous/abstention và matching error trên test độc lập. Xét ReST/OCMCTrack nếu lỗi định lượng, compute và licensing cho phép. |
| Replay spatial-first ít phụ thuộc | SVG top-down và góc nghiêng 2.5D từ chính tọa độ sàn đã xác minh. Dùng hai JPEG đã allowlist/kiểm chứng từ P2-05. Cùng khe frame–PTS danh định để seek, chọn camera hoặc quỹ đạo và đọc physical sync `UNVERIFIED`. | Three.js/local STL/glTF cần CAD đúng site, scale, axes, camera transforms, pin license và đo hiệu năng. Vẽ FOV chỉ sau kiểm định intrinsics, clipping và projective correspondence. |
| Bản đồ thời gian theo camera | Dồn khoảng quan sát liên tiếp vào ô metre từ PTS. Đơn vị track-giây, không nội suy điểm giữa. Nhiều camera xem riêng, giữ gaps và uncertainty. P2-04 giữ authority về zone/dwell/transition khi có zone cùng site. | Ground truth được phân lớp cho crossings và dwell. Ước lượng sai số theo phiên, báo exposure và censoring. KDE cần bandwidth theo mét, chuẩn hóa exposure và chứng minh lợi ích so với ô đều. |
| Mining sau khi đủ hành trình | Dùng zone sequence + baseline transition frequency. Chỉ thử DTW/k-medoids khi chuỗi nhiều phiên đủ liên tục và có normalization theo thời gian. DBSCAN chỉ thử khi cấu trúc mật độ và noise ổn định. | Tách train/development/test theo session/site. Đóng băng inclusion, overlap, boundary, các cặp liên tục và unknown trước khi xem test. So với most-frequent global/outgoing, báo top-1, macro-F1, support, coverage/abstention. Với clustering, đo ổn định qua seed và session resampling, giải thích mô típ, không gán intent. |
| Interaction và queue scope riêng | RetailAction cung cấp `take`, `put`, `touch` theo điểm và đoạn thời gian, đủ để thiết kế baseline association tay–vật thể. Queue occupancy chỉ đo theo vùng đủ coverage. BD-02/03 giữ ngữ nghĩa giả lập hiện có. | Cần nhãn thời gian và điểm độc lập, báo macro và theo lớp precision/recall/F1 trước mất cân bằng lớp Take. Chờ mốc vào hàng và bắt đầu phục vụ trước khi báo thời gian chờ. Interaction/dwell chỉ là quan sát, outcome cần chứng cứ riêng. |
| Chấm điểm đúng định dạng | Scene041 giữ AP theo annotation đã seal. HOTA/IDF1/MOTA/ID switches cần GT image với correspondence và ignore. Global association cần ID liên camera có cửa sổ thực và thống kê trạng thái ambiguous. Position MAE/RMSE cần điểm cùng hệ tọa độ và thời gian. KPI ra/vào, occupancy, dwell, transitions cần nhãn sự kiện độc lập, coverage và denominator. Forecast dùng MAE theo holdout, MASE/RMSSE chỉ khi denominator hợp lệ. | Verify evaluator độc lập hoặc TrackEval khi định dạng tương thích. Freeze inputs, metric adapter và acceptance population. Trạng thái `NOT_EVALUATED` khi thiếu nhãn hoặc exposure. Không tái chấm Site03 hay Scene041 trong R0. |

## Kế hoạch tài nguyên

Kiểm tra máy hiện tại bằng Node và `nvidia-smi`. Ryzen 5 6600H, 12 luồng, RAM 16.312.721.408 B với 2.677.329.920 B trống ở lần chụp, SSD D: trống 50.181.103.616 B, RTX 3050 Laptop GPU 4.096 MiB với 3.876 MiB trống và driver 537.70. GPU được nhận diện, chưa xác minh CUDA hoặc runtime mô hình. Node hiện tại `v24.16.0`. Dùng cửa sổ 100 frame, hai camera và ảnh JPEG đã tạo, giữ một worker nặng tại một thời điểm. Viewer chạy CPU/browser và tải từng frame từ tuyến cố định. Không cài renderer hoặc graph stack mới cho lát cắt này.

Ngay cả khi disk còn trống, scene074 chỉ đề xuất 571.547.070 B cho tám file đã liệt kê. Nếu được duyệt, dùng staging riêng và chọn cửa sổ ≤300 frame/camera. Không giữ toàn bộ frame RGB đã decode trong RAM. Ghi byte/RSS/wall time, cảnh báo hoặc từ chối nếu preflight đụng giới hạn. Giữ nguyên budget và watchdog của Scene041. [Allowlist và điều kiện phê duyệt](DATASET_SELECTION_MATRIX.md)

## Phụ thuộc và trạng thái

| Mốc | Trạng thái và điều kiện |
|---|---|
| M0 / R0 | Chọn portfolio, đối chiếu metadata và mở lát cắt Site03 sử dụng tài sản đã accept. |
| M1 | Site03 cho bản đồ tọa độ và camera poses. Retail CAD và Scene074 calibrated adapter đợi xác minh tài sản mới. |
| M2 | Phát lại trajectory đã accept để kiểm tra continuity. Tạo hoặc chấm global track mới cần dữ liệu và authorization. |
| M3 | Viewer 2D/2.5D model-free trên Site03. CAD/3D photorealistic và physical sync là các gate độc lập. |
| M4 | Heatmap có scope và behavior fixture có sẵn. Real zone, queue, interaction và clustering chờ nhãn, geometry hoặc cỡ mẫu đúng. |
| M5 | Liên kết đến BD-02/03 với chế độ riêng. Chờ retail authorization và khóa tổng hợp trước khi join POS thật. |
| M6 | Kiểm tra UI, fixtures, data-mode separation, bảo mật và integrity. Scientific results chỉ dùng đúng nguồn đã có. |

## Mở lát cắt Site03

```powershell
node packages/retail_dashboard/server.mjs --spatial
```

Mở `http://127.0.0.1:18767/twin/`. `/twin/site03.json` phiên bản 1 phục vụ phạm vi `REAL_RETAIL_RESEARCH` đã xác nhận. Nguồn đầu vào gồm scene calibration, frame-accounting có PTS và projection artifacts của P2-05. JPEG chỉ đi qua allowlist cũ. Nếu thiếu cạnh bằng chứng này, endpoint trả `UNAVAILABLE` và website sản phẩm vẫn mở được từ fixture.

Hai camera và lưới tọa độ theo cùng frame và PTS đã lưu. Các ID ngắn T01–T07 chỉ là nhãn quỹ đạo trong lát cắt. Quỹ đạo chưa xác minh nối liên camera, với 0 liên kết được chấp nhận và 2 ứng viên ambiguous. Với camera `C0001056_v2` ở frame 95, có hộp camera nguồn cho T07 trong khi vị trí world bị thiếu. Hai modality vẫn hiển thị đúng trạng thái riêng. Mặt bằng dùng extent tọa độ chứ chưa có mô hình công trình. Giá trị `UNKNOWN` không cho phép vẽ vòng bất định số. Heatmap cộng các khoảng PTS liên tiếp trong đoạn cùng camera, cùng segment và có vị trí gốc hai đầu. Phép cộng ở ô chứa điểm đầu bảo toàn 80/15 và 101/15 track-giây theo camera. Hai kết quả này chưa đo occupancy cửa hàng hoặc số khách duy nhất.

Quay về đường dẫn sản phẩm để mở Heatmap, Journey, Zones, Commerce và Inventory mô phỏng. Replay lịch sử vẫn cung cấp Ground Truth trong chế độ riêng. Điều kiện cho một Digital Twin cửa hàng thực là một nguồn có bản đồ cùng scene, calibration qua đối chứng và nhãn vận hành. [Portfolio dữ liệu](DATASET_SELECTION_MATRIX.md)

## Nghiệm thu và tái lập

```powershell
$env:SMARTSTORE_FORBID_MODEL_INFERENCE = '1'
$env:SMARTSTORE_RETAIL_EVIDENCE = '1'
node --test tests/retail_spatial_twin.test.mjs tests/retail_dashboard.test.mjs tests/retail_simulation.test.mjs tests/retail_commerce.test.mjs
```

Với Chrome và `SMARTSTORE_REPLAY_PLAYWRIGHT` trỏ tới module Playwright cục bộ, chạy `node --test --test-concurrency=1 tests/retail_spatial_browser.test.mjs tests/retail_product_browser.test.mjs tests/retail_commerce_browser.test.mjs`. Tập browser kiểm tra camera, phím xoay, seek, play, mobile overflow, vùng dữ liệu riêng và đường dẫn quay lại sản phẩm. Khi thiếu evidence local, chạy tập Node mà không đặt `SMARTSTORE_RETAIL_EVIDENCE=1` để kiểm tra trạng thái không có dữ liệu.

Chrome desktop và mobile giả lập đã nghiệm thu lát cắt hai camera. Hai mẫu phát khoảng 1,23–1,26 giây cho 12,99 và 12,66 lần tiến cursor mỗi giây. Thời gian tác vụ renderer của Chrome trong mẫu là 0,106 s desktop và 0,091 s mobile. JS heap đo được 3,40 MB và 4,96 MB. Node RSS của cả test và server khoảng 203 MB sau khởi động. Đây là số đo tương tác ngắn trên máy dự án. Chưa đo FPS của mọi ảnh đã vẽ, toàn bộ RSS Chrome, hoặc hiệu năng playback dài. [Đo tài nguyên Chrome](../reports/generated/smartstore-spatial-r0-acceptance-656afb72fdcc4989969ef163ff7e9ebd/final-browser/browser-resources.json)

Nghiệm thu ngày 2026-12-05 đạt `PASS_WITH_WARNINGS`. Kiểm thử tập trung 19/19, browser 10/10 và năm manifest qua semantic validation. Full model-free regression có 601 PASS, 0 FAIL, 0 SKIP, gồm security 98/98 và Replay Site03 17/17. Hai file yêu cầu inference bị chặn theo phạm vi. Kiểm tra lại 204 entry replay, pin Scene041, digest BD-02 và BD-03. Payload Site03 Spatial SHA-256 `86e726c2852c354c1c135ea18d5a4be9dbbfb4e26af3dea8973844e4063c9849`. [Tổng hợp](../reports/generated/smartstore-spatial-r0-acceptance-656afb72fdcc4989969ef163ff7e9ebd/acceptance-summary.json)

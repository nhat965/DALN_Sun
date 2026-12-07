# SS-04 · Phân tích hiện diện

Mở `/app/#behavior` trong SmartStore hoặc chọn Khách hàng rồi Phân tích hiện diện. Với Nghiên cứu, chọn HallSeg hoặc HallWide của CITIC Capture 3, sảnh HA. Chọn cửa sổ, kích thước lưới, khu vực và đoạn quỹ đạo. Nút mở Digital Twin giữ camera và mốc đầu của đoạn/cửa sổ. Có thể mở `/app/?source=RESEARCH#behavior` trực tiếp. Với Mô phỏng, chọn mặt bằng mẫu hoặc bản SS-02 mới nhất. Pilot hiển thị checklist chưa kết nối.

## Nguồn và API v1

`GET /behavior/analytics.json` yêu cầu `mode` và `source`. Research dùng `mode=RESEARCH&source=citic&camera=HallSeg` hoặc `HallWide`. Simulation dùng `mode=SIMULATION&source=r11&layout=fixture|saved`. Có thể truyền `revision=N` với `layout=saved` để xác nhận revision mới nhất. Thêm `start`, `end`, `cell` (`0.5`, `1`, `2`) hoặc `zone` để kiểm tra một mã khu vực. `zone` được trả dưới `selectedZone`. Các aggregate vẫn thuộc toàn bộ camera/window. UI chọn vùng để lọc bảng. Endpoint chỉ đọc, không cache kết quả và dùng HTTP guards hiện có. Stale revision trả `409`; input ngoài scope trả `400`; thiếu nguồn trả `503` với trạng thái `UNAVAILABLE`.

Response chứa `schemaVersion: 1`, `metricVersion: 1.0.0`, scope và provenance, cửa sổ, map, data quality, occupancy, heatmap, dwell, transitions, fragments và các khả năng nguồn. Research xác minh lại canonical CITIC view qua gate SS-03, phân tích từng camera với PTS `512*i/12800` s. Map là nguồn `real`, observations từ model và aggregates là `reconstructed`. Simulation dùng quỹ đạo seed 2026 của R11–R14, nội suy thẳng theo waypoint để lấy mẫu mỗi giây. Cả geometry, quỹ đạo và output Simulation là `synthetic`. Mã quỹ đạo luôn giới hạn trong phiên nguồn.

## Định nghĩa metric v1.0.0

| Metric | Phép tính và đơn vị | Mẫu số, thiếu dữ liệu và giới hạn |
| --- | --- | --- |
| Cửa sổ | `[start,end)` theo khung nguồn CITIC hoặc giây nguyên R11, tương ứng PTS half-open. | `end-start` mẫu dự kiến. Có tối đa `end-start-1` khoảng kề. 750 khung bao phủ 30 s, các khoảng kề từ mốc đầu đến mốc cuối tối đa 29,96 s. |
| Occupancy định vị | Một local track có point hợp lệ đóng góp 1 tại mẫu. Mốc cuối, peak và arithmetic mean theo các mẫu đồng khoảng. | Mean = tổng `track × mẫu` / số `processedFrames`. Zero có nghĩa processed sample không có vị trí hợp lệ. Mẫu thiếu hoặc chưa xử lý là null. Ví dụ `[2,1,0,null]` có mean 1, peak 2 và mẫu số 3. |
| Heatmap theo thời gian | Mỗi cặp valid kề nhau cùng segment đóng góp `Δt` vào ô chứa đầu khoảng. `track-second`, lưới gốc theo bounds, biên ngoài thuộc ô cuối. | Tổng ô bằng số `eligiblePairs × Δt`. Cặp quan sát thô mà projection reject hoặc đứt loại riêng. Thang màu chuẩn hóa tới max của cửa sổ, raw values giữ nguyên. Vùng ngoài publisher coverage có shade và clip. |
| Dwell quan sát | Chỉ cộng cặp hợp lệ liên tiếp có cùng zone. Mỗi valid point thuộc polygon đầu tiên theo thứ tự ID khi chồng lấn hoặc có biên chung. | Cặp đổi vùng hoặc không có zone ở ít nhất một đầu không cấp thời gian cho zone. Từng fragment gắn lý do biên `WINDOW`, `GAP`, `COVERAGE_OR_PROJECTION`, `TERMINATED`, `UNKNOWN` hoặc `ZONE_CHANGE`. `complete` chỉ khi cả hai biên được bracket bởi đổi polygon đã quan sát và duration dương. Mean fragment dùng riêng mẫu số đoạn duration dương. Không suy thời điểm vào/ra vật lý chính xác. |
| Chuyển vùng | Đếm thay đổi polygon giữa hai mẫu kề valid, cùng track, cùng segment, cả hai có zone. | Mẫu số là các cặp eligible có zone ở hai đầu. Cặp thiếu liên tục, thiếu vị trí và outside-zone được báo riêng. Hiện tượng dao động ranh giới chưa được xác minh là đi qua cửa hoặc chuyển phòng thực tế. |
| Đoạn hành trình | Chuỗi valid cùng track, khung kề và segment. Chiều dài Euclid của các đoạn chiếu và sequence zone gồm cả outside. | Không nối qua gap hoặc camera. Thời lượng dùng cặp kề. Các đoạn một điểm có duration 0. Chiều dài chiếu chưa xác minh độ chính xác vật lý. |
| Lượt vào, engagement, hàng chờ | Simulation giữ seeded arrivals trong cửa sổ. Hàng chờ cố định từ existing checkout compare trong fixture 0–240 s, 45 s/lượt, 1 và 2 quầy. | CITIC thiếu entrance crossing và service evidence, lượt vào trả null, queue không áp dụng. Hiện diện và ghé vùng không đo product interaction hoặc mua hàng. |

Data quality phân biệt frame đã xử lý nhưng không có detection, frame thiếu/chưa xử lý, track `OBSERVED`, `MISSING`, `TERMINATED`, và projected positions bị loại. `rawPairs` là cặp kề cùng segment có hai quan sát thô, `eligiblePairs` là phần có hai projection hợp lệ. `unknownTimelinePairs` là số khoảng thời gian trong cửa sổ chưa có track hợp lệ ở cả hai đầu, không phải số bản ghi missing. Duplicate track/frame trong scope gây lỗi, thay vì tự sửa im lặng.

## Bố trí đã lưu

Chỉ read snapshot đã qua validator SS-02 và cùng store/floor, bounds, coordinate ref, synthetic clock và fixture revision. Đổi vùng làm thay đổi membership của cùng observation. Geometry, shelf và checkout references được validator SS-02 kiểm. Route, arrivals, commerce, checkout compare và What-if vẫn dùng fixture. UI sửa cấu hình làm mất hiệu lực kết quả Simulation cũ và đọc lại từ API. Áp dụng bố trí mới để sinh chuyển động hoặc tính lại POS/checkout chưa được hỗ trợ.

```powershell
node scripts/qualify_citic_replay.mjs
npm run frontend:build
npm run product:start
```

```powershell
$env:SMARTSTORE_SS04_DATA = (Get-Location).Path
$env:SMARTSTORE_REPLAY_PLAYWRIGHT = '<đường dẫn module playwright local>'
node --test tests/ss04_behavior.test.mjs
node --test tests/ss04_behavior_browser.test.mjs
```

Chạy tại repository có dependencies, canonical CITIC bundle và hai clip SS-03 đã ghim. Cài deps bằng `npm ci` và `npm --prefix frontend ci` nếu cần. Có thể dựng clip bằng `node scripts/qualify_citic_replay.mjs --build-clips` với FFmpeg đã pin. `SMARTSTORE_SS04_CAPTURE` trỏ vào thư mục ảnh có sẵn. Browser test ghi cấu hình synthetic vào kho tạm. Dừng app bằng `Ctrl+C`.

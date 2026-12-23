# SmartStore Core 2.0 · Kiến trúc nghiên cứu

**Trạng thái** — Stage 00, chạy cục bộ, chưa phát hành. Core 1.0 vẫn vận hành. Không thay bộ phát hiện, trọng số, cấu hình dịch vụ hoặc CLI mặc định. Có ba đường chạy riêng để kiểm định nguyên nhân.

- **Retail thực địa ghi hình** đi từ dữ liệu dự đoán đã khóa. Giữ hộp detector, tay nối ByteTrack, hiệu chỉnh tọa độ và mạng support đang có. Thay cách gom nhóm, hợp nhất và quản lý mã. Phần này không ước lượng chi phí từ RGB hay xác nhận đồng bộ vật lý. Nhãn và tọa độ là reconstructed.
- **[Chuyển miền EXT](EXTERNAL_VALIDATION.md)** dùng ảnh và video thực có sẵn. [Adapter](../../../scripts/core2/transfer_engine.py) tách nguồn theo phiên và hiệu chuẩn, khóa ByteTrack, ghép sàn hoặc tọa độ ảnh theo bộ. Cùng tập nguồn đã chiếu đi qua Duel và các nhánh nghiên cứu, không gắn mạng lọc hoặc topology Retail. Dự đoán được khóa trước khi đối chiếu nhãn. Không ghép kết quả vào bản dựng Site03.
- **Mô phỏng hai cửa hàng** dùng hộp synthetic qua ByteTrack, chiếu mặt phẳng, đồ thị, mã theo phiên và giao diện ShopMap của Studio. Có thể kiểm tra phép biến đổi, nguồn, lịch sử, vùng và thời gian dừng. Không chuyển trực tiếp bất kỳ camera, mô hình không gian hay kết luận hiệu năng từ Retail sang Site03.

```mermaid
flowchart TB
  subgraph Inputs["Dữ liệu cục bộ theo từng phiên"]
    R["Retail · A01 có SHA"] --> O["Scope + Ledger"]
    S["Cửa hàng mô phỏng · hộp"] --> L["ByteTrack · chỉ OBSERVED"]
    L --> P["Giao tia với mặt sàn"] --> O
  end
  subgraph Online["Từng khung · không nhìn tương lai"]
    O --> D["Kiểm nguồn, thứ tự, hệ tọa độ"]
    D --> G["Cạnh tương thích và mâu thuẫn"]
    G --> C["Phân hoạch clique có ràng buộc"]
    C --> F["Tâm bền vững và độ phân tán"]
    C --> B["Mạng support hoặc quy tắc mô phỏng"]
    B --> A["Gán 1–1 hoặc tạo giả thuyết"]
    F --> A
    D --> T["Nhật ký từng nguồn"]
    G --> T
    B --> T
    A --> T
  end
  subgraph Offline["Hoàn tất phiên · thử nghiệm độc lập"]
    A --> H["Tối ưu đường đi bằng cạnh xa"]
    H --> W["Kiểm tra đoạn nhập tạm"]
    W --> U["Phân hoạch lại, tính Fusion và gán mã"]
    A --> V["Xét lại điểm bị support từ chối"]
  end
  subgraph Mapping["ShopMap · cửa hàng riêng"]
    I["Backend dựng cảnh"] --> M["Mặt sàn, góc, vùng đã và chưa quan sát"]
    M --> J["So mốc đo độc lập"]
    J --> Q["Kiểm store, map, calibration, hệ trục và phiên"]
    J --> Z["Site03 · MAP_ONLY"]
    Q --> Y["Studio và kiểm hành trình synthetic"]
  end
  A -->|cùng cửa hàng được xác nhận| Q
  A --> K["Niêm phong dự đoán"]
  U --> K
  V --> K
  H --> K
  K --> X["Bộ chấm độc lập"]
  GT["Chỉ tham chiếu đã khóa"] --> X
  GT --> OR["Oracle tách biệt"]
  X --> QC["Cổng nghiên cứu và báo cáo"]
```

## Ranh giới các mô-đun

| Thành phần | Đầu vào → đầu ra | Điều kiện từ chối hoặc dừng |
|---|---|---|
| [Nguồn](../../../scripts/core2/source.py), [sổ quan sát](../../../packages/core2/observations.py) | bản ghi theo camera → Scope, Observation, Tracklet | lệch bản hiệu chuẩn, camera sai, lặp hộp, lặp mã, mất khung không khai báo |
| [Hình học](../../../packages/core2/geometry.py) | tia ảnh đã chỉnh méo → điểm XY, Jacobian và ma trận 2×2 | tia ngang, phía sau, hệ quay phản xạ, ma trận không xác định dương |
| [Đồ thị](../../../packages/core2/graph.py), [phân hoạch](../../../packages/core2/partition.py) | nguồn hữu hạn → cạnh, clique, điểm và độ phân tán | cùng camera, thiếu tương thích toàn cặp, bắt buộc xung đột, mất nguồn |
| [Luồng](../../../packages/core2/pipeline.py), [mã](../../../packages/core2/identity.py) | clique đã qua support → Decision, trạng thái và đối thủ | lỗi một bước khóa lượt, yêu cầu phát lại, không đi tiếp từ trạng thái nửa khung |
| [Đường đi](../../../packages/core2/lifted.py) | chuỗi đã khóa → mã ngoại tuyến, các biên thay đổi | mất đơn ánh, cạnh mới không khả thi hoặc tổng lợi ích không bảo toàn |
| [Phục hồi](../../../packages/core2/rescue.py), [kiểm góc](../../../packages/core2/corroboration.py) | nhóm âm có quan sát hai đầu → điểm giữ bổ sung và logit gốc | thiếu đoạn thật, đổi chủ, trùng mã, đối thủ hoặc mâu thuẫn chuyển động |
| [Tái dựng](../../../packages/core2/reconstruction.py), [đo thực địa](../../../packages/core2/survey.py) | nguồn ShopMap cùng phiên bản → cảnh, lớp điểm, phủ, kiểm mốc | thiếu nguồn hoặc thiếu kiểm định độc lập giữ MAP_ONLY |
| [Cầu Studio](../../../scripts/core2/map_session.mjs) | hồ sơ cảnh và quỹ đạo tương thích → dữ liệu viewer, không gửi đi | lệch phiên, hệ trục, bằng chứng hoặc trạng thái bản đồ |
| [Bộ chấm](../../../scripts/core2/score.py), [kiểm giao](../../../scripts/core2/exact_phases.py) | dự đoán niêm phong → bảng theo người, phiên, camera | sai băm, sai mẫu số, thiếu bằng chứng, tráo pha, rò nhãn |

## Hợp đồng dữ liệu tối thiểu

1. `Scope(store, session, calibration, coordinates, cameras, fps, first_frame, asset)` khóa phạm vi. Timestamp hữu tỷ lấy từ khung gốc theo đồng hồ danh định. Mỗi lần chạy tạo lại sổ. Tên mã hiển thị như S3 hoặc L3 chỉ có nghĩa cùng hồ sơ, cấu hình và phiên. Không so giá trị số giữa thuật toán.
2. `Sample` lưu camera, chỉ số detection, mã local, bốn góc hộp, điểm detector, XY hoặc rỗng, hiệp phương sai, trọng số và cờ tái kích hoạt. `Observation` bổ sung khung, thời điểm bắt đầu đoạn và liên kết trước. Trace của adapter A01 giữ chỉ số đầu ra của detector kể cả nếu hộp không vào bộ bám. Hộp dự đoán không được sử dụng như hộp thật. Không nhận diện khuôn mặt, không trích đặc trưng người thật.
3. Đầu ra một khung là danh sách `{id, x, y, sources: [[camera, local], ...]}`. Trong ngữ cảnh Retail, mỗi nguồn tra được theo khung và cặp camera–local tới đoạn, detection, hiệu chuẩn, điểm và lý do. Tệp quyết định giữ độ chênh điểm gán và các giả thuyết. Không coi độ chênh này là xác suất. Hợp nhất chỉ xảy ra sau khi kiểm tương thích. Mỗi nhóm còn tối đa một nguồn mỗi góc.
4. Bằng chứng nhóm riêng có dạng `[x, y, sources, effective]`. Dấu của effective quyết định hiện diện trong kết quả. Khi thử nghiệm có thêm bước xét lại, nối thêm `rawLogit, reason` và sổ quyết định riêng. Không dùng giá trị 0 ở cột quyết định thay điểm mạng ban đầu. Giữ tệp bằng chứng gốc theo dấu băm nguồn cha.
5. `seal.json` giữ mã, dấu băm dữ liệu, phạm vi, nhánh đang bật, danh sách kết quả và log. Từ K11 có thêm băm chi phí thời gian. Khi phát lại, kiểm phần quyết định và dự đoán, thời lượng có thể khác. Dữ liệu chấm chỉ mở sau khi niêm phong. Các bài học có giám sát ghi rõ nguồn học khác recording và tách lần suy luận. Oracle không có quyền cấp phát cấu hình phục vụ.

## Sử dụng, tắt và khôi phục

Chọn nhánh bằng trình phát lại nghiên cứu và tham số của từng module, lưu vào thư mục mới. Xem [hướng dẫn chạy](BEST_MODEL.md), [nhật ký](EXPERIMENT_LOG.md) và [trạng thái](AUTONOMOUS_STATE.json). Trong ứng dụng hiện tại, không có cấu hình tự bật Core 2.0. Đóng trình phát lại để quay về đường chuẩn. Không sao chép tệp thử nghiệm vào `configs/research/core-ai-active.json` hoặc ghi đè checkpoint. Không dùng reset Git trên cây làm việc của chủ dự án. Khi phát hiện lỗi, giữ nguyên đầu vào và bỏ lựa chọn nhánh đó ở lượt sau.

Báo cáo tách chỉ số đếm, mốc người, tính đúng danh tính và sai số vị trí vì mỗi chỉ số ảnh hưởng tới quyết định khác nhau. Đếm sai đồng thời có thể làm sai kế hoạch nhân sự. Một mã đổi chủ có thể chuyển thời gian dừng tại kệ sang khách khác dù lượng người không đổi. Chưa kết luận tương tác, bán hàng, hiệu quả bố trí kệ hay tồn kho khi thiếu đối chiếu vùng, POS và dữ liệu kinh doanh.

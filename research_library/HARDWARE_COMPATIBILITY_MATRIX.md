# R00-M · Đối chiếu mô hình với máy nghiên cứu

Ngày 14/12/2026. Tiếp tục dùng YOLOX-Tiny 416 làm đối chứng cho nghiên cứu đếm người. Chưa có bằng chứng để lấy số đếm này làm căn cứ giảm nhân sự hoặc xác nhận giao dịch tại kệ. Tất cả dòng trong [danh mục](PRETRAINED_MODEL_CATALOG.csv) có `metric_eligible=false`.

## Cấu hình đã kiểm tra

Máy Windows có Ryzen 5 6600H, 6 nhân và 12 luồng, RAM hệ thống báo 16.312.721.408 byte, GeForce RTX 3050 Laptop 4.096 MiB với driver 537.70. Đọc bằng `Get-CimInstance Win32_Processor`, `Get-CimInstance Win32_ComputerSystem` và `nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv`.

Python nhúng tại `.tools/python-embed` là 3.12.10. Đọc siêu dữ liệu gói bằng `importlib.metadata` cho thấy NumPy 2.5.5, OpenCV headless 5.1.0.95, ONNX 1.18.0 và torch 2.7.1. ONNX Runtime DirectML 1.22.0 nằm riêng ở `.cache/smartstore-c31/site`. Xem [nguồn runtime](../configs/research/c31-onnxruntime-provenance.json). Chưa kiểm chứng CUDA, TensorRT, FP16 hoặc dung lượng cho nhiều mô hình đồng thời. Dung lượng tệp không cho biết bộ nhớ đỉnh khi chạy.

| Tài sản | CPU | GPU và giới hạn bằng chứng | Quyết định |
|---|---|---|---|
| YOLOX-Tiny 416 ONNX | Có cấu hình OpenCV DNN | C90 ghi nhận DirectML và CPU. Không xác nhận mọi toán tử chạy trên GPU | Giữ đối chứng. C90 đúng hạn trên 94.560 khung phát lại, chậm nhất 30,3339 ms mỗi lượt bốn camera. C84 từng trễ một khung. Chưa cam kết thời gian thực |
| YOLOX-S 640 ONNX | C87 đo riêng detector 5,359 FPS trên CPU | Chưa có bằng chứng tăng tốc GPU trên cấu hình này | C87 bị loại do FP/TP, đổi ID và phân mảnh. Đường dẫn ngoài workspace chỉ lấy từ mã C63 |
| NanoDet 416 ONNX | Cấu hình OpenCV DNN một luồng | Chưa xác minh GPU | Giữ riêng cho quy trình Warehouse đã đăng ký |
| YOLO11n PT | Cấu hình Ultralytics 8.3.0 | Chưa đo lại trên GPU | Công cụ gán nhãn Warehouse. Thiếu SHA-256 của nhà phát hành, cần xem xét AGPL-3.0 trước khi tái dùng |
| Pose Landmarker Lite | Cấu hình MediaPipe 0.10.32 | Định dạng float16 không xác nhận tăng tốc GPU | Chưa xác minh runtime MediaPipe trong Python nhúng |
| OSNet x0.25 | PTH phục vụ chuyển đổi, bản ONNX opset 17 nhận RGB 256 × 128 | Chưa đo độ trễ hoặc bộ nhớ GPU | Chỉ lưu bằng chứng. Không bật nhận dạng hay liên kết khách qua các lần ghé |
| RetailAction | 31 tệp PT cục bộ từ RA-02, RA-03 và cache QA | Chưa xác nhận kiến trúc, runtime, giấy phép và nguồn từng lần huấn luyện | Tách khỏi trọng số phát hành. Không nạp, không chọn mô hình từ kết quả này |

## Dấu vết và giới hạn

- Danh mục có 38 đường dẫn khác nhau. Đã băm lại 37 tệp cục bộ bằng SHA-256. Năm tệp khớp giá trị trong [cấu hình](../configs/models/), YOLO11n khớp số byte và 31 tệp dẫn xuất chỉ có băm cục bộ. Một dòng YOLOX-S ghi giá trị kỳ vọng, chưa mở tệp ngoài workspace. Trường trống biểu thị thiếu bằng chứng. Băm khớp cấu hình không cấp quyền phân phối.
- Chỉ khảo sát các thư mục mô hình, đầu ra huấn luyện và cache liên quan. Bỏ qua mẫu thử, gói phụ thuộc và thư mục tạm không đọc được. Không tải thêm, giải tuần tự trọng số, chạy suy luận hoặc trộn dữ liệu giữa các nguồn. `real` chỉ trọng số nguồn, `reconstructed` chỉ bản chuyển đổi hoặc sản phẩm huấn luyện cục bộ.
- [Báo cáo phát triển](../reports/development/OVERNIGHT_REPORT.md) ghi riêng C84, C87 và C90. SHA-256 của C90-replay.json là `f3b6575222a7fc0280858599d13bd5da7cb37dea9137ab5489ae76f493421ce4`. SHA-256 của C87-score.json là `47c1e42e68f4eed0a2f83894da6b4ac999899ed12efc55f9ab86aa62a8992c80`.
- SHA-256 của CSV là `bc9e6628bcaf96c62eb68a1a4fd1b1f1ce1c95ffe195496bbbfdd106410f31bf`. Để đối chiếu từ thư mục gốc, dùng `Get-FileHash -Algorithm SHA256 -LiteralPath` với từng giá trị `path` có `sha256` và từng `evidence_path` có `evidence_sha256`. Kiểm tra Python độc lập đọc lại CSV, đối chiếu băm và tính duy nhất của các đường dẫn đã thoát 0.

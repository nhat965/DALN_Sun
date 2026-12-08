# Site03 · Digital Twin Foundation bổ sung

Đặt gói review cạnh gói Recovery để đối chiếu nguồn camera, calibration và báo cáo. Mô hình phân tích tiếp tục dùng bundle Site03 của DT-02. Bản thử hình học của lần này nằm trong gói reviewer và không được tự động nạp vào bản ghi đồng PTS.

## Khởi động và đối chiếu

Dùng hướng dẫn PowerShell và cấu hình đường dẫn của [DT-02 Recovery](SMARTSTORE_DT02_RECOVERY.md). Mở Showroom Site03, dừng phát lại tại mốc mong muốn và mở **Đối chiếu camera**. Chọn đối tượng, chọn **Chỉ hiện đối tượng đã chọn**, chỉnh tâm X/Y, hướng, chiều dài, chiều rộng hoặc chiều cao rồi bấm **Chiếu lại ứng viên**. Đổi camera để kiểm cùng phiên bản trên ảnh gốc hoặc ảnh hiệu chỉnh méo. **Lưu ứng viên từ đối chiếu** dùng cùng kho revision với bộ sửa đa giác. Hướng tính từ +X về +Y theo cạnh chính của đa giác, modulo 180°. Dài và rộng là kích thước bao dọc và vuông góc với cạnh đó.

Vòng tròn trên video là đáy bbox dùng để ước lượng bản chiếu z=0. Dấu × cho biết detection hiện chưa có điểm chiếu. Nét đứt trên mặt bằng là quỹ đạo ước lượng theo ID camera-local, ngắt ở khung thiếu chiếu. Chỉ có nguồn file. Heatmap dùng chính sách lịch sử của bundle, chỉ cộng các khoảng liền nhau của cùng ID với giao điểm hợp lệ trong miền lưới publisher, kể cả vị trí ngoài đa giác sàn đã tái dựng. Dữ liệu heatmap và các phép chiếu lịch sử giữ nguyên số học sau lần này.

## Chạy lại phân tích ngoại tuyến

Dùng Python có NumPy, SciPy và OpenCV. Từ checkout, đặt các biến PowerShell sau tới canonical data root, reviewer-package của Recovery, thư mục replays DT-02 và thư mục tạm có quyền ghi. Sao chép riêng các file `landmark-annotations.json`, `footpoint-annotations.json` và `footpoint-annotations.freeze.sha256` trong reviewer package mới vào thư mục tạm.

```powershell
& $python scripts/dt02_foundation_samples.py $dataRoot $recoveryReviewer $work
& $python scripts/dt02_foundation_geometry.py $recoveryReviewer $work
& $python scripts/dt02_foundation_localization.py $dataRoot $recoveryReviewer $replays $work
```

Tập pixel được ghi trên vùng ảnh encoded 896×672 riêng cho từng sensor, x sang phải và y xuống. Chiếu qua pose và polynomial của publisher vào `dataset_world` đơn vị mét với z hướng lên. Khung nguồn sử dụng PTS = chỉ số khung × 1024 trên timebase 1/15360. File đồng PTS, đồng bộ vật lý chưa xác minh. Thử lọc và làm trơn dùng cùng file dự đoán đã niêm phong, không có truy vết danh tính xuyên camera. [Hệ tọa độ Recovery](SMARTSTORE_DT02_RECOVERY.md)


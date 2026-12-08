# SmartStore Studio

Studio nằm trong SmartStore ở **Digital Twin → Mở SmartStore Studio**. Chế độ Pilot có mục **SmartStore Studio** trên thanh bên. Cấu hình được lưu cục bộ và theo revision. Người dùng có thể bố trí cửa hàng từ số đo, vẽ theo ảnh camera hoặc đối chiếu và chỉnh bản ứng viên AI Site03.

## Khởi động

Từ root kho mã nguồn trên máy đã cài Node.js và dependency frontend, chạy:

~~~powershell
npm.cmd --prefix frontend run build
node frontend/start.mjs
~~~

Mở http://127.0.0.1:18767/app/#twin-studio. Server chủ động bind loopback. Mặc định cấu hình và media ở reports/generated/studio-local. Có thể đặt SMARTSTORE_STUDIO_ROOT trước khi chạy để chọn thư mục lưu riêng, ví dụ cho phòng đo và QA.

FFprobe cần có ở .tools/ffmpeg/bin/ffprobe.exe, trên PATH hoặc qua SMARTSTORE_FFPROBE. Suy luận còn cần FFmpeg, Python với NumPy/OpenCV và YOLOX-Tiny ONNX đã pin của repo. Worker trên Windows tìm công cụ ở .tools và model ở models/yolox/0.1.1rc0/yolox_tiny.onnx. Có thể cấu hình đường dẫn tuyệt đối SMARTSTORE_FFMPEG, SMARTSTORE_FFPROBE, SMARTSTORE_PYTHON. Có thể dùng SMARTSTORE_DATA_ROOT để trỏ tới data root đã chuẩn bị.

Để mở nguồn nghiên cứu Site03, đặt thêm các biến sau nếu các artifact đã được chuẩn bị từ DT-02:

~~~powershell
$env:SMARTSTORE_DT02_BUNDLE = (Resolve-Path 'reports/generated/dt-02/2026-12-08-site03-semantic').Path
$env:SMARTSTORE_DT01_BUNDLE = (Resolve-Path 'reports/generated/dt-01/2026-12-08-site03').Path
$env:SMARTSTORE_SITE03_MULTIVIEW_DIAGNOSTIC = (Resolve-Path 'reports/generated/dt-02-floorplan/2026-12-08-site03/reviewer-package/geometry/multiview-diagnostic.json').Path
node frontend/start.mjs
~~~

## Bố trí và lưu

1. Tạo cấu hình, chọn đo thực địa, vẽ với ảnh camera hoặc ứng viên Site03. Với một cửa hàng thực, nhập kích thước vùng thiết kế bao phủ ranh giới đo. Dùng mặt bằng mẫu 8 × 6 m để thử các thao tác.
2. Vẽ mép sàn bằng cách thêm từng đỉnh rồi đóng đa giác. Vẽ tường bằng hai điểm. Có thể nhấp trên SVG hoặc nhập từng điểm XY theo mét. Tắt bắt lưới 0,25 m nếu cần đặt điểm chi tiết.
3. Chọn một loại trong thư viện, đặt vào bản đồ, kéo hoặc nhập tâm, chiều dài, chiều rộng, góc và chiều cao. Hai chế độ hiển thị đọc cùng footprints và ID. 3D dùng các mặt cắt và hình khối tham số nhẹ.
4. Lưu cấu hình. Mở lại từ danh sách và xuất JSON sau khi lưu. JSON ghi ID và hash media cục bộ. Để chuyển sang máy khác phải có tệp gốc cùng quyền sử dụng và gắn lại vào đúng camera của cửa hàng đích.
5. Trong ứng viên Site03, bật điểm DA3 và đường khảo sát nếu artifact khớp revision. Camera tham chiếu dùng ảnh và đường chiếu từ pipeline nghiên cứu. Studio lưu mọi chỉnh sửa ở một store ứng viên độc lập. Các chỉ số Site03 và SS-08 giữ nguồn hiện hành.

## Camera và mặt phẳng sàn

Dùng camera cố định. Gắn JPEG/PNG và MP4 bằng nút chọn tệp, chọn nguồn thực hoặc giả lập. Tệp MP4 dành cho worker có tối đa 128 MiB, tối đa 1.920 × 1.080 pixels theo tổng diện tích và mỗi trục tối đa 1.920 px, từ 1 đến 60 FPS. Mỗi lần chạy xử lý tối đa 150 khung đầu tệp. Chuẩn bị clip ngắn đã duyệt nếu cần kiểm một đoạn về sau. JPEG/PNG tối đa 12 MiB. Nếu có hồ sơ độc lập, ghi intrinsics, distortion và pose trong mục thông số quang học. Studio sử dụng homography sàn cho cửa hàng mới. Exact virtual camera được giữ cho nguồn có mô hình và pose thích hợp như tuyến kiểm Site03.

Đánh dấu ít nhất sáu mốc sàn phân bố theo hai trục và giữ riêng hai mốc đối chiếu trở lên. Nhập đúng cặp pixel gốc và tọa độ XY đã đo. Xem sai lệch từng mốc, phân bố mốc và lớp chiếu ngược trước khi lưu. Chỉ xác nhận gắn phép chiếu vào video khi góc nhìn, kích thước, crop, xoay và xử lý độ méo trùng ảnh. Mỗi ảnh/video gắn với mã cửa hàng và camera riêng. Thay tệp qua Studio làm mất gắn hiệu chuẩn và cần xem lại liên kết trước khi chạy.

Tọa độ cửa hàng mới theo mét với z=0 là sàn, +X/+Y theo các trục bố trí đã đánh dấu. Pixel gốc u/v bắt đầu ở góc trên trái, v tăng xuống dưới. SVG dùng (x,−y) và Three.js dùng (x,z,−y) để giữ cùng phương của mặt bằng. Ứng viên Site03 giữ dataset_world từ nguồn. Không dùng mốc Site03 cho thiết lập mới của một camera khác.

## Kiểm kết quả

Chạy suy luận sau khi lưu. Mỗi khung trả PTS gốc, mốc thời gian tương đối theo timebase, JPEG của cùng khung và box YOLOX-Tiny. ByteTrack chỉ cấp ID trong cùng cửa hàng, camera và lần xử lý. Điểm giữa cạnh dưới box là proxy chân người. Điểm được đưa lên hai chế độ xem khi cùng revision hiệu chuẩn, có track quan sát, và nằm trong miền hợp lệ của mốc xây dựng và thiết kế. Nếu có polygon sàn, điểm còn phải nằm trong polygon sàn. Trường hợp thiếu hiệu chuẩn vẫn xem được box. Chọn khung đã xử lý để đối chiếu ảnh và vị trí. Heatmap cộng các khoảng thời gian thật giữa hai quan sát đủ điều kiện ở khung liền kề của cùng track. Đơn vị là giây theo dõi.

Độ chính xác tại một phòng thực cần kiểm bằng số đo riêng và video đã được gắn nhãn độc lập. [Quy trình và mẫu thực địa](SMARTSTORE_STUDIO_MEASURED_ROOM.md)

# Site03 · Mặt bằng ngữ nghĩa và bản chỉnh sửa

Showroom có ba cách xem geometry. **Mặt bằng phân tích** dùng bundle niêm phong. **Mặt bằng đề xuất** hiển thị phần sàn có bằng chứng, ghế A01 ước lượng và bản thảm tối R01 trước đó. **Bản chỉnh sửa** mở bản nháp riêng. Bật điểm hoặc đường cấu trúc khi cần. Phần ngoài vùng quan sát giữ trạng thái chưa rõ.

## Mở bản đề xuất

```powershell
$env:SMARTSTORE_DATA_ROOT = (Get-Location).Path
$env:SMARTSTORE_DT02_BUNDLE = (Resolve-Path 'reports/generated/dt-02/2026-12-08-site03-semantic').Path
$env:SMARTSTORE_PYTHON = (Resolve-Path '.tools/python-embed/python.exe').Path
$env:SMARTSTORE_SITE03_MULTIVIEW_DIAGNOSTIC = (Resolve-Path 'reports/generated/dt-02-floorplan/2026-12-08-site03/reviewer-package/geometry/multiview-diagnostic.json').Path
$store = Join-Path (Get-Location) 'reports/generated/site03-editor'
$null = New-Item -ItemType Directory -Force $store
$env:SMARTSTORE_DT02_CANDIDATES = $store
npm.cmd --prefix frontend run build
npm.cmd run product:start
```

Mở [Showroom Site03](http://127.0.0.1:18767/app/?source=RESEARCH&dataset=site03#twin-semantic). Chọn **Mặt bằng đề xuất**, rồi **Đưa đề xuất vào bản nháp**. Bản nháp giữ các đối tượng người dùng đã sửa. Chọn đối tượng trên mặt bằng hoặc trong **Bản chỉnh sửa**. Đổi camera, bật chiếu ngược rồi lưu ứng viên. Chỉ số, điểm chiếu và quỹ đạo của người tiếp tục dùng nguồn replay cùng camera/PTS.

Hệ `dataset_world` mét, z=0 là mặt phẳng tính toán của publisher. Các mảng sàn đề xuất là phần diện tích nhìn thấy có độ sâu tương thích, chưa xác minh đi lại được. Bao ghế A01 suy từ stereo với chân thật khuất. Tạo bản nháp giữ nguyên qualification.

## Thử nghiệm phòng local có số đo

1. Chọn phòng đơn giản và một camera cố định nhìn chéo xuống. Ghi model, vị trí, góc, độ phân giải và FPS. Tắt zoom và crop tự động nếu thiết bị hỗ trợ. Quay file ngắn khi người tham gia đồng ý. Kiểm lại pose nếu thiết bị bị dịch chuyển. Workflow nạp file, không cần mở camera live trong SmartStore.
2. Dán dấu phẳng dễ thấy ở bốn phía và giữa phòng. Chọn gốc X/Y và Z hướng lên. Đo cạnh sàn, đường chéo và tọa độ tâm dấu bằng thước hoặc laser. Ghi sai số đo, footprint từng bàn/ghế và đo chiều cao ít nhất một bề mặt. Đo hai đường chéo để kiểm giả định phòng vuông.
3. Hiệu chuẩn nội tại bằng nhiều ảnh bảng chuẩn ở các góc khác nhau nếu cần dựng 3D và đo méo. Dùng ít nhất tám dấu xây dựng rải rộng và bốn đến sáu dấu kiểm riêng ở các khoảng cách khác nhau. Chốt hai nhóm trước khi fit. Trên ảnh native, bấm tâm từng dấu và ghi pixel (u,v), mét (X,Y,Z), frame và chất lượng nhìn. Tính homography trên pixel đã khử méo hoặc tìm pose bằng nội tại và mốc đã đo. Giữ dấu kiểm riêng để đánh giá.
4. Nạp hình học đo được vào bản nháp. Kiểm footprint trên 2D, chiều cao trên 3D và chiếu lại trên ảnh bằng cùng pose. Ghi residual pixel x/y và lỗi mét XY theo gần/xa. Chốt ngưỡng trước khi thu kết quả. Ví dụ bài kiểm nghiên cứu có thể đặt median XY ≤0,15 m, P95 ≤0,30 m và tỷ lệ có điểm phù hợp với mục đích dùng.
5. Quay người đi qua các dấu rồi dừng vài giây tại từng điểm. Chú thích trung điểm hai giày chạm sàn ở các khung thấy rõ. Ghi riêng chân bị che. Đo lỗi vị trí, số mẫu nhìn thấy chân, thiếu detection và thiếu điểm. Kiểm 2D/3D nhận cùng bản ghi. Lặp ở phần sàn gần tường và vật cản, tách đứng yên, di chuyển và bị che.

Đầu ra phòng local gồm manifest, bản đồ tọa độ đo, mốc dựng và kiểm riêng, clip ngắn, annotation CSV/JSON, ảnh chiếu lại và số đo. Gói Site03 hiện chưa có kết quả phòng đo.

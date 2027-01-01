# Chụp cửa hàng và chuẩn bị đối chiếu tại chỗ

## Chuẩn bị

Chỉ làm việc ở địa điểm đã được cho phép. Hẹn chụp khi cửa hàng vắng, ưu tiên trước giờ mở cửa. Tắt lưu vị trí, thông báo và sao lưu ảnh tự động. Tránh người, gương, mã hàng nhạy cảm, hóa đơn, màn hình POS, giấy tờ và bảng phân ca. Loại ảnh nhạy cảm khỏi **bộ được chọn** theo quy định nội bộ trước khi xử lý. Giữ quyền và thời hạn lưu ở kênh thẩm định riêng. Đừng đưa ảnh hay sổ thật lên GitHub hoặc vào chat.

Tạo bộ mẫu ngoài kho mã bằng lệnh dưới đây. Thư mục cha phải tồn tại. Chọn tên mới trên máy thu thập. Chương trình không thay tệp đã có.

```powershell
npm run retail:spatial:pilot -- init D:\pilot-store
```

Mẫu gồm `store_manifest.json` theo [schema hiện có](../../../schemas/pilot-handoff-metadata-1.0.0.schema.json), `capture_plan.json`, 13 CSV trống, từ điển cột, đơn vị và ví dụ tổng hợp trong README.md. Giao diện **Chuẩn bị pilot** cũng cho tải từng mẫu. Bộ mẫu chưa phải hồ sơ được phê duyệt. Các số gợi ý cho đợt đầu là một cửa hàng, một tầng, 15–20 ảnh, 2–4 camera nếu có, 3–5 kệ, 20–50 SKU và 30–60 ngày nghiệp vụ.

## Đi một vòng chụp

1. Vẽ sơ đồ tay với mã vùng, đường vào, lối đi và góc khuất. Dùng một ống kính chính, tỷ lệ 1×, cùng độ phân giải. Không ghép panorama. Giữ máy bằng hai tay, lấy nét vào chi tiết cố định, dừng hẳn trước khi bấm. Chụp lại ngay khi chữ trên kệ bị nhòe.
2. Bắt đầu ở cửa và lùi sang bên để thấy đồng thời hai góc tường, cạnh kệ, phần sàn và quầy. Chụp 3–4 góc mở đầu. Không đứng một chỗ xoay điện thoại. Mỗi lần bước sang bên, giữ khoảng hai phần ba cảnh chung với ảnh trước làm mục tiêu thực hành.
3. Chụp dọc mỗi lối từ cả hai đầu. Thêm góc chéo ở chỗ rẽ và góc nối sang lối tiếp theo. Giữ những chi tiết riêng biệt như góc kệ, chân tủ, viền cửa cùng xuất hiện. Gạch hoặc bao bì lặp lại dễ gây ghép nhầm.
4. Chụp chính diện từng kệ cần theo dõi, thêm hai góc xiên có cả cạnh kệ và mốc ngăn. Chụp một góc đủ rộng để xác định kệ nằm ở vùng nào. Ghi riêng mặt sàn và mặt kệ. Bổ sung ảnh nối nếu một dãy kệ chỉ thấy trong một cụm ảnh.
5. Quay lại góc xuất phát từ phía khác để kiểm tra khép vòng. Chụp bổ sung các vùng còn thiếu thay vì cố giới hạn số ảnh ở 20. Một lô xử lý tối đa 32 ảnh, cùng cửa hàng và phiên, không thay đổi bố trí giữa chừng. Không gộp ảnh nhiều tầng.

## Mốc đo và camera

- Chọn gốc cố định và đánh dấu chiều trục. Một phương án là X sang phải, Y về cuối cửa hàng và Z lên. Lưu đúng quy ước của thế giới đã chọn. Không đảo chiều phép biến đổi của hệ cũ. Đo bằng thước hai đoạn mốc trở lên, ghi các đầu đoạn, độ dài, đơn vị mét, dụng cụ, sai số và thời gian UTC. Giữ đoạn khác làm đối chứng. Không mặc định gạch 60 cm.
- Đăng ký từng camera, kích thước ảnh, nguồn thời gian, phiên bản ống kính và vùng ảnh hợp lệ. Đo lệch đồng hồ ở đầu và cuối cửa sổ. UTC và múi giờ chỉ mô tả thời gian. Độ lệch đã đo và bằng chứng riêng mới cho phép xét đồng bộ vật lý.
- Mỗi camera và mỗi mặt phẳng dùng ít nhất bốn điểm FIT trải rộng, không thẳng hàng. Giữ riêng ít nhất hai điểm CHECK khi có. Gốc tâm pixel trên trái, u tăng sang phải, v xuống. Các điểm phải cùng ảnh sau xoay và sửa méo. Với mặt kệ, ghi mặt, gốc và hai trục trên mặt. Không dùng homography sàn để xác định sản phẩm trên kệ.

## Kiểm tra bộ ảnh độc lập được phép

Dành một thư mục riêng cho ảnh đã được phép xử lý ngoại tuyến, tách khỏi vùng bàn giao riêng và ngoài Git. Đặt tên tệp trung tính, theo thứ tự chụp. Chỉ định rõ danh sách nếu có tệp khác. Không tự quét hồ sơ pilot. Lệnh đầu ghi manifest ảnh một lần, lệnh sau kiểm lại SHA-256. Giữ nguyên ảnh và manifest của lần đã chạy, dùng thư mục được chọn riêng cho phiên khác.

```powershell
npm run retail:spatial:prepare -- --capture D:\approved-photos --id survey01
npm run retail:spatial:prepare -- --capture D:\approved-photos
npm run retail:spatial:reconstruct -- --capture D:\approved-photos
```

Hỗ trợ JPEG, PNG và WebP tĩnh, tối đa 32 MiB và 32 triệu pixel mỗi tệp. Kiểm tra danh sách ảnh hỏng, ảnh giống nhau, độ sắc nét, vùng bão hòa, độ tương phản và mật độ biên. Nếu cần, truyền `--images 01.jpg 02.jpg 03.jpg` khi tạo. Kết quả là chẩn đoán từng ảnh và từng cặp, đồ thị khớp và đề xuất chụp thêm. Chỉ xuất đám mây, SVG hình chiếu và glTF khi tìm thấy đường cơ sở. Đây là hệ quang học cục bộ có tỷ lệ tương đối. Chưa có điều kiện suy ra biên, diện tích, kệ trống hay lối đi.

Nếu biết tham số nội tại, thêm `lens` vào **từng** phần tử images của manifest mới trước khi thực nghiệm. Dưới đây là ví dụ tổng hợp. Thông số ứng với ảnh đúng chiều sau EXIF, trước thu nhỏ. Chỉ dùng thông số của đúng thiết bị và độ phân giải. Mô hình PINHOLE dùng mảng rỗng. OPENCV_BROWN_5 dùng k1, k2, p1, p2, k3. Thiếu thông số sẽ được ghi ESTIMATED_INTRINSICS. Thông số nhập tay chưa tự được xác minh.

```json
{"orientedSize":[1600,900],"fx":1100,"fy":1070,"cx":799.5,"cy":449.5,"model":"OPENCV_BROWN_5","parameters":[0.1,0.001,0,0,0]}
```

## Kiểm tra sổ và nhãn

Điền mã đã thay định danh thống nhất. Tách doanh số đã thanh toán, phiếu nhập, hàng trả có thể nhập lại, hao hụt, điều chỉnh và kiểm kê độc lập. Tồn toàn cửa hàng chỉ ghi một lần, một SKU trưng bày ở nhiều kệ có nhiều placement. Khoảng hiệu lực gồm ngày bắt đầu, loại ngày kết thúc. Ghi thời điểm có thể biết dữ liệu riêng với thời điểm nghiệp vụ. Sổ Set D có quy ước ngày bao gồm hai đầu và không được gắn tại đây.

Với mỗi lần kiểm tra, khóa thời điểm, ngăn, SKU, mã placement, góc nhìn và phạm vi nhìn được. Chỉ ghi EMPTY_OBSERVED khi kiểm tra trọn ngăn trong điều kiện nhìn rõ và có bằng chứng. Nếu bị che hoặc camera rớt, để trống số đếm và ghi trạng thái phù hợp. Dùng người kiểm tra độc lập để đối chiếu. Không lấy kết quả mô hình làm nhãn. Tách ghi nhận trước và sau bổ sung, giữ cả hai mốc để đo lại.

## Thẩm định trước bàn giao

Chỉ nhập số tổng hợp vào giao diện. Với thư mục mô tả ngoài Git được phép kiểm tra riêng, điền hai tệp JSON rồi chạy lệnh sau tại máy sở hữu.

```powershell
npm run retail:spatial:pilot -- preflight D:\pilot-store
```

Chương trình chỉ đọc `capture_plan.json` và `store_manifest.json`. Mã thoát 2 báo còn điều kiện chặn, 1 báo đầu vào sai. Không đọc CSV, camera, ảnh, dữ liệu khách hoặc giao dịch. Các số tự khai chỉ gợi ý nơi cần bổ sung. Bộ kiểm hiện có tiếp tục đối chiếu quyền cấp riêng, khử định danh, vùng, đồng hồ, mã nghiệp vụ, phiên bản, bằng chứng độc lập và checksum trong quy trình có thẩm quyền. Không thêm phê duyệt vào manifest. Tỷ lệ, đồng bộ, liên kết vật lý và phát hành vẫn đóng.

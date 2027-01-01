# Phân bổ lượt kiểm tra đầu ngày

**Giữ P0.** Với cùng trần 10 lượt/ngày, P4 giảm 5.607 cảnh báo sai và tăng ròng 373 báo sớm so với P0. Tuy nhiên, trong số các đợt P0 đã báo sớm trong buổi sáng, P4 làm mất 3.528 cơ hội báo sớm. Phần tăng ròng cả ngày không cho biết hai chính sách có bảo vệ cùng đợt hay không.

## Xem ngay trên Windows

Từ một checkout riêng của nhánh `feature/retail-morning-policy-v3` với Node 24, chạy các lệnh sau. Nếu đã cài phụ thuộc đúng lockfile trong checkout này, có thể bỏ qua hai dòng đầu.

```powershell
npm ci
npm --prefix frontend ci
npm run frontend:build
npm run retail:morning:dev
```

Mở [Rủi ro hết hàng → Đánh giá buổi sáng](http://127.0.0.1:18789/app/?source=RESEARCH&morning=v3#intelligence). Chọn tuần từ 02/06/2025 để xem 945 cơ hội sáng bị mất. Chọn nhóm mở ít nhất 4 lượt để xem nhóm chiếm phần lớn tổn thất. Các lựa chọn phạm vi chỉ thay đổi bảng và 4 số so sánh. Biểu đồ và khoảng tin cậy toàn kỳ luôn dùng 8 tuần.

Trang đọc hai báo cáo tổng hợp có sẵn trong bản build. Không cần tải dữ liệu hay huấn luyện để xem. Dùng SMARTSTORE_FRONTEND_PORT để chọn cổng trống khác. Trang v1 và v2 giữ yêu cầu riêng về chỉ mục. Chưa triển khai phát lại từng SKU cho LT.

## Hồi cứu đã khóa trước khi chấm

[Giao thức P4](../../../configs/research/retail-morning-v3.json) được cố định ở [674c76a](https://github.com/nhat965/DALN_Sun/commit/674c76a1faf2bcbcc63993088051197745b39ac8). Mô hình LightGBM d77 của v2 dùng train 50K. Mã tính lại và kiểm tra SHA-256 của tham số trước khi sử dụng. Chỉ chuyển tham số giữa hai bộ.

- LT train từ 10/03 đến 08/06/2025. Tám tuần đo từ 14/04 đến 08/06 kết thúc trước cửa sổ lịch sử v2 bắt đầu 09/06. Tập eval của 50K và LT đều không được đọc. Đây là hồi cứu trên phiên bản LT đã biết. Chưa có kỳ xác nhận theo giờ sau 20/07/2025 hay bằng chứng các cửa hàng độc lập về vật lý.
- Mỗi SKU cần 28 ngày liên tục trước ngày xét và một dòng trong ngày. Có 550.510/617.521 ngày-SKU-cửa hàng đủ điều kiện, cho 5.846.133 điểm dự báo. Không lấp ngày thiếu bằng số 0. Chỉ đưa các giá trị tới cuối ô đang xét vào mô hình. Tình trạng còn hàng, hết hàng ở ô hiện tại do nhà phát hành cung cấp.
- Mỗi thứ Hai chọn ngưỡng F1 theo quy tắc v2 trên tuần trước ở các cửa hàng có mã chia 13 dư 3. Kế hoạch dùng toàn bộ SKU có đủ tuần điểm trước, kể cả SKU ngừng xuất hiện. Mỗi SKU đạt ngưỡng ít nhất một lần trong ngày tính một lần. Từ 0–70 ngày-SKU mở 10 lượt, 71–140 mở ít nhất 4, trên 140 mở ít nhất 2. Mức lũy kế là số lớn hơn giữa mức sàn và lịch P2. Thiếu tuần đầy đủ hoặc không có điểm hợp lệ thì quay về P0.
- Kernel Node nhận từng ô giờ từ 06 đến 18, có cùng điểm, thứ tự và điều kiện cấp cho 5 chính sách. NumPy tính lại độc lập và đối chiếu từng lý do cùng ngân sách đã dùng trước khi ghép kết quả với nhãn. Báo sát cách đợt đầu tiên một ô. Báo sớm cách 2 hoặc 3 ô. Mỗi đợt được ghi nhận tối đa một lần.
- Giữ cả ngày không phát sinh việc. Trong 54.498 ngày-cửa hàng của 981 cửa hàng có 275.833 đợt đủ điều kiện. Khoảng 95% lấy trên 2.000 lần lấy mẫu lại theo cửa hàng, giữ các cặp so sánh cùng ngày và toàn bộ chuỗi của mỗi cửa hàng.

| Chính sách | Lượt | Sớm | Sát | Sai | Sai/ngày-cửa hàng | Precision | Recall |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| P0 | 361.194 | 80.464 | 43.888 | 236.842 | 4,346 | 34,43% | 45,08% |
| P1 | 359.554 | 79.888 | 52.074 | 227.592 | 4,176 | 36,70% | 47,84% |
| P2 | 354.014 | 80.593 | 54.385 | 219.036 | 4,019 | 38,13% | 48,93% |
| P3 | 354.635 | 82.247 | 53.984 | 218.404 | 4,008 | 38,41% | 49,39% |
| P4 | 360.569 | 80.837 | 48.497 | 231.235 | 4,243 | 35,87% | 46,89% |

| Tiêu chí trên ngày-cửa hàng | Ước lượng | Khoảng 95% | Quy tắc đã khóa | Kết luận |
| --- | ---: | --- | --- | --- |
| Báo sớm P4 trừ P0 | +0,00684 | +0,00172 đến +0,01222 | Cận dưới lớn hơn 0 | Đạt |
| Báo sai P4 trừ P0 | −0,10288 | −0,12074 đến −0,08520 | Cận trên tối đa 0 | Đạt |
| Mất báo sớm buổi sáng | 0,06474 | 0,05314 đến 0,07689 | Cận trên tối đa 0,02 | **Không đạt** |

Mất cơ hội được tính khi P0 báo sớm từ ô 06 đến 11, P4 không báo sớm cùng đợt vào bất kỳ giờ nào, kể cả trường hợp P4 chỉ còn báo sát. Có 92 cơ hội sáng theo chiều ngược lại. Không bù trừ hai con số. Nhóm sàn 4 có 3.015/3.528 tổn thất và nhóm sàn 2 có 513. Trên 46.680 ngày-cửa hàng mở 10 lượt và 258 ngày-cửa hàng thiếu lịch sử, P4 trùng P0. Các nhóm được xác định lại mỗi tuần, quy mô khác nhau.

P3 có nhiều báo sớm nhất và ít báo sai nhất theo ước lượng điểm. Chưa đo điều kiện bảo vệ buổi sáng cho P3 theo giao thức xác nhận riêng. Bước tiếp theo là đối chiếu tổn thất gộp của P3 với P0 và cải tiến phần giữ lượt khi cạnh tranh cao. Cần khóa trước và dùng kỳ theo giờ chưa sử dụng để xác nhận. Không tối ưu lại ngưỡng trên 8 tuần này.

## Hai nguồn tồn kho mới

Dữ liệu của Jimmy Smith, [Mendeley](https://doi.org/10.17632/27x8mjm8k4.1) và [Zenodo](https://doi.org/10.5281/zenodo.19784493), bản Parquet do [LemeBase](https://huggingface.co/datasets/LemeBase/hackathon-retail-sets) đổi tên trường, mã hóa thuộc tính và bỏ mô tả. SmartStore chỉ lấy ba bảng C và D, kiểm tra byte, SHA-256, khóa, ngày và tổng hợp. [Manifest](../../../configs/research/retail-stock-daily-v1.json) cố định phiên bản. Giấy phép [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Không sử dụng bộ B tổng hợp.

- C có 491.857 dòng theo ngày, 29 cửa hàng, 338 mã hàng. 10.049 dòng mang cờ bất thường của nguồn. 887 trong 18.129 dòng tồn bằng 0 vẫn có lượng bán dương trong ngày. Bán trước khi hết hàng là một khả năng. Dữ liệu ngày không đủ xác định giờ.
- D có 125.751 dòng bán và 284.755 khoảng tồn, 40 cửa hàng, 2.326 mã hàng. Đối chiếu 123.928 khóa cửa hàng–mã hàng–kênh–ngày có bản ghi bán hoặc trả, mỗi khóa tính một lần. Giả định khoảng ngày bao gồm hai đầu, từ chối khoảng trùng, không kéo dài qua khoảng trống. Có 79.665 khóa khớp tồn dương, 10.530 khớp tồn 0, 867 khớp tồn âm và 32.866 thiếu khoảng khớp. Bảo toàn giá trị âm và trạng thái chưa biết.
- Không ghép hai bộ với nhau, với FreshRetailNet hoặc camera. Không tạo nhãn theo giờ từ các bảng ngày. [50K](https://huggingface.co/datasets/Dingdong-Inc/FreshRetailNet-50K) và [LT](https://huggingface.co/datasets/Dingdong-Inc/FreshRetailNet-LT) do Dingdong-Inc cung cấp theo CC BY 4.0. SmartStore chuyển dữ liệu giờ thành các dự báo và so sánh hồi cứu.

## Tái lập số liệu

Ngoài Node 24 cần Python 3.12 x64 và môi trường theo lockfile. Dùng thư mục nghiên cứu tách biệt ngoài Git. Có thể bỏ qua bước tạo môi trường nếu đã có .venv tương ứng. Không cần khóa truy cập.

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install --only-binary=:all: -r requirements/retail-intelligence.lock.txt
$env:SMARTSTORE_POLICY_ROOT = 'D:\SmartStore_Runs\retail-morning-policy-v3\study'
$env:SMARTSTORE_V3_ROOT = 'D:\SmartStore_Datasets\SmartStore-v3'
npm run retail:morning -- verify
```

Lệnh verify kiểm tra và tái tạo cả [báo cáo ngày](daily.json) và [báo cáo giờ](hourly.json), so sánh cả checksum quyết định. Không ghi đè tệp nguồn hay báo cáo. Có thể chạy riêng daily hoặc hourly. Trên Linux cần thêm SMARTSTORE_PUBLIC_RETAIL_ROOT và SMARTSTORE_PUBLIC_LT_ROOT trỏ đến hai thư mục ngoài Git kết thúc bằng FreshRetailNet-50K và FreshRetailNet-LT. Các nguồn có sẵn được tái sử dụng nếu digest khớp. Tạo checkpoint mô hình trong study nếu chưa có. Chỉ tải hai bản train 50K và LT theo manifest cũ nếu máy chưa có.

[Ngân sách](../../../configs/storage/project-datasets.json) dành riêng 40.000.000.000 byte đã cấp và bổ sung 10.000.000.000 byte cho dữ liệu mới ở SMARTSTORE_V3_ROOT. Ba tệp C/D chiếm 14.646.325 byte. Mọi tệp trong thư mục này, kể cả tệp dở dang, đều được tính. Giữ dự phòng trống 1.500.000.000 byte. Bộ tải chỉ kiểm soát phần bổ sung. Không đo tổng checkout Windows, không sửa các giới hạn con của PhysicalAI và staging.

## Bằng chứng chạy cục bộ

- Tái lập hai báo cáo khớp hoàn toàn. Python và Node khớp quyết định. Không trùng đợt hoặc vượt 10 lượt.
- Kiểm thử v3 đạt 4/4 Node và 4/4 Python. Unit 94/94, contracts 19/19 và evidence state 85/85. Manifest có 18 cảnh báo metadata và calibration hiện hữu.
- Các bộ kế thừa dùng checkout sạch, thiếu một số chỉ mục tùy chọn của v1/v2. Node allocation 13 đạt, 35 bỏ qua. Retail intelligence 15 đạt, 9 bỏ qua. Python allocation 13 đạt, 3 bỏ qua. Frontend 59 đạt, 15 bỏ qua. Các bộ này có kiểm thử trùng nhau.
- Build frontend thành công, còn cảnh báo chia chunk. Chromium headless trả 200 ở 320, 375 và 1.366 px, chuyển tuần đầu và cuối đúng số liệu, không tràn chiều rộng trang.
- Phạm vi RESEARCH_ONLY. realDataReplay riêng của cửa hàng vẫn NOT_RUN, groundTruthRelease BLOCKED, businessImpactRelease CANDIDATE_OR_BLOCKED. Không đặt hàng hay tạo phân công thật.

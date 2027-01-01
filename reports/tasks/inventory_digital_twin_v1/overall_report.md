# SmartStore · Multi-Source Inventory Digital Twin v1

**01/01/2027 · [Draft PR #19](https://github.com/nhat965/DALN_Sun/pull/19) · RESEARCH_ONLY**

Có thể mở `D:\SmartStore_Demos\Mo_SmartStore_Inventory_v1.cmd` trên máy Windows đã chuẩn bị. Trong worktree, dùng `npm run retail:inventory:dev -- --open negative` để xem ngay trường hợp tồn âm. [Hướng dẫn demo và cài đặt](demo_guide.md) có các mã hàng, ngày chốt, thao tác, kết quả quan sát và giới hạn của từng ví dụ.

**Kết luận cho người quản lý**

1. **Kiểm tra độ đầy đủ của sổ trước khi đặt hàng.** Set D có 32.866 khóa ngày bán không có khoảng tồn tương ứng. Set C có dấu hiệu thay đổi theo lịch chốt sổ. Giao diện cho phép đi từ một cảnh báo đến dòng gốc và lý do đang giữ quyết định.
2. **Giữ P0 làm mặc định.** Trong tám tuần LT, P5 tăng 1.112 lượt báo sớm và giảm 8.428 báo sai so với P0 tại K = 10. P5 giữ cơ hội buổi sáng tốt hơn P3, đồng thời báo sai nhiều hơn P3 10.010 lần. Chưa có kỳ xác nhận độc lập.
3. **Dùng mô phỏng để so sánh giả định.** Trong bài toán VN2, quy tắc dựa trên lịch sử giảm tổng điểm chi phí 24.000 cent và để thiếu thêm 773 đơn vị. Khoảng tin cậy của chênh lệch chi phí còn chứa 0. Chưa có bằng chứng tiết kiệm thực.
4. **Chưa gắn kệ thật.** Số dư cửa hàng và trạng thái kệ là hai phép đo riêng. Có thể thử điều kiện gắn vị trí bằng kịch bản R12 tổng hợp và xem điểm chú thích trên ảnh kệ công khai.

## 1. Điểm xuất phát và đường tích hợp

Các PR [#15](https://github.com/nhat965/DALN_Sun/pull/15), [#16](https://github.com/nhat965/DALN_Sun/pull/16), [#17](https://github.com/nhat965/DALN_Sun/pull/17) và [#18](https://github.com/nhat965/DALN_Sun/pull/18) tạo chuỗi phụ thuộc từ bộ máy bằng chứng qua d77, phân bổ theo giờ và kiểm tra buổi sáng. Khi chọn nền, các PR còn mở. Đã xác minh HEAD #18 là `6c84985cfd29af35e787baecee9758976231ba45` và [lần CI được báo cáo](https://github.com/nhat965/DALN_Sun/actions/runs/53081463053). Tạo worktree riêng để giữ nguyên thay đổi chưa commit trong checkout chính.

Trước #19 đã có tổng hợp C/D, chưa có đường truy vấn từ mã hàng về trạng thái từng kỳ, công việc và mô phỏng ngay trong giao diện. Bản này mở rộng bộ giảm trạng thái, bộ quyết định, liên kết cảnh báo và công việc, máy chủ loopback và ứng dụng React hiện hữu. Python xác minh nguồn, lập chỉ mục và chạy nghiên cứu. Node đọc đúng phân vùng SQLite, tạo quan sát, tái dựng trạng thái có bằng chứng, cung cấp API `/retail/inventory/v1/` và tính kịch bản. Trình duyệt chỉ lấy phạm vi đang xem. [Thiết kế, công thức, API và giới hạn](architecture_decisions.md).

**Triển khai và đo lường**

| Phạm vi | Trạng thái | Căn cứ |
|---|---|---|
| Sổ C/D, chỉ mục, truy vấn lịch sử, bất thường và hàng đợi | IMPLEMENTED · EXECUTED · VERIFIED | Đối chiếu nguồn gốc, cardinality, thứ tự phát lại và phép tính SQL riêng |
| Giao diện tiếng Việt, CLI, trình mở Windows | IMPLEMENTED · VERIFIED | Chọn cửa hàng và SKU, hậu kiểm, mô phỏng, khôi phục, thay đổi bộ lọc và lỗi nguồn trên Chrome |
| Dự báo lượng bán, rủi ro số dư và tín hiệu công bố | EXECUTED · MEASURED · EXPLORATORY | Ba cửa sổ thời gian mỗi bảng ngày hoặc tuần, thêm thử nghiệm theo phút |
| P0–P5 và nghiên cứu giữ lượt | RETROSPECTIVE_ONLY | Có dữ liệu LT cũ, xác nhận độc lập BLOCKED_DATA |
| Nhập hàng, luân phiên kiểm tra, thay nhịp đọc | SIMULATION_ONLY | Có đối chiếu đầu vào và đầu ra, chưa biết phản ứng thực tế khi can thiệp |
| Hình học, ánh xạ và kiểm tra kệ | IMPLEMENTED cho ví dụ tổng hợp · BLOCKED_EVIDENCE ngoài thực địa | Thiếu quyền, geometry, calibration, phiên, mốc và vị trí sản phẩm cùng cửa hàng |
| Nhu cầu bị che khuất, sổ đủ mọi dòng, hiệu quả sau xử lý | BLOCKED_DATA | Thiếu nhãn nhu cầu, nhận hàng, điều chuyển, xử lý trả, hao hụt và kết quả công việc |
| Triển khai cửa hàng, đặt hàng và gửi thông báo thật | NOT_RUN | Ngoài phạm vi cho phép |

`VERIFIED` ở đây chỉ áp dụng cho phép đối chiếu nêu trong cùng hàng. Độ đúng vật lý, doanh thu và tác động quản lý cần nguồn xác nhận riêng.

## 2. Nguồn công khai, quyền sử dụng và dung lượng

[Danh mục 13 nguồn](dataset_inventory.json) lưu phiên bản, giấy phép, tệp, SHA-256, trường, khoảng thời gian, phạm vi sử dụng và giới hạn. [Nhật ký tìm nguồn](dataset_discovery.json) ghi 68 nhóm được sàng lọc, 147 mục truy vấn metadata và các lần không xác minh được. Không tính lại một lịch sử chỉ vì có nhiều bản công bố.

| Nguồn và phạm vi đã chạy | Mục đích hợp lệ |
|---|---|
| LemeBase Set C và D, đối chiếu công bố Zenodo và Mendeley | Số dư, lượng bán, khoảng hiệu lực, dấu hiệu cần kiểm tra |
| Set A và VN2, 67 cửa hàng, 599 cặp, 98.835 tuần–cặp | Dự báo, cờ khả dụng, đơn hàng và lượng đang chuyển theo luật cuộc thi. Đây là một lịch sử. |
| Test-shop, 415.272 tuần–mã, 2.904 mã | Số bán, 356.485 số dư sổ có dữ liệu, thử chuyển tập. Một cửa hàng với lịch đã dịch. |
| Bhagwati, 2.184 ngày–mã, 24 mặt hàng | Độ nhạy theo lô và chu kỳ cung ứng. Không có ngày thực nhận hoặc tồn đầu. |
| RestockCheck, 818 cửa sổ ở 22 điểm có sự kiện trong 31 điểm theo dõi | Nhịp đọc trạng thái kênh nhận hàng. 810 cửa sổ đã đóng, 8 còn mở khi kết thúc. |
| Áo khoác, 2.577 dòng, 819 mã | Độ nhạy theo cỡ và ngày ghi mua. CC BY-NC-SA 4.0, chỉ nghiên cứu phi thương mại. |
| AgriShelf v4, 2.454 tệp nhãn được phân loại | Rà soát chú thích theo pixel. Không có nhãn hết hàng theo SKU. |
| FreshRetailNet-50K và LT | Kế thừa mô hình d77, dữ liệu train, cờ theo giờ và bộ đánh giá v3. Số bán chuẩn hóa. |
| NHI Đài Loan, 122 bản công bố ban đầu và 366 bản bổ sung, lần lượt 83 và 245 mốc nguồn riêng | Kiểm tra độ trễ, bản đăng lại, số dư theo phút và dự báo số dư công bố về 0. Open Government Data License 1.0. |
| Canadian Grain Commission, 219.182 dòng CSV, 52 bảng tuần, 4 tỉnh, 15 nhóm hàng | [Đối chiếu tồn, nhập, xuất](commercial_flows.json) theo tấn. Hậu kiểm bản cuối vụ. Giấy phép mở của Canada cho CSV, kiểm tra bảng tuần phi thương mại. |

M5, Favorita, Rossmann và hai bộ UCI phù hợp cho một số bài toán bán hàng. Thiếu nhãn tồn thích hợp để xác nhận P5. Một số bảng có tên liên quan ERP hoặc nhập hàng dùng số liệu tổng hợp, kết quả mô hình hoặc không xác minh được nguồn và quyền. SKU-110K, RPC, Products-10K và D2S không cung cấp quan hệ vị trí kệ–sổ trong phạm vi cần thử. Retail Shelf Void Detection còn vướng giấy phép. Giữ MMPTRACK và Perceive trong phạm vi không gian riêng. GroZi chưa xác minh được, truy vấn Harvard Dataverse và OpenML trả lỗi, một số truy vấn DataCite hết thời gian. Không coi các truy vấn lỗi là bằng chứng nguồn không tồn tại.

**Dung lượng.** Đã đọc 1.982.669.221 byte thuộc các nguồn tích hợp, gồm cả bản gốc C/D và bản tin đăng lại. Thêm 1.430.607 byte chỉ để sàng lọc ECO5RD, CEMADOJA và CGC, tổng cộng 1.984.099.828 byte nội dung, chưa tính metadata và các lần truyền lại. Giữ 1.717.767.255 byte đầu vào. Dùng lại 421.834.865 byte train FreshRetailNet. Tại mốc kiểm kê 18:25:45 UTC, 01/01/2027, tổng logic 47.528.129.403 trên 50.000.000.000 byte, còn **2.471.870.597 byte** trong các vùng được tính. Dung lượng vật lý chỉ có cận dưới do 535 tệp cũ thiếu thông tin cấp phát. [Kiểm kê và cơ chế giữ ngân sách](storage.md).

**Kiểm tra thêm dữ liệu nhập và xuất.** Cổng Dominica mô tả ECO5RD có nhập, xuất và số dư. Trong ba tệp CSV, JSON và XLSX đọc thử, chỉ xác định được trường số dư. Tên quý của tệp tải cũng khác đường dẫn. Ở Đại học Brasília, từ điển số tồn có mô tả vật tư, còn yêu cầu cấp phát có giá trị tiền, thiếu lượng thực xuất và khóa SKU đủ để ghép. Với eLMIS Côte d’Ivoire, chưa xác minh quyền dùng ngoài cuộc thi và số 0 có thể do không báo cáo. CEMADOJA thiếu số lượng luân chuyển. Các trang ePoS của Kerala và Punjab cần quyền từ NIC. LemeBase B sử dụng dữ liệu tổng hợp nhân tạo. Không đưa các nguồn này vào sổ. Với [nguồn giá nhiên liệu của Pháp](https://www.prix-carburants.gouv.fr/rubrique/opendata/), mới kiểm tra tài liệu và metadata theo Licence Ouverte 2.0. Ngừng bán có thể là ngừng phân phối. Thiếu chuỗi bán và nhãn tạp hóa tương thích để xác nhận P5. Không tải bảng dữ liệu.

## 3. Thực nghiệm 1–3 · Tái dựng, đối chiếu và bất thường

### Từ dòng gốc đến số dư

Đối chiếu đúng thứ tự trên các trường quy định của [Zenodo 19784493](https://doi.org/10.5281/zenodo.19784493) và [Mendeley 27x8mjm8k4 v1](https://doi.org/10.17632/27x8mjm8k4.1). **902.363 dòng được ghép, 0 dòng khác trên các trường đối chiếu**, không thiếu đối tác. Điều này xác minh phép chuyển dữ liệu. Số dư tại cửa hàng vẫn cần kiểm đếm. [Bằng chứng](source_validation.json).

Một quan sát thuộc đúng dataset, revision, cửa hàng, SKU, kênh và phạm vi vị trí. Bộ giảm áp dụng cả mốc kinh doanh và mốc biết, sắp xếp ổn định, khử sự kiện gửi lặp, giữ xung đột và khôi phục từ checkpoint. Với nguồn thiếu thời gian công bố, dùng giả định dữ liệu có sẵn khi chốt kỳ. Giá trị thiếu, số 0, lỗi thời, chưa xác minh, suy luận và mô phỏng tách riêng. Bản ghi đến sau kỳ đã chốt cần phát lại tiền tố bị ảnh hưởng.

Sổ tính chênh lệch giữa hai số dư liền kỳ rồi trừ dòng ròng đã biết. Các thành phần gồm nhận, trả về kho, chuyển vào, bán, chuyển ra, hủy, ghi giảm và điều chỉnh có dấu. Thành phần chưa biết giữ trống. Không tự cộng hàng trả vào kho. Không có dữ liệu về luồng thì phần dư cũng để trống. `PARTIAL` cho biết chỉ đối chiếu được một phần, kể cả khi phần dư bằng 0.

### Set C · theo ngày

[Toàn bộ phép tái dựng](inventory_reconstruction_metrics.json) từ 31/12/2023 đến 20/04/2026 trên 29 cửa hàng, 338 SKU, 851 cặp.

| Phép đo | Kết quả |
|---|---:|
| Dòng đọc và số dư hợp lệ | 491.857 |
| Khóa cửa hàng–mã–ngày trùng, dòng bị loại, tồn âm | 0 |
| Trạng thái giữa ngày đầu và cuối từng cặp | 586.084 |
| Ngày thiếu nội bộ | 94.227 |
| Độ phủ giữa hai mốc của từng cặp | 83,92% |
| Độ phủ nếu kéo tới cuối toàn bảng, 692.978 ngày–cặp | 70,98% |
| Số dư 0, số dư dương có nguy cơ thấp hơn ngưỡng | 18.129 và 1.811 |
| So sánh hai kỳ liền nhau | 489.439 |
| Không thay đổi, tăng, giảm | 442.642, 12.253, 34.544 |
| Có thể đối chiếu một phần, không biết dòng, thiếu số dư liền kỳ trên các ngày có báo cáo | 488.497, 942, 2.418 |
| Phần dư âm, dương và bằng 0 khi tạm so 1:1 | 33.214, 12.975 và 442.308 |

`latest_on_hand` bất biến theo cặp nhưng khác số dư ngày ở 472.164 dòng. Loại khỏi quyết định. 715 dòng trả có lượng âm. 273 dòng có cờ trả kèm lượng ròng không âm cần tách chứng từ. Trong 887 dòng tồn 0 với lượng có dấu dương, 885 còn là bán rõ sau phân loại. Có thể giao dịch diễn ra trước khi chốt hết. Trong 10.049 cờ kiểm toán nguồn, 1.026 trùng ít nhất một dấu hiệu trong phép đo, 842 trùng bán khi tồn 0. Chưa có định nghĩa nhãn chung để tính độ chính xác phát hiện sự cố.

**Phát hiện ảnh hưởng trực tiếp đến quyết định.** Chỉ 1.234/28.309 cặp ngày có bán đủ điều kiện khớp mức giảm 1:1. Giả thuyết hệ số theo lịch Chủ nhật khớp 24.147 trường hợp. Với bán được ghi rõ bằng 0, có 11.109/13.780 biến động vào Chủ nhật cuối tháng so với 6.826/395.308 ở các ngày ngoài Chủ nhật. Có 1.500/1.567 đợt thiếu nội bộ bắt đầu vào Chủ nhật cuối tháng. 485 chuỗi còn thiếu ở biên cuối. Đây là dấu hiệu cần xác minh cách cộng số dư, lịch xuất báo cáo và đơn vị. Chưa có căn cứ chia lại số dư hoặc quy trách nhiệm. [Kiểm tra lịch](calendar_check.json) · [Đối chiếu lượng bán](sales_alignment.json) · [Khoảng ngưng báo](staleness.json).

### Set D · tra khoảng theo cửa hàng, mã và kênh

Từ 01/06/2025 đến 24/04/2026 có 40 cửa hàng, 2.326 SKU. [Kết quả hai cách tính](reconciliation_metrics.json) trùng checkpoint #18 với quy ước tính cả hai đầu. Không bung lịch tới năm 9999 và không dùng ngày kết thúc tương lai làm đặc trưng.

| Phép đo | Kết quả |
|---|---:|
| Dòng bán trước và sau nối | 125.751 và 125.751 |
| Khoảng tồn, trong đó kết thúc mở | 284.755 và 22.701 |
| Khoảng âm, khoảng 0 | 1.380 và 13.869 |
| Khoảng sai, chồng lấn, dòng bị loại | 0 |
| Khoảng trống giữa các khoảng, tổng ngày trống | 8.607 và 299.671 |
| Khóa bán riêng biệt, trong đó nhiều dòng | 123.928 và 1.823 |
| Khóa tồn dương, 0, âm | 79.665, 10.530, 867 |
| Thiếu khoảng, trong đó có số bán dương | 32.866 và 32.796 |
| Tỷ lệ ghép được | 73,48% |
| Nếu loại ngày kết thúc, số khóa thiếu | 39.914 |

Trong 73.252 khóa bán dương rõ ràng có hai số dư liền kỳ, 71.295 khớp mức giảm bằng lượng bán. Mức này hỗ trợ kiểm tra theo số dư cuối ngày, vẫn thiếu chứng từ cho những luồng khác. Trong 32.796 khóa thiếu có bán, 3.608 chưa từng thấy khoảng trước đó và 29.188 bị ngắt. 28.076 khóa bị ngắt ngay sau một ngày có số dư. Trong 28.781 khóa bị ngắt có đủ bảy ngày theo dõi, 26.784 chưa thấy số dư trở lại. Giữ nguyên giá trị chưa biết tại ngày thiếu ngay cả khi sau đó có báo cáo.

### Thử phương trình khi nguồn công bố cả lượng nhập và lượng xuất

[Canadian Grain Commission](https://open.canada.ca/data/en/dataset/4c513dab-cdd0-471d-80f8-7da9f06fa654) có thông tin còn thiếu ở Set C/D nhưng ở cấp tỉnh. Hậu kiểm bản cuối vụ 2024–2025 cho phép thử công thức cân bằng. Không dùng kết quả đó để lấp chỗ trống của sổ bán lẻ. [Phạm vi và phiên bản](architecture_decisions.md) · [Kết quả theo tỉnh và nhóm](commercial_flows.json) · [Cách xem tuần có mâu thuẫn](demo_guide.md).

**RETROSPECTIVE_ONLY · EXPLORATORY.** Đối chiếu 9.360 khối lượng trong CSV với ô tương ứng của 52 bảng tuần. Tất cả trùng số, cùng một nhà công bố. Tái dựng 3.120 trạng thái tuần và 60 trạng thái của phép thử kỳ gộp. Phép tính số nguyên độc lập và phát lại đảo thứ tự có bản ghi lặp đều khớp 3.180 trạng thái. Không có căn cứ xác nhận số dư vật lý.

| Phạm vi | Số trường hợp | Diễn giải |
|---|---:|---|
| Không đủ điều kiện thường kỳ | 300 | 60 thiếu số đầu vụ, 180 giữ để xác minh ba tuần 48, 51, 52 và 60 thiếu tồn đầu đáng tin cậy ở tuần 49 |
| So được hai số chốt và hai luồng | 2.820 | 1.440 khớp tuyệt đối, 685 có chênh lệch trong ±200 tấn, 695 vượt biên giả định, gồm 359 dương và 336 âm |
| Có nhập hoặc xuất dương trong nhóm đủ điều kiện | 1.969 | Chỉ 630 khớp tuyệt đối. Có 810 lần khớp ở nhóm 851 không ghi nhận chuyển động. Cần tách hai nhóm khi đánh giá. |
| Phép thử gộp 21–31/07/2025 | 60 | 29 khớp, 14 trong biên và 17 vượt biên. Không cộng thêm vào mẫu tuần. |

Nếu cả bốn con số đều làm tròn đến 100 tấn gần nhất thì sai lệch do làm tròn có thể đạt 200 tấn. Chưa có xác nhận về mô hình sai số. Dùng cả nhập và xuất, độ lớn bình quân phần chưa giải thích là 729,54 tấn, so với 6.338,30 tấn nếu chỉ nhìn thay đổi tồn. Có 1.624 lần giảm độ lớn, 985 lần bằng và **211 lần tăng**. Chưa biết các luồng khác và điều chỉnh, kể cả khi số liệu khớp. Có 755 việc đối chiếu sổ và 180 việc kiểm tra mâu thuẫn ở mẫu thường kỳ. Không suy ra có thất thoát hay sai phạm.

**SIMULATION_ONLY.** Thử ẩn từng nguồn trên 2.880 mốc có hai số chốt và luồng. Với lúa mì Manitoba tuần 20, biến động tồn −1.600 tấn, nhập trừ xuất −3.000 tấn, còn +1.400 tấn chưa giải thích. Khi ẩn nhập, phần dư thành +102.400. Khi ẩn xuất, phần dư thành −102.600. Hướng dẫn quản lý phù hợp là kiểm tra độ đầy đủ và phạm vi ghi nhận của từng luồng trước khi kết luận.

### Sàng lọc và công việc

[Phân tích dấu hiệu](anomaly_analysis.json) tính theo kỳ, các nhóm có thể chồng lấn. Set D có 10.505 khóa vừa bán vừa ghi nhận 0, 221 phần dư âm và 3.191 dương. Set C có 235.560 kỳ bán chậm, 242.941 kỳ có khả năng dư và 213 kỳ hết lặp lại. Mức bán 0 chỉ có ý nghĩa khi nguồn thực sự ghi 0. Tỷ lệ cao ở Set C và nghi vấn thang đo là lý do giữ kiểm tra dư hàng ở ưu tiên thấp. Các nhóm xung đột nhiều nguồn, chồng khoảng và kệ trống trái với sổ chỉ được kiểm chứng bằng trường hợp có kiểm soát.

Một việc chính gắn với nguồn, cửa hàng, mã, kênh, ngày và ảnh chụp trạng thái. So sánh lần lượt thời hạn, yêu cầu giữ, mức nghiêm trọng và tỷ lệ lượng thiếu có điều kiện. Xử lý cùng hạng bằng thứ tự ổn định. Không cộng lượng hàng, ngày, điểm dự báo và xác suất vào một chỉ số. Ưu tiên kiểm tra nguồn khi số liệu thiếu, âm, cũ hoặc mâu thuẫn. Hướng dẫn kiểm đếm, kiểm tra vị trí hoặc xem lại bổ sung chỉ mở khi có bằng chứng tương ứng. Công việc chưa phân công. Chưa tích hợp luồng xác nhận hoàn thành hay đo hiệu quả sau can thiệp.

[Thử luân phiên](queue_rotation.json) tính 692.978 ngày–cặp C và 14.635.042 ngày–mã–kênh D trong phạm vi có hạn. K = 10, chỉ tuần đủ bảy ngày, giữ ưu tiên và mọi lần xuất hiện đầu trong danh sách gốc. C tăng số việc riêng biệt cộng theo tuần–cửa hàng từ 81.047 lên 82.856, D từ 27.982 lên 64.465. Trong 37.074 lượt nhắc D bị thay, 34.414 trở lại hôm sau, 257 trở lại muộn hơn, 1.077 chưa trở lại trước cuối tuần và 1.326 ở ngày biên. Chưa biết nhân viên đã xử lý gì. Không tự đổi thứ tự mặc định.

### Hậu kiểm công việc sau bảy ngày

**RETROSPECTIVE_ONLY.** Đã đối chiếu số tồn tại 259.126 lượt việc đến hạn ở C và 884.177 ở D. Thứ tự toàn bộ 37.081 ngày–cửa hàng khớp danh sách đã lưu, kể cả 1.471 ngày không có việc. Một mã có thể góp nhiều lượt. Không coi các cửa sổ chồng nhau là các mẫu độc lập. [Giao thức](../../../configs/research/inventory-work-review-v1.json) · [Kết quả theo hạn mức, hạng, cửa hàng và lý do](work_review.json).

| Nguồn, K = 10 | Lượt đề xuất | Đủ bảy ngày | Có dòng tồn khác hoặc lần đầu có số | Cùng việc lại đến hạn | Lại đến hạn mà không có dòng khác | Cả tuần thiếu số |
|---|---:|---:|---:|---:|---:|---:|
| C | 139.701 | 138.730 | 117.211 | 113.464 | 21.070 | 21.519 |
| D | 122.555 | 119.755 | 9.259 | 110.007 | 102.823 | 5.621 |

Bốn cột cuối tính trên cửa sổ đủ bảy ngày, có thể trùng nhau. Mỗi cột chỉ đếm một lần mỗi mốc gốc. Ở C, cả 21.070 lượt lặp chưa có dòng mới đều liên quan dữ liệu cũ. Ngay ngày sau mốc, 104.866/116.635 dòng thay thế vẫn ghi cùng số. Ở D, 102.566/102.823 lượt lặp chưa có dòng mới còn đọc được số dư từ chính khoảng cũ ở ít nhất một ngày. 257 lượt còn lại thiếu số suốt tuần. Cần xem thời điểm ghi nhận và chứng từ mới trước khi coi một lượt nhắc là lần kiểm đếm khác.

Đã so 148 danh sách và 10 việc được chọn riêng với số liệu ở đúng ngày, gồm 6.360 trạng thái. Một ví dụ dự báo chuyển trạng thái không sinh việc tại mốc. Không gán kết quả cho ca này. Phép kiểm trên Chrome gồm 43 nhóm thao tác, 372 yêu cầu và 73 ảnh. Màn hình từ chối phản hồi thử đổi số dư, chuyển lại đúng hàng đợi sau khi mở một ngày và giữ trạng thái việc mở. [Dùng hậu kiểm](demo_guide.md) · [Bằng chứng](test_evidence.json).

### Khi lượt kiểm tra bị chiếm bởi cùng một số dư

**SIMULATION_ONLY · EXPLORATORY.** Toàn kỳ D, 27.491/32.796 lượt có bán nhưng thiếu khoảng tồn nằm ngoài mười việc đầu ngay trong ngày. Trong số đó, 27.479 lượt có cùng mức ưu tiên và cùng tỷ lệ chưa biết với một số dư 0 trong danh sách. Không thể coi tất cả các lượt này là hoán đổi được. [Giao thức đăng ký](../../../configs/research/inventory-inspection-priority-v1.json) sau khi xem kết quả luân phiên và ví dụ STR-1006. [Kết quả và phân bố hạng theo lý do](inspection_priority.json).

**K = 10**, 40 cửa hàng, 1.840 tuần đủ bảy ngày, 12.880 ngày–cửa hàng, 868.387 lượt đến hạn. Trong đó có 32.493 lượt có bán thiếu số tồn. Các phương án đều đề xuất 120.476 lượt. Hai cột cuối cộng số khác nhau trong từng tuần của từng cửa hàng. Một cặp SKU–kênh có thể tương ứng nhiều loại việc.

| Phương án | Có bán thiếu số tồn | Có bán tồn âm | Có bán tồn 0 | Việc khác nhau | Cặp SKU–kênh |
|---|---:|---:|---:|---:|---:|
| Mặc định | 5.237 | 143 | 2.594 | 27.982 | 25.668 |
| Luân phiên giữ lý do | 5.237 | 202 | 2.594 | 64.465 | 62.073 |
| Luân phiên mở rộng, ít ràng buộc hơn | 14.631 | 353 | 6.060 | 99.950 | 94.667 |
| Ưu tiên có bán, thiếu số, âm hoặc 0 | 10.127 | 341 | 4.738 | 64.692 | 61.618 |
| Chỉ ưu tiên có bán thiếu số tồn | 11.710 | 202 | 2.594 | 64.667 | 62.282 |

So với luân phiên giữ lý do, ưu tiên ba nhóm có bán đổi 7.173 lượt trên 4.263 ngày–cửa hàng. **Thêm 4.890 lượt thiếu số tồn**, 2.144 lượt có bán tồn 0 và 139 lượt có bán tồn âm. Có 7 việc vốn sẽ được đề xuất muộn hơn. Trong những việc kiểm tra số dư 0 bị dời, chỉ 234 xuất hiện lại muộn hơn trong tuần. 6.939 việc không có đề xuất nào trong cùng tuần, gồm 416 việc bị dời vào ngày cuối. Số việc khác nhau tăng ròng 227, số cặp SKU–kênh lại giảm 455. Cả 40 cửa hàng giảm số cặp khi cộng các tuần riêng.

Nếu chỉ ưu tiên thiếu số tồn, tăng 6.473 lượt kiểm tra nguồn và 209 cặp. Có 6.271 việc kiểm tra số dư 0 bị dời không xuất hiện trong tuần. Dù cả 40 cửa hàng tăng tổng số cặp theo tuần, vẫn có một tuần–cửa hàng giảm. Phương án luân phiên mở rộng có độ phủ cao nhất trong bảng nhưng ít điều kiện bảo vệ hơn. Không có số đo thời gian kiểm đếm, mức thiệt hại do bỏ qua từng việc hay xác nhận của nhân viên để chọn thay mặc định.

**Độ nhạy.** K = 5 và 20, số lượt có bán thiếu số tồn tăng lần lượt 2.975 và 6.214 ở phương án ba nhóm, 4.346 và 7.220 khi chỉ xét thiếu số tồn. Báo cáo tách 80 tuần không đầy đủ với 240 ngày–cửa hàng và 15.790 lượt đến hạn. Tại K = 10, trong 303 lượt có bán thiếu số tồn ở phần biên, luân phiên giữ lý do đề xuất 68, ưu tiên ba nhóm 141 và ưu tiên thiếu số tồn 153.

**Sửa sau rà soát.** Lần đầu đã kiểm tra khoảng tồn và giao dịch hai ngày nhưng bỏ sót cờ bất thường ngày trước của mã luân phiên bị dời. Cờ hết hàng lặp có thể vừa rời khỏi cửa sổ thời gian. Sửa tại `6b86068`, dựng lại từ cùng chuỗi 884.177 lượt. Ở K = 10 số lượt đổi giảm 14 mỗi phương án, số lượt thiếu tồn thêm ở phương án ba nhóm giảm từ 4.896 xuống 4.890. Không đổi giao thức hay lịch sử của các đối chứng. Đã đối chiếu 33.600 tiền tố sau khi cắt dữ liệu tương lai, 41 phản hồi, 918 liên kết quyết định và 6 liên kết so số trước và sau.

**Giới hạn của việc gộp nhắc lại.** Sau khi tính xong phương án ba nhóm, có 50 trường hợp có bán từng được đề xuất trong tuần nhưng chưa có lượt ở ngày đang xét, 11 trường hợp số đã đổi, trong đó 9 số tồn âm hơn. Đây là phân tích bổ sung, không khẳng định cả 50 đều có thể được chọn. [Mở ca có số thay đổi](demo_guide.md) để xem từng lý do và việc bị dời. Quy tắc này tách khỏi bài toán P0–P5 theo giờ.

## 4. Thực nghiệm 4 · Dự báo và chuyển tập

[Giao thức](../../../configs/research/inventory-forecast-v1.json) · [Kết quả theo thời gian, nhóm hàng và mức đầy đủ](forecasting_results.json)

**Lượng bán quan sát.** Tách ba cửa sổ theo thời gian cho mỗi nguồn, mở rộng lịch sử huấn luyện, chỉ dùng nhãn kết thúc trước hoặc tại mốc chốt đầu tiên. Giữ riêng cửa hàng và SKU theo hàm băm trước khi tính đặc trưng gộp. Test-shop chỉ có một cửa hàng. So sánh với dự báo 0, lần cuối, cùng mùa, trung bình trượt, san bằng mũ, cùng thứ khi phù hợp, Croston-SBA, LightGBM Poisson, hai bước và phân vị. Bảng chỉ so các điểm có kết quả cho tất cả phương pháp. WAPE là tổng sai số tuyệt đối chia tổng bán quan sát.

| Nguồn, kỳ tới | Điểm chung | MAE thấp nhất, LightGBM trung vị | WAPE trung vị | MAE trung bình trượt | RMSE thấp nhất |
|---|---:|---:|---:|---:|---|
| C, 1 ngày | 82.284 | 0,0553 | 99,78% | 0,1055 | 0,3663 với tuổi lần nhận khai báo trễ một kỳ |
| C, 7 ngày | 77.928 | 0,3681 | 98,00% | 0,5061 | 1,0328 khi bỏ đặc trưng tồn |
| A, 1 tuần | 23.361 | 1,5405 | 54,93% | 1,7848 | 3,9887 với trung vị |
| Test-shop, 1 tuần | 113.256 | 4,5004 | 47,14% | 4,9770 | 17,9863 với san bằng mũ |

Ở C một ngày, dự báo 0 đạt MAE 0,0554. Trung vị vẫn dự báo thiếu tổng cộng 4.522,12 trên 4.558 đơn vị bán khi chỉ cộng các sai lệch thiếu. Mô hình Poisson có MAE cao hơn nhưng thiếu 4.122,94. Với hàng bán gián đoạn, một MAE thấp có thể dẫn đến kế hoạch thiếu hàng. Chưa đủ bằng chứng chọn trung vị làm đầu vào duy nhất.

- **Cửa hàng và sản phẩm giữ riêng.** Set A có 4.290 điểm thuộc nhóm cửa hàng giữ riêng. MAE trung vị 1,464 so với 1,674 của trung bình trượt. Trên 1.794 điểm thuộc SKU giữ riêng, lần lượt 0,989 và 1,090. Trong 111 danh mục có mẫu, 98 có MAE trung vị thấp hơn. Mã nhóm 200601 lại cao hơn 0,092. Các nhóm có thể giao nhau.
- **Ít lịch sử và tốc độ bán.** Ở C một ngày, nhóm có dưới bảy kỳ bán được ghi trong 28 kỳ có 1.596 điểm, MAE trung vị 0,071. Nhóm lịch sử khuyết là 0,079 so với 0,051 khi đủ. Nhóm bán nhanh chỉ có 105 điểm, MAE 0,439. Ở test-shop, nhóm bán gián đoạn là 0,590 so với 8,361 ở nhóm đều. Mức bán của hai nhóm rất khác nhau.
- **Độ bền và đặc trưng.** Che khoảng 20% lịch sử làm MAE Poisson của test-shop đổi từ 5,115 lên 5,701. Bỏ tồn ở C bảy ngày làm MAE tăng từ 0,514 lên 0,535 dù RMSE giảm. Đặc trưng giá hay tuổi lần nhận chỉ dùng trễ kỳ trong nghiên cứu. Không đưa chúng vào sổ hay biến ngày nhận thành lượng nhận.
- **Chuyển tập.** Dùng đặc trưng tuần tương thích đã chuẩn hóa theo lịch sử từng chuỗi, không nối ID. Mô hình test-shop áp vào A có WAPE 53,08% và 66,59%, mô hình huấn luyện tại A là 53,15% và 66,47% trên cùng 7.787 điểm mỗi kỳ. Chưa thấy lợi thế nhất quán. Lịch test-shop đã dịch.
- **Độ bất định.** Khoảng phân vị 10–90% có độ phủ thực 94,66–96,10% trên C một ngày, 91,82–93,15% trên C bảy ngày, 88,74–91,61% trên A và 91,12–92,14% trên test-shop. Mức danh nghĩa 80% chưa khớp. Xem độ rộng, sai số pinball, MASE khi mẫu số có nghĩa và phân tích dự báo thiếu ở từng lần đánh giá.

**Nhu cầu tiềm ẩn.** Bán khi hết hàng có thể bị giới hạn. Chỉ dùng bán ghi được làm cận dưới có điều kiện, và thử che bớt lượng bán ở những ngày có số dư dương. Ví dụ cửa sổ đầu C có 860 kỳ bị gắn cờ và có số bán, chỉ 223 đủ lịch sử so sánh theo quy tắc đã đặt. Phép thử che bớt có nhãn bán gốc, chưa có nhãn lượng khách muốn mua khi thực sự hết. Giữ `BLOCKED_DATA` cho tuyên bố độ chính xác nhu cầu tiềm ẩn.

**Rủi ro theo nguồn.** Đích là lần báo số dư 0 kế tiếp với C và test-shop, cờ thiếu khả dụng tuần kế với A. AP của mô hình lần lượt trong các khoảng 0,0289–0,0938, 0,1168–0,1668 và 0,0140–0,0685. Hiệu chỉnh Platt không ổn định qua thời gian. Ví dụ Brier ở C giảm từ 0,000793 xuống 0,000786 trong kỳ đầu rồi tăng từ 0,000821 lên 0,000869 trong kỳ cuối. Giữ điểm gốc khi phát lại, chỉ để tham khảo.

**Set D.** Chọn các khóa có bán dương rõ ràng và số dư dương ở mốc chốt. Trong 13.398 điểm, 13.231 có nhãn số dư hợp lệ ngày sau, 63 về 0. LightGBM đạt AP 0,048696 so với 0,008837 khi chỉ dùng số dư. Tại ngưỡng chọn trước từng lần đánh giá, 338 cảnh báo có 18 đúng, precision 5,33%, recall 28,57%. Brier 0,004762 kém hơn 0,004749 của quy tắc số dư. Một nhãn âm bị loại và 166 nhãn vắng. Hai nhãn chưa biết nếu rơi đúng trường hợp đã có thể đảo thứ tự Brier. [Giới hạn do thiếu nhãn](balance_sensitivity.json). Sau thay đổi mã dùng chung, [đối chiếu nghiên cứu đã khóa](study_inputs.json) khớp 72.630 dòng đặc trưng, ba mô hình và 13.398 điểm gồm cả giải thích. Không sửa bộ đánh giá cũ.

**NHI theo phút.** [Nguồn chính thức](https://data.gov.tw/dataset/116285) và [kho công bố lại](https://github.com/kiang/pharmacies). Hai phiên 09–11 giờ Đài Bắc ngày 23 và 28/03/2020. Trong 122 lần lưu có 39 lần trùng SHA-256. 501.372 dòng nguồn, 1.002.744 số dư, 6.444 mã cơ sở, hai mặt hàng. Chỉ giữ mã thay thế và các trường cần cho thời gian, số dư và truy xuất dòng.

- Huấn luyện ngày 23, thử ngày 28 và tách nhóm cơ sở. Dự báo **số dư tại bản tin thứ năm sau lần đang đọc**. Trong 597.770 điểm có 549.034 nhãn, 5.061 giá trị 0, 984 thiếu và 47.752 vượt cửa sổ. AP của LightGBM 0,3808, so với 0,0796 theo nhóm số dư và 0,0092 theo tỷ lệ nền. Trên 110.177 nhãn của nhóm cơ sở giữ riêng, AP là 0,4084 so với 0,0757. Hai mã riêng đạt 0,4054 và 0,2098.
- 6.009 đề xuất thuộc nhóm điểm cao nhất mỗi bản, 1.665 trường hợp khác nhau. 5.292 có kết quả, 2.193 đúng, 3.099 sai, 237 thiếu và 480 ngoài cửa sổ. Có 4.145 lượt đã xuất hiện trong năm bản trước. Hậu kiểm theo đợt riêng cho thấy 799/1.099 lần từ dương về 0 có cảnh báo, 1.558 lần ghi nhận trùng đợt. Trung vị khoảng báo trước đầu tiên 362 giây. Hai cách chấm có mẫu số và mục tiêu khác nhau.
- Đối chiếu cả 6.009 lượt qua API trước và sau bật hậu kiểm giữ nguyên bằng chứng, quyết định, cảnh báo và việc. Khi điểm đổi phiên bản, giữ số dư và bỏ cảnh báo cũ. Đây là phân phối theo hạn mức, không có POS. Không dùng kết quả này xác nhận P5. [Nghiên cứu chi tiết](intraday_results.json).

**Có nên ẩn nhắc lặp?** [Giao thức bổ sung](../../../configs/research/inventory-nhi-reminders-v1.json) khóa năm cách hiển thị trước khi chạy phép đối chiếu mới trên chính buổi đã nghiên cứu. Mẫu chính yêu cầu năm bản liên tiếp có số dư dương trước khi nguồn ghi 0. Vì vậy mẫu có 1.046 đợt, ít hơn 53 đợt so với cách chấm trước. Tính một lượt báo trước cho mỗi đợt nếu có trong năm bản liền trước, kể cả khi nhiều bản đề xuất cùng việc. Không bù lượt. [Bảng đầy đủ và ví dụ](intraday_reminders.json).

| Cách hiển thị | Lượt hiện | Đợt báo trước | Mất đợt so với gốc | Đợt báo muộn hơn |
|---|---:|---:|---:|---:|
| Danh sách gốc | 6.009 | 778 | 0 | 0 |
| Ẩn cặp đã có trong năm bản trước | 1.864 | 528 | 250 | 0 |
| Bỏ lặp khi đăng lại cùng số dư | 4.400 | 770 | 8 | 73 |
| Giữ thay đổi và nhắc toàn bộ mỗi năm bản | 4.331 | 759 | 19 | 59 |
| Như trên, giữ cả điểm tăng | 5.557 | 772 | 6 | 20 |

Lọc toàn bộ cặp vừa xuất hiện làm ẩn cả 1.551 lượt có số dư vừa thay đổi. Chỉ bỏ lặp khi đăng lại giảm 26,78% số lượt, vẫn có lúc cần xem 100 lượt trong một bản. Mất 6 đợt của loại người lớn và 2 đợt của loại trẻ em. Với 1.000 mẫu lấy lại theo 6.132 cơ sở, khoảng 95% cho tỷ lệ mất trên số đợt đủ điều kiện là 0,28–1,32%. Chênh lệch báo muộn trung vị 120 giây trong 73 đợt bị trễ. Khi đổi sang năm mốc nguồn riêng, độ dài cửa sổ thay đổi. Cả danh sách gốc và cách chỉ bỏ đăng lại đều bắt 774/996 đợt. Giữ nguyên danh sách gốc, chỉ cho mô phỏng cách nhắc. Chưa có ghi nhận thời gian nhân viên thực sự xử lý các lượt này.

### Kiểm tra mô hình và cách nhắc trên sáu buổi sau

[Giao thức](../../../configs/research/inventory-nhi-transfer-protocol-v1.json) đã chốt trước khi đọc số dư. Giữ mô hình 23/03, mười đặc trưng, mốc dự báo, nhóm cơ sở giữ riêng và nguyên tắc xếp hạng. Không huấn luyện lại. Lấy ba cặp thứ Hai và thứ Bảy, mỗi buổi 09–11 giờ theo giờ Đài Bắc. Tách cửa sổ theo ngày. Đây là một nguồn phân phối theo hạn mức. Không dùng để xác nhận P5 hay dự báo nhu cầu mua.

Đọc 2.901.090 số dư của 6.715 mã cơ sở. Trong 3.754.632 dự báo, 3.444.804 có kết quả sau năm bản, gồm 16.028 lần số dư bằng 0. Còn 5.497 lần thiếu dòng và 304.331 lần vượt cuối buổi. Từng tiền tố của 366 bản đều tạo đặc trưng khớp. [Kết quả từng buổi, nhóm, khoảng 95% và ví dụ](intraday_transfer.json).

| Ngày 2020 | AP LightGBM | AP theo nhóm tồn | Đợt đủ điều kiện | Gốc bắt được | Giảm lượt khi bỏ đăng lại | Mất đợt | Báo muộn hơn |
|---|---:|---:|---:|---:|---:|---:|---:|
| 30/03 | 0,3546 | 0,0727 | 1.022 | 714 | 1.611 | 13 | 76 |
| 04/04 | 0,3265 | 0,0470 | 540 | 436 | 1.806 | 3 | 101 |
| 06/04 | 0,1881 | 0,0259 | 345 | 241 | 1.891 | 1 | 28 |
| 11/04 | 0,0995 | 0,0219 | 713 | 313 | 1.273 | 6 | 19 |
| 20/04 | 0,0984 | 0,0261 | 376 | 225 | 1.981 | 6 | 36 |
| 25/04 | 0,1420 | 0,0604 | 345 | 242 | 2.132 | 10 | 43 |

**Diễn giải.** AP là độ chính xác trung bình theo ngưỡng xếp hạng. LightGBM đạt AP cao hơn và Brier thấp hơn quy tắc nhóm tồn ở cả sáu buổi. Tuy nhiên AP giảm mạnh trong tháng 4, đồng thời tỷ lệ về 0 cũng thay đổi. Sai số hiệu chỉnh theo mười nhóm điểm cao hơn quy tắc đối chiếu ngày 20/04 và ở năm trong sáu buổi của MASK-C. Ngày 11/04 có 691 lần về 0 trong 3.583 lượt chấm được ở nhóm 1% điểm cao nhất. Trong 4.370 lượt nằm trong cửa sổ có 787 trường hợp thiếu kết quả. Tùy các số dư thiếu thực sự dương hay bằng 0, tỷ lệ đúng nằm trong **15,81–33,82%**. Đây là cận do thiếu dữ liệu. Không quy gán nhãn trong sổ hoặc khi chấm.

**Tác động lên danh sách.** Bỏ nhắc khi bản tin được đăng lại giảm từ 37.737 xuống 27.043 lượt. Nếu yêu cầu năm bản liền trước có số dư dương, danh sách gốc bắt 2.171/3.341 đợt, cách rút gọn mất 39 đợt và báo muộn hơn ở 303 đợt. Nếu dùng năm lần cập nhật nguồn riêng, cả hai bắt 2.195/3.178 đợt. Mẫu và độ dài cửa sổ khác nhau. Không tự ẩn lượt kiểm tra. Mỗi buổi giữ nguyên các mã quyết định, công việc và cảnh báo sau hậu kiểm. Cả 37.737 lượt khớp với API hậu kiểm cả buổi cho 6.746 trường hợp cơ sở–loại hàng–buổi. Phép kiểm độc lập dùng xếp hạng SQL, cửa sổ NumPy và các ngưỡng hòa điểm để xác minh số liệu. Số lượt cộng qua sáu buổi chỉ mô tả khối lượng.

## 5. Thực nghiệm 5 · P5 bảo vệ buổi sáng

[Chẩn đoán và các cửa sổ](policy_p5_results.json) · [Đăng ký trước](../../../configs/research/inventory-policy-p5-v1.json) · [Khóa lựa chọn](../../../configs/research/inventory-policy-p5-selection.json) · [Đối chiếu hành động theo SKU và giờ](policy_calls.json)

**Trước khi chọn P5.** Ở 25.258 ngày–cửa hàng phát triển LT, 12/08–08/09/2024, K = 10, có 123.049 đợt đủ điều kiện. 34.889 đợt không đủ điểm mô hình. Với 118.947 cơ hội sớm, 47.072 nằm dưới ngưỡng sớm. P3 bỏ 32.212 cơ hội còn lại do phân bổ. Có 6.655 đợt chỉ P0 bắt được và 12.542 đợt chỉ P3 bắt được khi so từng cặp. P3 chuyển 2.923 cảnh báo sớm của P0 thành sát giờ, 4.845 lần gặp tình huống hết lượt và 2.701 lần giữ tới cuối ngày. P4 mất 1.778 cơ hội sớm buổi sáng so với P0 dù có thêm 666 báo sớm ròng ở nhóm số mã rủi ro vượt K. Brier của mô hình 0,08682 và ECE mười nhóm 0,01331. Số SKU đang hoạt động chỉ đại diện tải quan sát, không có diện tích thật của cửa hàng.

Khóa khoảng thời gian tại `a68912c`, chẩn đoán tại `9726f8d`, đăng ký tại `3eb8bee` rồi chọn P5D tại `d2e756b` từ năm cấu hình trên phát triển K = 10. Dùng lại d77, ngưỡng từ tuần trước, thứ hạng SKU đang đủ điều kiện và thời gian chờ ba ô. Khi tải bảy ngày trước cao, bảo vệ tám trong mười lượt buổi sáng. Hai lượt cuối chỉ có thể giữ đối với điểm sát ngưỡng. Sau đó so sánh mức khẩn cấp với cơ hội còn lại ước tính từ lịch sử, điều chỉnh theo hiệu quả báo sớm từng giờ. Thiếu lịch sử thì dùng P0. Không đọc kết quả tương lai hay dùng quyết định tương lai của đối chứng.

Cấp lượt ở cuối ô 06–18 và theo dõi nguồn tới ô 21. Một đợt được ghi công tối đa một lần trong cùng ngày. Cách 2–3 ô giờ là sớm, 1 ô là sát, không có lần bắt đầu trong ba ô kế tiếp là sai. Precision và recall tính cả sớm lẫn sát. Mất cơ hội sáng tính gộp mọi đợt P0 báo sớm lúc 06–11 mà phương án khác không còn báo sớm, không trừ cơ hội mới.

### Tám tuần lặp lại đã từng được xem trong v3

14/04–08/06/2025, **981 cửa hàng, 54.498 ngày–cửa hàng, 5.846.133 dự báo, 275.833 đợt**. K = 10. Không có ghi công trùng, cấp vượt ngân sách hay cảnh báo không đủ theo dõi. Đã đối chiếu lịch cấp lượt của P0–P4 và cách chấm v3.

| Chính sách | Cấp lượt | Sớm | Sát | Sai | Precision | Recall | F1 | Mất sáng so với P0 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| P0 | 361.194 | 80.464 | 43.888 | 236.842 | 34,43% | 45,08% | 39,04% | 0 |
| P1 | 359.554 | 79.888 | 52.074 | 227.592 | 36,70% | 47,84% | 41,54% | 5.537 |
| P2 | 354.014 | 80.593 | 54.385 | 219.036 | 38,13% | 48,93% | 42,86% | 10.626 |
| P3 | 354.635 | 82.247 | 53.984 | 218.404 | 38,41% | 49,39% | 43,22% | 6.129 |
| P4 | 360.569 | 80.837 | 48.497 | 231.235 | 35,87% | 46,89% | 40,65% | 3.528 |
| P5D | 358.829 | 81.576 | 48.839 | 228.414 | 36,34% | 47,28% | 41,10% | 258 |

Với P5, 41.944 báo trước hai ô giờ và 39.632 trước ba ô. Trong ngày, 7.136 cơ hội sớm gốc bị mất và 8.248 mới được bắt. 3.641 cảnh báo sớm chuyển sang sát. P5 có 114.574 lượt lặp sau khi đủ thời gian chờ. Phân biệt với cấp trùng một đợt. Tỷ lệ sai trung bình 4,191 lượt mỗi ngày–cửa hàng, so với P0 là 4,346 và P3 là 4,008.

### Độ ổn định và nhóm suy giảm

So sánh ghép cặp, lấy mẫu lại 2.000 lần theo cửa hàng, giữ toàn bộ ngày kể cả ngày không phát hành. Mỗi ô thay đổi là trên một ngày–cửa hàng. Bảng ghi khoảng 95% của P5 trừ P0 và cận trên cho số cơ hội sáng mất. Tiêu chí hồi cứu yêu cầu cận dưới báo sớm dương, cận trên báo sai không dương, cận trên mất sáng ≤ 0,02.

| Khoảng, K = 10 | Ngày–cửa hàng | Thay đổi báo sớm | Thay đổi báo sai | Cận trên mất sáng |
|---|---:|---:|---:|---:|
| 14/10–10/11/2024 | 25.726 | [0,01321 · 0,02628] | [−0,11833 · −0,09262] | 0,00280 |
| 16/12/2024–09/02/2025 | 53.285 | [0,01253 · 0,02093] | [−0,11555 · −0,09466] | 0,00248 |
| 14/04–08/06/2025 | 54.498 | [0,01484 · 0,02623] | [−0,16919 · −0,14031] | 0,00588 |

P5 đáp ứng ba điều kiện hồi cứu đối với P0 ở các kỳ trên. So với P3 ở kỳ lặp lại, chênh lệch báo sớm **−0,01231** [−0,01869 · −0,00592], báo sai **+0,18368** [0,16498 · 0,20239]. P5 không đạt tiêu chí tốt hơn P3. Với K = 5, P5 có 51.562 báo sớm và 138.860 sai, P0 là 49.152 và 147.987, P3 là 54.246 và 122.676. Với K = 20, lần lượt 105.541 và 310.722, 105.374 và 313.543, 105.322 và 308.073. Đây là độ nhạy với phần mở rộng quy tắc ngân sách, không dùng để chọn lại.

So P5 với P0, 330 cửa hàng tăng báo sớm, 211 giảm, 440 giữ nguyên. Có 18 cửa hàng xấu đi cả hai chỉ số. Ở 8.019 ngày có số SKU rủi ro vượt K, P5 có thêm 1.167 báo sớm nhưng mất 250 cơ hội sáng. Hai nhóm tải thấp hơn mất ròng 26 và 29 báo sớm. Riêng Chủ nhật mất 98 cơ hội sáng. Ngày P0 không hết lượt vẫn mất ròng 129 báo sớm. Các phân nhóm là thăm dò. Xem `lastslot` ở [hướng dẫn](demo_guide.md) để mở lại quyết định giữ lượt sai.

**Sửa danh mục tại mốc xem.** Danh sách theo tuần từng hiện cả cửa hàng chưa có mã đủ điều kiện vào ngày chọn. Nay chỉ dùng tín hiệu ô 06 của chính ngày đó. [Đối chiếu theo ngày](policy_calls.json) có 133.509 ngày–cửa hàng đủ điều kiện và 184 ngày nằm trong danh sách tuần nhưng vắng tại ngày chọn. Trong đó 163 trước lần đầu đủ điều kiện, 21 sau lần cuối. Có 53 trường hợp vào thứ Hai, đã nằm trong các nhóm trên. Trên Chrome, cửa hàng 723 vắng ngày 21/10/2024, xuất hiện ngày 22/10 và không còn quyết định khi quay về ngày 21. Cả chín tổ hợp kỳ và K giữ nguyên số liệu, mã băm hành động và đối chiếu theo cặp. Đây là điều kiện của bản lưu, chưa chứng minh giờ nhận bản tin thực.

**Cổng phát hành.** Tất cả là LT train từng được tiếp cận. Chưa có bảng tương thích hoàn toàn mới sau 20/07/2025, có 35 ngày lịch sử và tám tuần trọn vẹn để đăng ký xác nhận trước khi mở. Giữ P0. P3 và P5 là ứng viên nghiên cứu với đánh đổi khác nhau.

## 6. Thực nghiệm 6 · Nhập hàng có điều kiện

[So sánh đầy đủ, tham số, mã đầu vào và giới hạn](replenishment_simulation_results.json)

### Giữ lịch giao rồi đối chiếu với số bán của bảy ngày sau

**EXPLORATORY · RETROSPECTIVE_ONLY · SIMULATION_ONLY.** [Giao thức](../../../configs/research/inventory-simulation-review-v1.json) được ghi ở `0a59956` sau khi ba kỳ dự báo đã từng được dùng. [Bảng kết quả](simulation_review.json) đo thêm một câu hỏi. Với lịch nhận đã tính tại mốc gốc, lượng tồn có đủ đáp ứng số bán từng ngày mà nguồn ghi sau đó không? Không điều chỉnh lịch theo kết quả và không cập nhật tồn mô phỏng bằng tồn thực tế về sau.

Trên 24 thứ Hai từ ba kỳ bắt đầu 06/01/2025, 07/07/2025 và 05/01/2026, xét 20.391 mốc cửa hàng–mã được biết. Có 8.339 mốc không đạt điều kiện số dư, 1.182 không đủ lịch sử. Còn 10.870 mốc lập được cả ba kế hoạch. Loại khỏi chấm điểm 516 mốc, trong đó 380 thiếu ngày bán, 137 có trả hoặc lượng ròng chưa tách, một mốc thuộc cả hai. Không điền 0 cho ngày trống.

**Khả năng phân biệt rất thấp.** 10.354 tuần–mã đủ dữ liệu từ 27 cửa hàng chỉ ghi 3.765 đơn vị bán. Ngay cả khi không có hàng đến, tổng thiếu mô phỏng chỉ là 22. Cả 10.206 mốc bắt đầu từ 4 đơn vị trở lên đều đủ đáp ứng toàn bộ số bán này ngay từ đầu. Trong 148 mốc còn lại, 66 mốc chốt 0 có tổng bán sau đó 20, 82 mốc chốt 1–3 có tổng bán 9. Đây là đặc tính mẫu và giả định so 1:1 chưa xác minh.

| Nguồn lập lịch | Đơn vị thiếu khi giao 1 / 3 / 7 ngày | Nhận trong kỳ, giao 3 ngày | Đơn vị-ngày tồn, giao 3 ngày | WAPE tổng bán tuần |
|---|---|---:|---:|---:|
| Lịch sử ngày chốt dương | 1 / 2 / 18 | 278 | 14.249.491 | 138,85% |
| LightGBM Poisson | 2 / 4 / 18 | 182 | 14.249.143 | 139,17% |
| Phân vị 90% dùng làm mức dự trữ | 0 / 2 / 18 | 358 | 14.249.686 | Không đánh giá như dự báo trung bình |

Tại ba ngày, dự báo điểm có lượng thiếu cao hơn lịch sử ở STR-016 và STR-026, hòa ở 25 cửa hàng. Hai đơn vị chênh lệch đều thuộc kỳ tháng 7/2025, không có chênh lệch ở hai kỳ còn lại. Lấy mẫu lại 2.000 lần theo cửa hàng, khoảng 95% của chênh lệch mỗi mốc là [0 · 0,000423] đơn vị thiếu và [−0,06894 · −0,01017] đơn vị-ngày tồn. Phân vị 90% không giảm tổng thiếu so với lịch sử ở bất kỳ cửa hàng nào. Khoảng [0 · 0] của nhóm này do mọi chênh lệch theo cửa hàng đều bằng 0, chưa chứng minh hai cách tương đương.

Trong 10.253 tuần toàn bộ số dư sau mốc đều dương, số thiếu mô phỏng lần lượt là 0, 1, 0 khi giao ba ngày. Trong 101 tuần có khả năng bị giới hạn, kết quả là 2, 3, 2. Chia đều cùng tổng bán làm lượng thiếu theo lịch sử tăng từ 2 lên 4. Thời gian giao cũng thay đổi mục tiêu dự trữ của quy tắc theo dự báo. Không suy ra tác động nhân quả của giao sớm. Nhu cầu chưa được phục vụ, quy cách đóng gói, tình hình tồn kệ và thực nhận đều chưa biết. [Thử trên giao diện](demo_guide.md#so-lich-giao).

Tính lại mã nội dung của cả 20.391 trạng thái, 32.610 kế hoạch, 97.830 lịch riêng và 32.610 lần hậu kiểm, đối chiếu 93.186 đường đủ dữ liệu và 21 kết quả qua lớp truy vấn. Mã tổng hợp theo thứ tự của kế hoạch và kết quả trùng lần đầu, kể cả những trường hợp không thể chấm. Mất 219,70 giây, CPU 187,88 giây và RSS đỉnh 330.215.424 byte. Bản đo không có can thiệp thật.

### Khi bổ sung theo tuần, giảm thiếu hàng cần thêm bao nhiêu đơn vị?

**EXPLORATORY · SIMULATION_ONLY.** Thử trên Test-shop vì Set C có quá ít tuần có khả năng thiếu. [Giao thức](../../../configs/research/inventory-weekly-ledger-v1.json) đăng ký tại `fdc1b8d`, sửa ngày đầu tại `683fec4` trước khi chấm để khớp lịch dự báo đã đóng băng. Ba cửa sổ 13 tuần bắt đầu 06/03, 31/07 và 25/12/2022 trên lịch dịch của nguồn. Các kỳ này đã từng dùng để đánh giá dự báo. [Tổng hợp, phân nhóm, khoảng bất định và ca mở lại](weekly_ledger.json).

Có 113.256 mốc của 2.904 mã. Loại 5.581 mốc thiếu số dư và một mốc âm. Còn **107.674 mốc của 2.875 mã**, ghi bán 1.079.651 đơn vị ở tuần tiếp theo. Mỗi mốc bắt đầu lại từ sổ, không cộng dồn kết quả mô phỏng sang tuần sau. Giả định dùng được cả số dư, bán và tồn cùng đơn vị, bổ sung trước lúc bán, mỗi lô một đơn vị, không có dự trữ thêm. Tổng số dư cuối là tổng trên các kịch bản độc lập. Không diễn giải là tồn tại một thời điểm của cả cửa hàng.

| Mốc dùng tính bổ sung | Số lần bổ sung | Lượng bổ sung | Thiếu so với bán ghi nhận | Còn lại | Đáp ứng số bán |
|---|---:|---:|---:|---:|---:|
| Không bổ sung | 0 | 0 | 124.862 | 4.103.616 | 88,43% |
| Bình quân 13 tuần | 10.368 | 139.381 | 49.425 | 4.167.560 | 95,42% |
| LightGBM Poisson | 32.071 | 123.862 | 61.288 | 4.163.904 | 94,32% |
| Trung vị | 2.601 | 82.566 | 65.344 | 4.126.664 | 93,95% |
| Phân vị 90% | 36.560 | 298.110 | 23.294 | 4.300.158 | 97,84% |

**Đánh đổi.** So với Poisson, phân vị 90% giảm 37.994 đơn vị thiếu nhưng cần thêm 174.248 đơn vị và 4.489 lần bổ sung, để dư thêm 136.254. Thiếu giảm ở 663 mã, không đổi ở 2.199 và tăng ở 13. Chẳng hạn `A159673` ngày 03/04/2022 có số dư 0, tuần sau bán 2. Phân vị 90% cho lô 1 trong khi Poisson cho lô 2. Hai dự báo ước lượng riêng nên phân vị có thể thấp hơn trung bình.

Lấy mẫu lại 2.000 lần theo mã cho chênh lệch lượng thiếu trên từng mốc, khoảng 95% từ −0,437 đến −0,274. Lấy mẫu tuần trong từng cửa sổ cho khoảng −0,412 đến −0,306. Hai cách xem độ nhạy riêng. Số bán có thể bị giới hạn khi hết hàng. Một cửa hàng không đủ xác nhận khả năng chuyển cửa hàng.

**Bình quân đơn giản vẫn hữu ích.** Poisson cần ít hơn 15.519 đơn vị so với bình quân 13 tuần nhưng thiếu thêm 11.863 và phát sinh thêm 21.703 lần bổ sung. Trong 66.061 mốc có tổng bán 13 tuần dưới 13, Poisson bổ sung 28.199 thay vì 5.281, chỉ giảm 167 đơn vị thiếu. Cần kiểm tra số lô tối thiểu, nhịp giao và giới hạn xử lý của cửa hàng trước khi chọn quy tắc. Chưa có giá nhập, chi phí giữ hàng hay mức phạt thiếu để chọn phương án tối ưu.

**Độ nhạy.** Khi chỉ dùng được nửa số dư, mức thiếu của Poisson và phân vị 90% lên 117.764 và 42.287. Với lô sáu và dùng toàn bộ số dư, hai cách bổ sung 274.698 và 461.058, còn thiếu 58.339 và 21.679. Nếu tất cả lô tới trễ một tuần, mọi quy tắc đều thiếu 124.862 ở cấu hình gốc. Chưa biết mốc giao thực tế.

**Đối chiếu.** Đã kiểm tra mã của 113.256 trạng thái và 323.022 kế hoạch cùng kết quả hậu kiểm. Python đọc trực tiếp Parquet và bảng dự báo cố định, khớp điều kiện tham gia, mọi lượng bổ sung và số dư của 3.230.220 trường hợp giao, các nhóm và chênh lệch. Lần đầu bộ xuất dừng vì trộn đơn vị với phần mười khi so đối chứng. Đã sửa thứ tự chuyển đơn vị rồi chạy lại toàn bộ. Lúc đối chiếu, sắp mã theo bảng chữ cái thay vì theo lần đầu đủ điều kiện làm thay đổi nhẹ 12 khoảng theo mã, không đổi ước lượng điểm hay khoảng theo tuần. Khi đánh số cụm giống nhau, các khoảng khớp. Giữ cả cách sắp chữ cái, với khoảng chính −0,441 đến −0,274. Xem [hướng dẫn ca minh họa](demo_guide.md#5c-bổ-sung-nhiều-hơn-có-giúp-đáp-ứng-số-bán-cả-tuần).

### Khi cửa hàng chỉ có thể nhận một số lượng và số mã nhất định

**EXPLORATORY · RETROSPECTIVE_ONLY · SIMULATION_ONLY.** [Giao thức chốt ở `e9b39d1`](../../../configs/research/inventory-weekly-capacity-v1.json) giữ nguyên dự báo và 39 tuần đã đọc ở Test-shop. Đây là ba cửa sổ 13 tuần của cùng cửa hàng ẩn danh. Trong 113.256 mốc của 2.904 mã có 5.581 mốc thiếu số dư và một mốc âm. Còn 107.674 mốc của 2.875 mã đủ điều kiện. Mỗi tuần khởi đầu từ sổ tại mốc đó, kể cả số 0. Tuần trước không chuyển kết quả mô phỏng sang tuần sau.

[Đối chiếu 7 cách cấp và 7 cấu hình](weekly_capacity.json) dùng cùng trần cho mỗi cặp so sánh. Cấu hình chính cho phép tối đa 3.000 đơn vị, 125 mã nhận hàng mỗi tuần, lô một đơn vị. Giả định dùng được toàn bộ số dư, hàng về trước khi bán. Bảng cộng các lần mô phỏng độc lập. Cột cuối là số đơn vị bán đã ghi mà phương án không đủ hàng để đáp ứng.

| Cách cấp | Đơn vị cấp | Lượt mã–tuần nhận | Đơn vị thiếu |
|---|---:|---:|---:|
| Không bổ sung | 0 | 0 | 124.862 |
| Bình quân 13 tuần | 100.132 | 2.507 | 63.195 |
| Trung bình Poisson | 85.349 | 3.676 | 67.268 |
| Trung vị | 76.046 | 1.879 | 69.195 |
| Phân vị 90% (Q90) | 110.914 | 1.370 | 70.705 |
| Giữ yêu cầu Q90, chia từng lô theo lịch sử | 110.459 | 3.077 | 58.420 |
| Chia từng lô theo lịch sử, dùng tuần bán nhiều nhất | 117.000 | 2.366 | 58.626 |

**Hạn mức làm thay đổi kết luận.** Khi ưu tiên cấp hết yêu cầu lớn trước, Q90 cấp nhiều hơn Poisson 25.565 đơn vị nhưng thiếu nhiều hơn 3.437. Chênh lệch thiếu bình quân là +88,13 mỗi tuần. Khoảng 95% khi lấy mẫu từng tuần là [−6,31 đến 187,46], khi lấy mẫu khối bốn tuần là [8,59 đến 178,82]. Hai cách tính cho thấy kết luận nhạy với sự phụ thuộc giữa các tuần. Nếu tăng trần lên 6.000 đơn vị và giữ 125 mã, Q90 lại thiếu ít hơn 21.958 với 103.013 đơn vị cấp thêm.

**Đổi cách chia, giữ nguyên lượng yêu cầu.** Với Q90, xét từng lô theo phần bán lịch sử mà lô tiếp theo có thể đáp ứng giúp giảm thiếu 12.285 đơn vị và dùng ít hơn 455 đơn vị so với cấp theo thứ tự yêu cầu lớn. Giảm thiếu ở 34 tuần, tăng ở 5 tuần. Theo mã, 405 tốt hơn, 29 kém hơn, 2.441 bằng nhau. Chênh lệch trung bình −315 đơn vị mỗi tuần, khoảng 95% [−408,97 đến −235,62] với 2.000 lần lấy mẫu lại theo khối bốn tuần trong từng cửa sổ. [Demo hai mã đi ngược chiều nhau](demo_guide.md#chia-hang-theo-han-muc) giúp xem ai phải nhường phần cấp.

Python đọc Parquet gốc và bảng dự báo đã khóa, dùng hàng đợi ưu tiên để kiểm độc lập **5.276.026 phân bổ** và các phép tính hậu kiểm. Lịch đã dịch, chưa biết độ trễ giao, chi phí, lượng có thể bán thực hoặc nhu cầu bị che khuất. Kết quả chỉ cho biết độ nhạy với giả định tại một cửa hàng. Không tạo lệnh mua hay tính ROI.

### Các kịch bản với lịch sử và giả định cung ứng

**Theo ngày.** Set C, 12 chuỗi có 28 ngày liên tục ghi số tồn dương và bán 0–9 đơn vị mỗi ngày, ít nhất tám ngày có bán, số dư khởi đầu 1–12. Đây là mẫu chủ đích có hoạt động cao. Mỗi kịch bản 21 ngày dùng 200 mẫu ghép cặp, sức chứa 30, hạt giống 2601–2612 theo thứ tự 12 mốc, giao chậm thêm 0–2 ngày. Tổng 91.200 quỹ đạo. Cả 12 số dư quan sát giữ nguyên. Giả định 1:1 chưa xác minh. Mỗi chuỗi có trọng số bằng nhau.

| Quy tắc với thời gian giao cơ sở 3 ngày | Thiếu trung bình | Tồn trung bình | Đặt trung bình |
|---|---:|---:|---:|
| Không bổ sung | 4,876 | 2,235 | 0 |
| Đặt một lần | 0,653 | 9,116 | 10,000 |
| Điểm đặt lại | 0,249 | 7,327 | 13,500 |
| Tối thiểu – tối đa | 0,262 | 10,393 | 16,928 |
| Kiểm tra định kỳ | 0,175 | 15,250 | 24,069 |
| Dự trữ an toàn | 0,318 | 6,230 | 12,192 |
| Theo dự báo | 0,475 | 3,982 | 8,795 |
| Theo phân vị | 0,182 | 10,393 | 18,396 |

Khi tăng thời gian giao từ 1 lên 3 rồi 7 ngày, quy tắc điểm đặt lại cho thiếu trung bình 0,039, 0,249 và 1,148. Tồn trung bình giảm từ 8,491 xuống 7,327 rồi 5,578. Quy tắc định kỳ bảo vệ phục vụ với tồn cao. Khoảng Monte Carlo mô tả sai số lấy mẫu khi cố định 12 điểm bắt đầu. Không có phí nhận, hạn dùng hay hao hụt thực để tính ROI. Ca tương tác ở hướng dẫn dùng 100 mẫu, hạt giống 2601, bỏ giới hạn sức chứa và trễ thêm 0 nên kết quả khác bảng.

**Theo tuần.** VN2 đối chiếu hết 98.835 ô tuần, 599 dòng bắt đầu và 3.594 dòng đặt theo cuộc thi. Không có phiếu thực nhận. Dùng tồn và hàng đang chuyển đã công bố, kiểm tra 10.782 tiền tố. Điểm là phí giữ cộng phí thiếu theo luật cuộc thi, tách phần thiết lập chung. Trong tám tuần với 10.516 đơn vị nhu cầu giả định, bốn phương án có kết quả như sau.

| Quy tắc | Điểm chi phí, cent | Đơn vị thiếu | Đơn vị đặt |
|---|---:|---:|---:|
| Đơn công bố | 433.400 | 1.078 | 11.379 |
| Trung bình 13 tuần | 417.320 | 2.748 | 8.224 |
| Phân vị theo tỷ lệ chi phí | 444.540 | 1.306 | 11.503 |
| Lịch sử | 409.400 | 1.851 | 9.986 |

Quy tắc lịch sử giảm điểm ở 38 cửa hàng, tăng ở 29. Khoảng 95% của chênh lệch trung bình theo cặp là [−95,03 · 13,73] cent khi lấy mẫu lại theo cửa hàng. Phân tích hậu kiểm thêm mục tiêu 95% cho kết quả đáp ứng 85,74% sản lượng và thiếu 1.500 đơn vị. Không có bảo đảm đạt mục tiêu đặt ra.

**Chu kỳ và cỡ.** Bhagwati thử 5.508 quỹ đạo cho 24 SKU ở hai mốc tháng 9 và 10/2022, tất cả pha giao và ba giả định đầu kỳ. Ở 31/10 với tồn đầu giả định 0, phát lại lịch sử sẵn có cho tỷ lệ ngày phục vụ đủ 95,46%, giảm xuống 91,20% nếu trễ hai ngày. Với [áo khoác](apparel_study.json), nếu giả định dòng mua trở thành hàng sau ba ngày, tính theo cỡ làm lộ thêm 144 đơn vị yêu cầu tồn đầu tối thiểu so với gộp cỡ. Chưa có số dư thực và biên nhận để kiểm chứng giả định.

## 7. Thực nghiệm 7 · Từ bằng chứng đến giao diện

| Trường hợp | Trạng thái đã dựng | Hành động và kiểm chứng |
|---|---|---|
| C, STR-006 · PROD-0000202, 04/02/2025 | Tồn 2, ngưỡng kiểm tra 63 theo giả định. Mức bán 28 ngày trung bình 2,36. | Xem nguy cơ, lịch sử, cửa sổ nguồn và việc kiểm tra. So sánh phương án, phát lại. Đổi ngày về 26/01 để thấy lý do giữ kiểm tra sổ. |
| D, STR-1198 · PROD-159674 · CH-1, 03/04/2026 | 3 → 1, bán 1, phần dư −1, dữ liệu luồng chưa đủ. | Xem việc đối chiếu, điểm nghiên cứu, chạy giả định mỗi ngày 1 đơn vị và kiểm tra lại mã trạng thái. |
| D, STR-1006 · PROD-100353 · CH-1, 19/01/2026 | Bán 2, thiếu khoảng, tồn chưa biết. | Chỉ kiểm tra nguồn. Chặn lập kế hoạch khi không biết số dư đầu. |
| D, STR-1006 · PROD-138995 · CH-1, 21/03/2026 | Tồn −2, bán 1. | Đề nghị kiểm đếm và rà soát chứng từ, không suy ra lệnh mua. |

**Giao diện.** Từ tổng quan có thể chuyển danh sách, tìm và lọc mã, mở chi tiết, biểu đồ tồn và bán, các dấu hiệu, bằng chứng, công việc, so sánh P0–P5, so sánh nhập hàng, bản sao số và phát lại. Có phát, tạm dừng, tua theo kỳ, điều chỉnh tốc độ, hậu kiểm, xuất và mở lại kịch bản ngày. Đã kiểm tra trạng thái trống, lỗi và thử lại, bàn phím, đổi lựa chọn nhanh, kích thước 320–1.440 px. Lần đo giao diện ban đầu có 33 nhóm thao tác trên Chrome, 299 yêu cầu và 61 ảnh. Có video Full HD riêng. Bản bổ sung cho phép lưu phiếu theo cửa hàng và ngày, nạp lại từng việc sau khi đối chiếu sổ. Lần thử bổ sung có 34 nhóm thao tác, 311 yêu cầu và 62 ảnh. Hai dấu tại STR-016 được giữ nguyên sau khi mở lại phiếu. Không cập nhật trạng thái công việc thật. Lần kiểm tra tiếp theo có hậu kiểm cả buổi đạt 36 nhóm thao tác, 330 yêu cầu, 66 ảnh, P95 đổi cửa hàng 83,6 ms và đổi mã 116,6 ms. Bản có sổ nhập xuất đã chạy 39 nhóm, 356 yêu cầu, 70 ảnh và 52/52 lệnh phát lại. Giao diện chặn cả hai phản hồi thử có số liệu mâu thuẫn dù giữ nguyên mã trạng thái, sau đó tải lại thành công. [Lệnh mở và minh họa](demo_guide.md) · [Bằng chứng chạy](test_evidence.json).

**Không gian.** [Kết quả gắn vị trí](spatial_binding_status.json) kiểm tra năm trường hợp công khai, R12 tổng hợp, ảnh và ví dụ bộ nhập ShopMap có sẵn riêng trên máy. Một SKU thử có số dư cửa hàng 5, hai vị trí với số dư đều trống. Tín hiệu kệ trống tạo `HOLD_FOR_REVIEW`. Phiên bản hình học sai và bản chỉ xem bị chặn. Ở AgriShelf có 2.318 cặp ảnh–nhãn hợp lệ và 21.383 điểm, 136 tệp nhãn bị loại với nguyên nhân. Điểm ảnh không cho biết số dư hay tọa độ cửa hàng. Không dùng detector mới, không gắn dữ liệu công khai vào Site03 và không nâng cổng spatial.

**Mốc tích hợp sổ tuần trước khi thêm hạn mức.** Đã phát lại khớp 63/63 lệnh, kiểm tra tệp khởi chạy Windows và mở trong Chrome ở 320, 375, 768 và 1.440 px. Có 49 nhóm thao tác, 411 yêu cầu tồn kho, 83 ảnh và không có lỗi console ở lần chạy này. Mở tổng quan lần đầu mất 416,2 ms, P95 đổi cửa hàng 80,1 ms và đổi mã 133,3 ms trên 20 lượt mỗi loại. Khắc phục trường hợp liên kết thiếu kênh, yêu cầu xác nhận lại khi đổi phần số dư sử dụng và giữ bốn cột chính trong màn hình 320 px. Mốc đo và mã ảnh trong `weeklyLedger` của [bằng chứng kiểm tra](test_evidence.json).

**Bản bàn giao.** Tại mã chạy `a50948f`, [lần kiểm tra tích hợp cuối](test_evidence.json) khớp 67/67 lệnh phát lại, kiểm tra được launcher Windows và 52 nhóm thao tác trên Chrome. Có 432 yêu cầu, 89 lượt chụp tạo 88 tệp ảnh riêng do tên `weekly` dùng hai lần, không có lỗi console. Bốn chiều rộng kiểm tra là 320, 375, 768 và 1.440 px. Tổng quan đầu tiên mất 426,7 ms. P95 đổi cửa hàng 85,1 ms, đổi sản phẩm 133,3 ms trên 20 lượt mỗi loại. Hai video Full HD ghi trực tiếp ứng dụng, gồm hướng dẫn chung và luồng kiểm tra, phân bổ, hậu kiểm. Xem [cách mở trên Windows](demo_guide.md).

Bản dựng React hoàn tất, còn hai cảnh báo kích thước gói. Các nhóm chạy cục bộ không có ca bỏ qua trong đợt tích hợp cuối. Riêng tồn kho có 113 kiểm thử Node và 82 kiểm thử Python, giao diện có 74 kiểm thử. Kết quả hợp đồng, bộ máy bằng chứng, các phiên bản bán lẻ, kiểm cú pháp 101 tệp JavaScript và 63 tệp Python được ghi theo từng lệnh trong `finalIntegration`. Giới hạn của ShopMap cũ nằm riêng ở mục 8.

## 8. Thực nghiệm 8 · Thiếu dữ liệu, lỗi và khôi phục

- [Dừng giữa chừng khi dựng hàng đợi Set C](queue_build.json) trong thư mục tách biệt sau 17 dòng ở cửa hàng thứ tư. Khôi phục 2.526 ngày và 10.738 việc đã chốt của ba cửa hàng đầu. Sau khi hoàn tất, cả SHA-256 của SQLite trùng với bản dựng từ đầu. Với C và D, 37.081 danh sách theo ngày khớp từng byte với bộ dựng cũ, kể cả ngày trống. Mã tệp SQLite khác bản cũ do thay đổi mã bộ dựng. Dữ liệu cấp lượt, thứ tự và quyết định không thay đổi.
- [Gây lỗi có kiểm soát](decision_sensitivity.json) trên 5.392 mốc C và 4.656 mốc D có số dư. Trong 6.450 mốc D lấy mẫu ban đầu có 1.794 thiếu số dư, tách khỏi so sánh ghép cặp. Tất cả mốc đủ điều kiện khớp sau xử lý trùng và khôi phục. Mất nguồn tồn khiến số trường hợp có thể lập kế hoạch bằng 0. Với 1.740 mốc bán dương của C, số việc ưu tiên cao tăng từ 69 lên 1.740. Với D tăng từ 626 lên 4.656. Đây là áp lực kiểm tra dữ liệu do lỗi giả định.
- [Thử phục hồi trên Set A](recovery.json) giữ nguyên chỉ mục đang phục vụ, tệp gián đoạn và tệp hỏng. Sau dựng lại, 599 dòng danh mục và 98.835 dòng hoạt động có cùng mã nội dung theo khóa. Tệp SQLite có thể khác byte vật lý. Không đưa bản dựng dở ra API.
- Các thử nghiệm hợp đồng bao gồm trùng, mâu thuẫn, đến muộn, đảo thứ tự, khoảng chồng, ngày không hợp lệ, đơn vị khác nhau, đổi dữ liệu tương lai, thiếu nguồn, sai checkpoint và trạng thái sau mô phỏng. Trên trình duyệt có thử chủ động trì hoãn và làm lỗi phản hồi. Không thấy số dư cũ dưới tên cửa hàng mới trong các ca đã chạy. Đây là kiểm thử tình huống, chưa có bằng chứng lỗi thực địa.
- Bộ kiểm thử ShopMap cũ phụ thuộc tệp chưa được commit ở checkout gốc. Ba tệp thử nhánh này gặp `ERR_MODULE_NOT_FOUND` như nền. Bốn tệp khi chạy chỉ đọc tại checkout gốc đạt 38/38. Lệnh kiểm tra manifest trả mã 0 nhưng ghi 18 cảnh báo ở năm manifest không gian. Không xác nhận đồng hồ hay độ chính xác vật lý. Tách kết quả này khỏi kiểm thử không gian của nhánh và CI. Không đưa mã chưa commit của đồng đội vào PR.

## 9. Hiệu năng và quy mô

Windows, Ryzen 5 6600H, 12 luồng logic, RAM 16.312.721.408 byte, Node.js 24.16.0. [Từng công đoạn](stage_timings.json) và [HTTP, trình duyệt và bộ nhớ](performance_metrics.json) ghi riêng phạm vi đo. Số đo CPU có thể vượt thời gian thực khi dùng nhiều luồng.

| Công đoạn | Thời gian thực | Chi tiết |
|---|---:|---|
| Tải và xác minh C/A/D | 12,65 s | 14.746.517 byte, không giải nén |
| Bốn phân vùng chính từ đầu | 19,74 s | 1.417.668 dòng gồm bảng phụ, 71.810 dòng/s, RSS đỉnh 145.743.872 byte |
| Giảm trạng thái C | 46,29 s | CPU 39,48 s, RSS trung bình lấy mẫu 264,5 MB, đỉnh 306,7 MB |
| Đối chiếu D | 16,37 s | CPU 14,95 s, RSS trung bình 366,9 MB, đỉnh 401,5 MB |
| Dự báo C | 74,13 s | Đặc trưng 4,23 s, huấn luyện 54,97 s, suy luận 1,14 s, giải thích 7,75 s |
| Dự báo D sau khi trích xuất | 4,25 s | Huấn luyện 0,60 s, suy luận 0,05 s, giải thích 1,54 s |
| P5, kỳ lặp lại | 86,73 s | Dự báo 36,96 s, phân bổ 23,24 s |
| Mô phỏng ngày | 1,07 s | 91.200 quỹ đạo, RSS đỉnh 144,8 MB |
| Đối chiếu mô phỏng tuần | 635,76 s | 107.674 mốc đủ điều kiện, CPU 483,27 s, RSS trung bình lấy mẫu 328,8 MB, đỉnh 340,2 MB. Có tác vụ nghiên cứu khác chạy cùng. |
| Đọc và lập chỉ mục CGC | 1,11 s | CSV 0,41 s, đọc bảng tuần và lập chỉ mục 0,31 s, 1.150.976 byte chỉ mục |
| Phát lại CGC trong Node | 0,77 s | 3.180 trạng thái và các phép thử đi kèm, RSS đỉnh 113,2 MB |
| Dựng trước hàng đợi C và D | 26,12 s và 117,14 s | 259.126 và 884.177 việc, chỉ mục 27,26 MB và 36,38 MB |

**Chỉ mục phân bổ tuần.** Đọc lịch sử một lượt cho mỗi mã rồi dựng các mốc theo thời gian. Trên 182 mã × 39 tuần, thời gian từ 18,25 xuống 4,58 giây. Trên toàn bộ 2.904 mã, từ 279,385 xuống 67,836 giây. Tái sử dụng mất 0,339 giây. Có 39 khung nén, tổng 6.742.827 byte khớp từng byte, mã trạng thái và phân bổ giữ nguyên. Mã tệp SQLite thay đổi cùng phiên bản bộ dựng. Thử gián đoạn giữ nguyên tệp có trước. [Số đo](performance_metrics.json) ở `capacityBuild` và `capacityHTTP`. Trong 1.012 yêu cầu riêng, P95 sau lượt đầu khi đổi tuần là 35,53 ms cho lập kế hoạch và 115,87 ms cho hậu kiểm, 100 lượt mỗi nhóm. Không suy rộng sang tải nhiều máy.

**Truy vấn và phục vụ.** Hai cấu hình có cùng 4.069 yêu cầu, 70.522.408 byte mỗi lần và cùng mã băm chuỗi yêu cầu–phản hồi theo thứ tự gửi. Sau sửa danh mục LT, cả hai lần đo trên tải chung đều khớp bản lưu ở `0b06c75`. Danh mục mới được kiểm tra riêng. Cấu hình có một luồng phụ cho các truy vấn Set D đồng thời dùng 30,87 giây, CPU 25,97 giây, RSS trung bình lấy mẫu 424,3 MB và đỉnh 525,3 MB. Mẫu riêng 40 lượt đọc cùng nhóm danh sách có 30 lần trúng bộ nhớ đệm. Không áp tỷ lệ này cho toàn ứng dụng.

| Đường đo trên loopback | Mẫu | P50 ms | P95 ms | P99 ms |
|---|---:|---:|---:|---:|
| Lịch sử C | 100 | 8,15 | 10,48 | 11,56 |
| Lịch sử khoảng D | 100 | 5,49 | 7,23 | 8,92 |
| Cửa hàng–ngày D chưa có danh sách lưu | 40 | 35,51 | 40,75 | — |
| Mô phỏng 3 × 100 | 100 | 9,72 | 12,37 | 13,92 |
| Phát lại NHI tháng 3 | 122 | 2,74 | 3,47 | 4,92 |
| Đổi giữa sáu buổi NHI, kiểm tra cả hai chỉ mục | 35 | 46,51 | 55,53 | — |
| NHI 25/04, đến mốc chọn | 122 | 3,10 | 4,09 | 7,57 |
| NHI 25/04, mở hậu kiểm 61 bản tin | 122 | 4,21 | 5,17 | 6,77 |
| CGC, 15 nhóm hàng | 104 | 3,75 | 5,51 | 7,80 |
| CGC, phát lại và phép thử thiếu luồng | 104 | 4,69 | 8,28 | 11,05 |
| Nhiều cửa hàng đồng thời, tuần tự | 40 | 143,91 | 262,12 | — |
| Cùng tải, có luồng phụ | 40 | 75,81 | 155,47 | — |
| 40 cửa hàng khác nhau, tuần tự | 40 | 189,54 | 272,65 | — |
| Cùng tải, có luồng phụ | 40 | 106,15 | 132,32 | — |

P95 các nhóm trên dưới 200 ms khi có luồng phụ. Giá trị lớn nhất trong nhóm 40 cửa hàng khác nhau là 139,33 ms. Mẫu ít hơn 100 không ghi P99. Lượt đầu lịch sử C là 110,96 ms. Đã từng gặp một lỗi 503 khi đo trong tiến trình riêng, nguyên nhân chưa xác định. Không có lượt bị từ chối trong lần đo đối chiếu cuối. Không suy rộng tới mạng thật hay triển khai nhiều máy.

**Mô phỏng tuần.** Có 612 yêu cầu trong `npm run retail:inventory:benchmark -- --weekly`. P95 lập kế hoạch và hậu kiểm ở `A101554` là 10,27 và 11,50 ms, ở `A100303` là 8,79 và 11,73 ms. Khi chọn tuần cuối đã có số bán, không có dữ liệu cho tuần sau, hai mốc là 7,39 và 7,43 ms. Mỗi nhóm đo 100 lượt sau lượt đầu, đối chiếu mã kế hoạch và kết quả với hai ca trong phép đo toàn tập. Mã trạng thái quan sát không đổi sau mỗi nhóm.

**Phát lại khi đổi API dùng chung.** Đã so từng trường trong chín bản tổng hợp NHI với bản đã lưu trước đó, sau khi tách thời gian, tài nguyên và mã nguồn. Khớp 6.009 đề xuất ban đầu và 37.737 đề xuất ở sáu buổi bổ sung, kể cả lịch nhắc, nhóm sai và điều kiện chấm. Xem `sharedApiReplay` trong [bằng chứng](test_evidence.json).

Báo cáo giữ cặp đo v9 với 3.577 yêu cầu và v10 với 3.859 yêu cầu. Hai phần đầu tương ứng của v11 có 59.753.944 và 67.579.374 byte, bằng dung lượng cũ. Mã phản hồi khác giữa các phiên bản do thay đổi mã chỉ mục hàng đợi và điểm dự báo. [Bằng chứng so từng bản ghi](projection_replay.json). Đã so từng khung và toàn bộ kết quả phân bổ qua [nghiên cứu luân phiên](queue_rotation.json). Chỉ so thời gian và tính toàn vẹn giữa hai cấu hình cùng phiên bản.

**Mở lại danh sách và hậu kiểm.** Đo riêng `npm run retail:inventory:benchmark -- --inspections` qua HTTP tuần tự trên 69 cửa hàng. Tại ngày 22/03, trung vị mở và kiểm tra lại toàn bộ chỉ mục việc D là 22,68 ms. Dựng cả cửa hàng mất 39,53 ms so với 0,25 ms khi đọc khung việc đến hạn đã xác minh. Dùng lại kết nối chỉ đọc và kiểm tra phiên bản khi truy vấn. Từng phiếu vẫn tái dựng từ sổ. Trường hợp thiếu chỉ mục phụ hoặc phiếu đánh dấu riêng vẫn có đường mở từ nguồn gốc.

**Thử lại lịch giao.** Đo `npm run retail:inventory:benchmark -- --deliveries` với 812 yêu cầu trên loopback. Mỗi nhóm có một lượt đầu và 100 lượt tiếp theo, gồm cả đọc JSON. P95 của lập kế hoạch và hậu kiểm lần lượt là 11,25 và 11,58 ms với bảy ngày Set C, 8,33 và 11,32 ms với bảy ngày thiếu số bán ở D. Khi tăng lên 90 ngày, ba phương án và 300 mẫu ở C, hai số đo là 42,06 và 47,79 ms. Đối chiếu mã trạng thái sau từng nhóm. Đây là phép đo tuần tự với bộ nhớ đệm hệ điều hành, không đại diện cho truy cập đồng thời.

| Đường đo | Mẫu sau lượt đầu | P95 trước, ms | P50 sau, ms | P95 sau, ms | P99 sau, ms |
|---|---:|---:|---:|---:|---:|
| Luân phiên D, đối chứng | 120 | 5,26 | 3,29 | 4,92 | 6,41 |
| So ưu tiên D | 120 | 32,59 | 5,72 | 8,29 | 11,29 |
| Hậu kiểm D | 120 | 135,68 | 45,41 | 87,24 | 90,58 |
| Hậu kiểm C | 116 | 78,45 | 19,59 | 66,70 | 85,32 |

Đo 482 yêu cầu mỗi cấu hình kể cả danh mục và lượt đầu, tổng 11.849.382 byte. Mã băm theo thứ tự yêu cầu và phản hồi trùng nhau, thời gian cả đợt từ 18,99 xuống 10,61 giây, đỉnh RSS từ 479,2 còn 287,4 MB. Lượt mở đầu của hậu kiểm C tăng từ 13,65 lên 28,37 ms. Cả hai cấu hình đo một lần, dùng bộ nhớ đệm hệ điều hành. [Số đo và mã kiểm tra](performance_metrics.json) ở mục `inspectionHTTP`.

**Trình duyệt.** Hoãn mã 3D đến khi cần và tải sớm module tồn kho. Trên 20 ngữ cảnh Chrome mới cho mỗi cấu hình, cùng máy chủ, JS tải ban đầu từ 2.476.227 còn 1.575.157 byte, P95 đến tổng quan có biểu đồ từ 614,2 qua 588,4 xuống 349,9 ms. Nội dung, phản hồi và mã chỉ mục khớp. Ở bản có CGC, tổng quan đầu tiên 391,6 ms, P95 đổi cửa hàng 88,8 ms và đổi mã 117,6 ms trên 20 lượt mỗi loại. Còn cảnh báo Vite về hai gói khoảng 710 kB. Không xóa cache hệ điều hành khi đo.

Thử phát lại 700 rồi 1.400 bước trên cùng chuỗi 175 ngày. Kiểm tra năm trường mỗi bước và mã chuỗi. Sau thu gom bộ nhớ, cuối vòng 2–8 giữ 2.066 nút DOM và 304 listener. Dung lượng đối tượng tăng 416 byte, mã V8 tăng 1.492.608 byte giữa vòng đầu và cuối. Chưa thấy tăng đều dữ liệu phát lại còn sống trong thử nghiệm này. Cần kiểm tra lâu hơn trong môi trường triển khai.

**Điểm nghẽn.** Phần dựng trước hàng đợi D vẫn tốn nhiều thời gian hơn các chỉ mục sổ. Phép đối chiếu kịch bản tuần toàn tập là bước nghiên cứu dài hơn và không chạy khi mở ứng dụng. [Đo và đối chiếu hai bộ dựng](queue_build.json) cho thấy C mất nhiều thời gian truy vấn các cửa sổ trùng, D mất nhiều thời gian tạo từng quan sát. Đọc gộp tối đa 140 ngày của C rồi cắt đúng từng mốc, dùng ba luồng đọc riêng theo cửa hàng và một luồng ghi SQLite. So trên cùng phân vùng, thời gian C từ 100,94 xuống 25,28 giây, D từ 278,68 xuống 116,98 giây. RSS đỉnh lấy mẫu của cả nhóm tiến trình là 430,2 và 439,5 MB. Tái sử dụng hai chỉ mục mất 0,32 và 0,33 giây. Mỗi cấu hình đo một lần, khác thời điểm. Không chứng minh được lợi ích di chuyển sang DuckDB trong phạm vi này.

## 10. Bàn giao, ảnh hưởng và hoàn tác

- **Git.** Nhánh `feature/inventory-digital-twin-v1`, Draft PR #19 vào `feature/retail-morning-policy-v3`, không merge. [Danh sách commit](https://github.com/nhat965/DALN_Sun/pull/19/commits) và [CI trên PR](https://github.com/nhat965/DALN_Sun/pull/19/checks) cho biết SHA được kiểm tra. [Bằng chứng cục bộ](test_evidence.json) tách khỏi CI ngoại tuyến. Xem [bản đồ triển khai](implementation_manifest.json) để định vị thay đổi.
- **Đồng đội.** Có thêm chế độ khởi chạy và API phiên bản 1 trong máy chủ hiện tại, mục tồn kho ở không gian nghiên cứu, tải bản đồ theo nhu cầu, lệnh npm, tệp cấu hình và ràng buộc LF cho cấu hình CITIC đã khóa. Cần dựng lại frontend sau khi đổi nhánh. Không đổi lịch sử, đường dẫn dữ liệu của chủ dự án, trọng số d77, nhãn đã khóa hoặc điều kiện phát hành. Không đưa SQLite, dữ liệu thô, ảnh, video, môi trường cài đặt và checkpoint lên Git.
- **Hoàn tác.** Dừng đúng phiên bằng Ctrl+C. Khi PR còn dạng nháp, dùng checkout sạch của nhánh trước cho ứng dụng cũ và giữ nguyên nhánh, worktree cùng dữ liệu v1. Nếu cần đảo một thay đổi đã tích hợp, tạo nhánh sửa riêng, dùng `git revert` theo quan hệ phụ thuộc từ mới về cũ và kiểm tra lại API, giao diện, bằng chứng. Không xóa dữ liệu. Có thể tắt luồng đọc phụ bằng `SMARTSTORE_INVENTORY_SERIAL=1`. Không tái sử dụng chỉ mục khác phiên bản để né kiểm tra.
- **Bằng chứng cần tiếp theo.** Giá trị cao nhất là một gói dữ liệu có quyền của cùng cửa hàng, cùng SKU, đơn vị đo, thời điểm chốt, thời điểm hệ thống nhận bản tin, phiếu nhập, trả về kho, điều chuyển, hủy và kiểm kê. Đối chiếu trước trên một nhóm mã có điều chỉnh và một nhóm không có điều chỉnh. Sau đó mới kiểm định phần dư và phản hồi công việc. Song song cần kỳ theo giờ độc lập cho P5 và danh mục placement có hiệu lực, phiên bản geometry, calibration, đồng hồ cùng cửa hàng cho sơ đồ vật lý. Chưa mở Stage 01–11.

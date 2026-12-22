# Quản lý mã khách ẩn danh trong một phiên

## Bài toán vận hành

Khi đếm người để bố trí nhân viên, ghi hai mã cho cùng một khách làm sai số lượng. Gắn một mã xuyên hai khách có thể vẫn giữ tổng số người gần đúng nhưng chuyển cả thời gian dừng từ kệ này sang kệ khác. Hai loại sai số này cần số đo riêng. Hệ thống chưa đủ bằng chứng để gán tương tác cho một giao dịch POS hay tự đề xuất thay ca.

## Trực tuyến

[Manager](../../../packages/core2/identity.py) chỉ đọc hiện tại và quá khứ. Sau bước phân nhóm và lọc, mỗi hàng có một cột riêng cho hành động mở mã mới. Mỗi cột mã cũ được chọn tối đa một lần. Bộ gán tối đa hóa tổng điểm với cạnh không khả thi bị khóa. Điểm tổng hợp gồm động học, sai số chuẩn hóa bởi ma trận 2 × 2, giao nguồn, quan sát gần đây và mâu thuẫn chủ nguồn. Lưu các đối thủ cạnh tranh theo cả hai phía và chênh lệch điểm. Đó là độ ưu tiên nội bộ. Chưa có xác suất đúng đã hiệu chuẩn.

```mermaid
stateDiagram-v2
    [*] --> tentative
    tentative --> active
    active --> uncertain
    uncertain --> active
    active --> lost
    tentative --> lost
    uncertain --> lost
    lost --> dormant
    lost --> active: đủ bằng chứng nối lại
    dormant --> active: phục hồi có điều kiện
    dormant --> expired
    expired --> [*]
```

- Khoảng nhớ gần một giây, ngưỡng ngủ tối đa mười giây. Vận tốc giới hạn 2 m/s theo đơn vị sàn danh định. Dự báo ngắn, không tự thêm hộp hay điểm vào thời gian trống. Sự kiện `reappeared` chỉ báo mã quay lại. Không suy ra đã ra cửa hay bị kệ che nếu thiếu quan sát xác nhận.
- Bản đối chứng G02R/K01R control khóa nguồn bằng camera và local trong một phiên. Nếu bộ bám tái cấp local sau khoảng trống, một số bằng chứng cũ vẫn có thể ảnh hưởng. Nhánh `scoped` dùng cả thời điểm bắt đầu đoạn, không phục hồi từ bộ nhớ đã hết. `split` ngăn một số ghép khi hai góc có chủ khác nhau. Phiếu tạo ra do chính bước tách không được coi là xác nhận độc lập. So [guidance.py](../../../packages/core2/guidance.py).
- Lưu lịch sử chuyển động, thay đổi tập góc, đối thủ và trạng thái. Chỉ cho phép cập nhật kho đặc trưng thử nghiệm khi có hai đoạn liên tục xác nhận, không có đối thủ và đã qua cách ly. Tắt hoàn toàn trên các phiên thật. Không suy ra danh tính, không ghép giữa lượt ghé, không trích đặc trưng hay khuôn mặt. Giữa các phiên, tạo lại sổ, bộ nhớ và số cấp phát. Hai mã có cùng chữ số ở hai lần chạy không có nghĩa là cùng khách.
- Đầu ra chưa chắc chắn vẫn được lưu như giả thuyết. Không giải quyết được mâu thuẫn thì có thể mở mã mới. Đây là một nguồn gây phân mảnh, do đó không chỉ tối ưu tỷ lệ bám nhầm.

## Ngoại tuyến và đường đi dài

K02 phủ đường đi một đối một trên đoạn ngắn. K05 nối theo mã nguyên, đoạn một giây hoặc mở rộng hai đầu. K06 thử thứ hạng cạnh từ recording khác. Xem [oracle](ORACLE_ANALYSIS.md) để tách trần của tập cạnh với sai số chọn liên kết. Trần không phải điểm mô hình.

[K07](../../../packages/core2/lifted.py) giữ nguyên từng khung, tâm, nguồn và thứ tự điểm. Tại một mặt cắt, so tiền tố và hậu tố, cho phép giữ liên kết cũ, tháo, gán lại hoặc để trống. Lợi ích có cả bằng chứng xa từ tracklet chung, chuyển động, khoảng cách và sự đồng thuận với đường đi khác qua nguồn thực sự trùng. Không so số ID giữa bộ gán. Dùng Hungarian trên các đề xuất cạnh qua mặt cắt, kiểm tổng lợi ích và quét hai chiều. Khoảng nối giới hạn ba giây. Phép giải cục bộ từng mặt cắt không bảo đảm tối ưu toàn phiên. K09 cho phép tháo một cạnh cũ vượt vận tốc nhưng vẫn kiểm chặt cạnh mới. Hồi quy nhỏ cho thấy sửa đúng phản ví dụ, dự đoán thật K09 trùng K07.

Ở Retail 1, K07 peer_duel thêm 31 cạnh, 10 cùng người theo sàn, 21 chưa xác định. Bốn cạnh cùng người vẫn có mâu thuẫn phiếu nguồn. Không được báo 100% nối đúng. Ở Retail 0, một cạnh mới nối sai. Trường hợp điểm ở giữa bị lẫn có thể kéo dài lỗi dù cả hai đầu nối đều đúng. [Hình truy vết](../../../.cache/core2-20261222-0313/V01/before-after.png) và [phân tích nguồn](ASSOCIATION_GRAPH_REPORT.md) minh họa điều này.

K12 so một hay hai đường trong thời gian hai nhóm nhập. Nhánh owner chỉ đổi chủ theo từng mốc. K13 so chi phí Huber hai trạng thái, phạt thay đổi cấu trúc bằng 2 ln(2n) với n là số mốc. Nhánh stable chỉ thay một chủ duy nhất khi tổng lợi ích vẫn vượt khoản phạt sau khi bỏ bất kỳ một mốc nào so với chủ cũ và đối thủ. Nhánh smooth dùng quy hoạch động. Giao cắt Retail 0 chỉ có một nhóm qua lọc ở các mốc 2034–2054. K13 đổi 21 mã tại các điểm sẵn có. So với K07, mốc nhầm ở pha 0 giảm 137 → 8 và mất dấu 179 → 150. Không suy diễn là đã tách thành hai khách ở các mốc này.

## R16 và K14

Ba lỗi ở bộ đề xuất cũ đều có [kiểm thử tái hiện](../../../tests/core2/test_guarded.py). [K14](../../../packages/core2/guarded.py) là đường chạy có ràng buộc trên các giả thuyết đã khóa của K12. Không dùng trực tiếp K12 hoặc K13 như quyết định cuối. K14 không phục hồi một ứng viên đã bị loại trước khi lưu giả thuyết. Vì vậy đây là kiểm tra riêng tác động của ràng buộc, chưa phải bộ giải đầy đủ cho mọi phân hoạch.

| Lỗi | Cơ chế | Kiểm sau sửa |
|---|---|---|
| R16.1 | Bỏ điểm giữa tạo cạnh mới trên đường của mã mất điểm. Ví dụ bước 0,80 m trong hai khung, vượt 0,717 m | Hủy cả đề xuất, đối chiếu hiệu hai tập cạnh và 100 chuỗi sinh với hạt 42 |
| R16.2 | K13 gom chung cả khi tập camera, local và đoạn dùng làm nhân chứng thay đổi | Bắt đầu đoạn mới mỗi khi tập đổi. Mẫu A, B, A có ba đoạn |
| R16.3 | Một giả thuyết có thể thay chính điểm neo của giả thuyết khác | Khóa neo theo mốc và mã trước khi giải, kiểm lại cả nguồn và điểm. Retail 3 owner chặn một sửa đổi |

K14 stable trùng từng byte dự đoán K13 stable trên hai phiên phát triển. Hồi cứu đổi 19 thay vì 12 mốc so với K07, thêm 6 cạnh gồm 4 cùng người theo sàn, **1 khác người**, 1 chưa biết. Hai nhánh cùng đạt 60,2216% Spatial IDF1. K13 có 237 đổi liền, 960 mốc nhầm có nhãn, 2.215 thiếu có nhãn. K14 có 238 đổi, 953 nhầm, 2.222 thiếu. Không dùng hồi cứu chọn phương pháp. Bản sửa bảo toàn ràng buộc không bảo đảm đúng người. Không thăng hạng.

## Phân bố Retail 1

Hiệu K14 stable so với T50 cùng nguồn. P01–P07 chỉ là thứ tự hiển thị trong phiên. IDTP tính theo gán một đối một toàn bộ phiên. Khi thống kê bỏ một người, vẫn giữ phép gán đã chấm, không dùng nhãn của người còn lại để học lại mô hình.

| Đường | Δ IDTP | Δ đổi liền | Δ bám nhầm | Δ mất dấu |
|---|---:|---:|---:|---:|
| P01 | +1.431 | −45 | −100 | −180 |
| P02 | +949 | −51 | −4 | −354 |
| P03 | −10 | −22 | 0 | −29 |
| P04 | +105 | −6 | 0 | −32 |
| P05 | +120 | −53 | −1 | −187 |
| P06 | +2 | −79 | −13 | −297 |
| P07 | +1.645 | −12 | −5 | −167 |
| Tổng | +4.242 | −268 | −123 | −1.246 |

Loại đóng góp lớn nhất theo từng cột, vẫn giảm ít nhất 189 lần đổi và tăng ít nhất 2.597 IDTP. Đây là phân tích ảnh hưởng, chưa chứng minh tổng quát hóa sang người, ngày hay cửa hàng mới. So riêng K07 peer_duel với đầu vào K01R control trên Retail 1, tăng IDTP chỉ ở P01, P05 và P07, lần lượt 56, 1.712 và 1.528. K14 không cải thiện thêm trên phiên này.

## K14R · Kiểm tra bằng chứng đầu vào của bộ xử lý giao cắt

QA R16 độc lập đã kiểm 258 tệp, 30 đầu ra, 1.064 cạnh thêm và 784 cạnh bỏ của K14. Hai phản ví dụ tổng hợp cho thấy có thể thiếu `output` khi `reason=applied` hoặc đảo chủ hai nhóm vẫn giữ nguyên hợp nguồn. K14R yêu cầu khớp người được chọn, mỗi nguồn hạt của chủ tương ứng, cờ phân chia từng nguồn và đủ đầu ra. Nhánh `kept_owner` không phải mang điểm mới. Cả hai kiểm thử đều qua cùng năm kiểm cũ. Kiểm trực tiếp nhật ký, mọi dự đoán, nguồn, đoạn, chuyển tiếp, điểm theo người và 150 pha của 30 đầu ra K14R trùng K14. Chỉ chấp nhận sửa kiểm tra. Giữ quyết định loại mô hình. Mã đầu tiên `781c174`, băm niêm phong mới `351e1004…`, kết quả `5711f6b2…`, pha `def87a9b…`, cạnh `8f4d47da…`.

## D20 · Tổn thất do phân mảnh dài trên đường K14R stable

Khóa phép ghép sàn và đếm ma trận các mốc khớp theo hàng người tham chiếu và cột mã dự đoán. Tối đa tổng gán một đối một cho IDTP. Khoảng cách tới tổng cực đại từng hàng là phần cạnh tranh cùng mã giữa nhiều người. Khoảng cách từ tổng mốc khớp đến tổng cực đại từng hàng đo phân mảnh. Đọc theo cột cho phép phân rã khác. Hai cách phân rã cùng một tổn thất, không cộng lại.

| Phiên | Mốc khớp | IDTP | Phân mảnh theo hàng | Tranh mã | Lẫn theo cột | Tranh người theo cột |
|---|---:|---:|---:|---:|---:|---:|
| R0 C | 8.272 | 7.703 | 569 | 0 | 8 | 561 |
| R1 | 24.351 | 20.293 | 4.058 | 0 | 440 | 3.618 |
| R3 hồi cứu | 28.224 | 18.429 | 9.795 | 0 | 4.119 | 5.676 |

Trên R1, P02 mất 1.121 mốc do phân mảnh, P06 mất 1.472 và P07 mất 875. Ba khách chiếm 3.468/4.058. Hai mã lớn nhất của P06 chiếm lần lượt 1.556 và 1.439 trên 3.028 mốc khớp. R0 C có 443/569 mốc tập trung ở P07. Mã Pxx là thứ tự riêng trong từng phiên. R1 có 70/139 lần đổi liền quay lại mã cũ trong tối đa năm khung liên tiếp, 73 nằm gần hai tâm cách nhau tối đa 0,5 m danh định, 29 liên quan nhóm có phiếu mâu thuẫn ở ít nhất một đầu. Các tập có thể giao nhau. Việc chặn đổi liền ngắn có thể để nguyên phần lớn sai số hành trình dài. Cần tách trường hợp hai mã cùng hiện diện khỏi trường hợp có khoảng trống trước khi thử nối.

[Tệp D20](../../../.cache/core2-20261222-0313/D20-report.json) ở 14babe5 trùng hai lượt f5a1746d…, mã thoát 0. Chỉ dùng nhãn trong kiểm định. Không suy giới hạn khả năng nối đúng từ độ dài mã.

## D24 · Mã dài, chồng lấn và khoảng trống

Xếp hạng mã theo số mốc ghép với một quỹ đạo, phá hòa bằng mốc xuất hiện sớm nhất. Mọi mã ngoài mã trội là mã phụ của quỹ đạo đó. Một mã có thể đóng vai trò khác khi xét người khác. Các cột tuyệt đối bên dưới đều đếm mốc ghép với mã phụ. Thời lượng dùng 15 Hz danh định. Mã dài có tổng ít nhất 150 mốc khớp với người này, có thể bị gián đoạn.

| Phiên | Tổng mốc phụ | Thuộc mã dài | Vắng mã trội cùng mốc | Hai mã không bao giờ đồng hiện | Cùng mốc, mã trội đang ghép người khác |
|---|---:|---:|---:|---:|---:|
| R0 C | 569 | 435 | 564 | 435 | 0 |
| R1 | 4.058 | 3.504 | 3.925 | 2.692 | 38 |
| R3 hồi cứu | 9.795 | 9.070 | 6.811 | 2.280 | 2.849 |

- R0 C, P07 có hai mã dài không chồng lấn, 58 khung không khớp giữa 2.311 và 2.370. Hai đầu cách 0,168 m danh định. Mã sau khớp 435 mốc.
- R1, P06 có 1.439 mốc thuộc một mã phụ không từng ghép người khác và không xuất hiện đồng thời với mã trội. Hai đầu cách 2,413 m danh định nhưng có **959 khung không khớp** giữa 1.486 và 2.446. Không thể chỉ dựa vào hai vị trí gần để giữ mã gần 64 giây.
- R1, P02 và P07 có mã phụ từng ghép một người khác lần lượt 773 và 379 mốc. Gộp toàn bộ mã gây nguy cơ lẫn nguồn. Cần phân tích đoạn ở ranh giới bàn giao. R3 đặc biệt dễ ghép nhầm, không được sử dụng để chọn cấu hình.

[D24](../../../.cache/core2-20261222-0313/D24-report.json) ở cfc9768 trùng hai lượt 3056c001…, mã thoát 0. Mỗi lần chuyển có hạng trước và sau, thời điểm thật trong đoạn đánh giá, độ dài chuỗi, khoảng trống, camera còn nối cùng đoạn cục bộ, hai cờ chồng thời gian và tình trạng phiếu. Không lưu mã người gốc. D24 chỉ phát hiện khoảng không khớp, D25 kiểm bằng chứng bên trong.

## K19 · Phủ đường toàn phiên theo các khối có nguồn xác định

[Thuật toán](../../../packages/core2/path_consensus.py), [phát lại](../../../scripts/core2/path_replay.py) tại 165895c. Tối ưu ghép giữa đầu ra và đầu vào các đoạn. Cạnh mới chịu giới hạn ba giây, vận tốc 2 m/s, bù 0,45 m danh định. Các trọng số chỉ là điểm so sánh. Hai lượt trùng từng byte cả 84 tệp dự đoán, nhóm, đồ thị và thay đổi cạnh. Lượt kiểm riêng dựng lại từ đầu. [Bản niêm phong](../../../.cache/core2-20261222-0313/K19/seal.json) 8dfba03f…, [điểm](../../../.cache/core2-20261222-0313/K19-score-metrics.json) 7107a072…, [150 pha so mốc chương trình](../../../.cache/core2-20261222-0313/S02-K19-report.json) c56ece8a…. [D28](../../../.cache/core2-20261222-0313/D28-report.json) tại 9213b5e, hai lượt trùng 2f027311…, đối chứng riêng **K14R stable**, cả nhóm và tọa độ giữ nguyên.

| R1 | Spatial IDF1 | Đổi liền | Nhầm | Thiếu | Liên kết mới khác người / thiếu khớp / tổng | Pha xấu so K14R |
|---|---:|---:|---:|---:|---|---:|
| Đối chứng | 72,7530% | 139 | 100 | 1.048 | 0 / 0 / 0 | 0 |
| Chỉ vị trí, thời gian | 46,1119% | 148 | 93 | 1.477 | 6 / 164 / 181 | 150 |
| Thêm động học | 47,0369% | 151 | 202 | 1.709 | 9 / 164 / 184 | 150 |
| Giữ nguyên mã làm khối | 72,7817% | 139 | 119 | 1.025 | 4 / 72 / 77 | 107 |
| Bàn giao | 72,8713% | 141 | 44 | 1.017 | 5 / 147 / 161 | 30 |
| Có nguồn xuyên khối | 61,8901% | 143 | 44 | 1.016 | 5 / 151 / 170 | 135 |
| Đồng thuận | 63,2919% | 142 | 99 | 1.166 | 0 / 7 / 10 | 148 |

Ở R1, bàn giao giảm nhầm 56 mốc và mất 31 mốc nhưng chỉ P03 tăng 33 IDTP. Đổi sau khoảng trống giảm 47 → 46. Trong chín liên kết mới có cả hai đầu khớp cùng người ở sàn, một có dấu hiệu mâu thuẫn phiếu, một có phiếu một phần và bảy thiếu bằng chứng ở ít nhất một đầu. Nhánh đồng thuận không gặp cặp khác người ở hai đầu đủ khớp nhưng mất 2.639 IDTP trên P01 và P05. Chỉ kiểm hai đầu chưa bảo vệ được phần còn lại của đường.

R0 C bàn giao đạt 95,9519%, 7 đổi liền, 8 nhầm, 138 thiếu. Tăng 439 IDTP gồm 435 trên P07, 4 trên P05. Bằng cận O12 của đúng miền này. Trong chín nối có bảy chưa xác nhận ở sàn, ba trong bảy có mâu thuẫn phiếu. R3 hồi cứu 64,7409%, 238 đổi, 811 nhầm và 2.126 thiếu có nhãn, 94 pha xấu so đối chứng riêng. Giữ tách khỏi lựa chọn cấu hình.

**Quyết định loại K19.** Không có nhánh đạt cả hai tập phát triển. Số nhóm lẫn D16 R1 vẫn là 775. Khối chặt tăng số biên cần đo, mỗi quyết định sai có thể đổi mã phần đuôi dài. R29 nêu rủi ro hòa và API ngoài cấu hình chạy, xem thử nghiệm K19R. Không triển khai nhánh này ra cửa hàng.

## K19R và D30 · Sai khác giữa nghiệm duy nhất và nghiệm chọn do hòa

Đã tái hiện cả ba vấn đề mà R29 nêu trên dữ liệu tổng hợp. Đổi thứ tự tên hai đoạn khiến K19 consensus đảo nối dù bằng chứng y nhau. Ngoài đường phát lại đã khóa, hàm cũ nhận cấu hình cho phép bốn giây. Nhật ký cũ thiếu phân loại riêng các đề nghị của phương án phụ. [Đầu vào mới](../../../packages/core2/verified_cover.py) yêu cầu đúng cổng gốc. Khi cấm một cạnh mới, nếu một trong hai lời giải vẫn có tổng điểm chứng cứ bằng cũ thì rút cả thành phần. Đã đối chiếu chênh lệch bằng liệt kê hết trên đồ thị nhỏ, thử biên 45 và 46 khung ở 15 Hz, thử hoán vị mã và nhật ký phụ.

[D30](../../../.cache/core2-20261222-0313/D30-report.json) tại 6bdf048, hai lượt trùng 0f916cb0…. Không có cạnh hòa giữa 1, 10 và 18 cạnh mới được duyệt của R0 C, R1 và R3. Chênh tổng điểm nguyên nhỏ nhất khi cấm một cạnh tương ứng 4.568, 63 và 291. Có 5, 58 và 115 thao tác thêm hoặc bỏ riêng của phương án động học được ghi rõ. Dự đoán cả ba phiên trùng K19 consensus, dùng lại kết quả D28 theo giao thức. Nhận sửa an toàn kỹ thuật ở hàm mới, không cộng thêm một kết quả mô hình. Tên mô-đun K19 cũ được giữ để tái lập bằng chứng và không xuất làm đường khuyến nghị.

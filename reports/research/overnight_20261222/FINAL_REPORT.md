# SmartStore và ShopMap · Báo cáo nghiên cứu ngày 22/12/2026

**Quyết định giữ Core 1.0.** Chưa cho phép vận hành tự động. Giữ G04 Duel và các nhánh mở rộng ở chế độ nghiên cứu ngoại tuyến. Giữ bản dựng gốc Site03 ở `MAP_ONLY`. Chưa có căn cứ dùng kết quả để tính KPI cá nhân, thời gian dừng tại kệ, tỷ lệ chuyển đổi mua hàng hay bố trí nhân sự.

**Phát hiện chính**. Trên Retail 1, G04 Duel có 553 lần đổi mã giữa hai khung liền, ID5 gap có 541 và T50 còn 407. Mức giảm 146/553 tương đương 26,4% so với Duel. Khi cô lập riêng tác động của T50 trên ID5 gap, **cả 134 lần giảm nằm trên một trong bảy quỹ đạo tham chiếu có khớp**. Sáu quỹ đạo còn lại giữ nguyên số lần đổi. 96 lần thử nhiễu cũng chỉ cải thiện đúng quỹ đạo đó. Khả năng bám ở các thời điểm bắt đầu khác nhau còn thiếu ổn định. Đây là cải thiện cục bộ trên tập phát triển.

| Phạm vi | Giá trị gốc | Phiên bản giữ lại | Biến thể nghiên cứu |
|---|---:|---:|---:|
| Core 1.0 Retail 0 · Spatial IDF1 | 65,3256% | 65,3256% | Không đổi đầu vào Core |
| Core 1.0 · đổi liền / sau trống | 94 / 26 | 94 / 26 | Tái lập B00, B01, B02 |
| Core 1.0 · bám trọn 10 giây | 18/56 | 18/56 | Không đổi |
| G04 Retail 1 · số lần đổi liền | 553 | 553 ở đối chứng Duel | 407 ở T50 |
| ShopMap Site03 · RMSE 15 khoảng cách tâm | 0,10294 m | 0,10294 m | Theo tỷ lệ giả định |
| ShopMap · vật thể / kệ | 21 / 5 | 21 / 5 | 23 / 5 trong M17 đủ góc |
| Tia synthetic có lỗi đúng biên | 57/400 | 0/400 ở công cụ quan sát | M07b giữ 800 điểm lân cận |
| Cặp khác kết quả khi đổi hệ trục | 1.008/1.176 | Cảnh gốc giữ nguyên | 0/1.176 khi chuẩn hóa M17 |

Bản được giữ không có mức tăng chất lượng MOT hay độ chính xác 3D đã xác nhận. Mức tăng của nhánh nghiên cứu không được chuyển sang Core. Đơn vị mét của cảnh dựa vào chiều cao giả định. Các tệp [cấu hình và dấu băm](BEST_MODEL.md), [kết quả ban đầu](BASELINE_REPORT.md) và [cách chạy lại](NEXT_STEPS.md) đi kèm báo cáo.

## Phạm vi đã thực hiện

Thời điểm trong báo cáo theo UTC+7. Lô đầu trong chỉ mục lúc 02:21. Hạn cuối 09:00. Phiên dùng nhánh `research/smartstore-20261222` từ mốc `61f7ee5`. Mã chốt cho công cụ nghiên cứu ở `5b203f0`. Nhánh gốc có 2.888 dòng trạng thái chưa hoàn tất. Giữ riêng [bản sao ban đầu](../../../.cache/overnight-20261222-1797880874870/checkpoint.json) và nhánh `research/smartstore-20261222-start`. Không coi một commit duy nhất chứa đủ mô hình và dữ liệu cục bộ.

Đã thực hiện **74 nhóm thử nghiệm phương pháp** gồm T01–T50 và M01–M24. Có thêm 20 nhóm chẩn đoán D01–D20, 12 nhóm thử độ bền S01–S12, các lô đối chứng, đo hiệu năng P01 và trực quan V01–V05. Đếm mỗi số một lần, gồm cả giả thuyết bị bác bỏ. Các lần chạy lại có hậu tố, kiểm thử, mô phỏng H và khối con không được tính thành phương pháp riêng hay phiên khách độc lập.

```mermaid
flowchart TB
  subgraph Retail["Retail 0 và Retail 1 · tài liệu phát triển"]
    A["Quan sát video lưu sẵn"] --> B["Core 1.0 · đối chứng riêng"]
    A --> C["G04 Duel → ID5 → ID5 gap"]
    C --> D["T50 · kiểm đoạn nguồn ngoại tuyến"]
    D --> E["Khóa dự đoán và kiểm một đối một"]
    E --> F["Ghép sàn 0,5 m · D03, D18, D19"]
    B --> G["B00, B01, B02"]
  end
  subgraph Site["Site03 · MAP_ONLY"]
    I["18 ảnh · 6 vị trí"] --> J["Độ sâu và nhãn đã lưu"]
    J --> K["ShopMap · sàn và hộp 2D/3D"]
    K --> L["Kiểm hệ trục, vùng nhìn và mất mẫu"]
  end
  subgraph Demo["Hai cửa hàng synthetic"]
    M["Bản đồ và camera tương thích"] --> N["Kiểm đầu vào → quỹ đạo → hiển thị"]
  end
  F --> R["Báo cáo tách riêng từng nguồn"]
  G --> R
  L --> R
  N --> R
```

Hai dự án vẫn có ranh giới độc lập. Không ghép quỹ đạo Retail với Site03. Không dùng cửa hàng chưa đồng bộ để quyết định gán ID. Giữ nguyên phạm vi giai đoạn hiện hành, không mở các Stage tiếp theo. Đối chiếu mô phỏng qua luồng bản đồ có hai cảnh, mỗi cảnh 236 quan sát, 4 điểm dự đoán, có vị trí tại 59/60 khung và sai số cực đại khoảng 0,00211 m theo phép dựng đã biết. Không áp con số đó cho cửa hàng thật.

## G04 Duel và độ liên tục

Trên cùng đoạn Retail 1 từ khung 0 tới trước 4.089, nhịp danh định 15 Hz. Nguồn real, tham chiếu sàn reconstructed. Phép ghép một đối một trong 0,5 m. Các cột bám là pha khởi đầu gốc, cửa sổ 150 khung. Số mốc thiếu và nhầm là số mốc khi theo tiếp mã khởi đầu.

| Nhánh | Spatial IDF1 | Đổi liền | Sau trống | IDTP | Phân mảnh | Bám trọn | Nhầm | Thiếu |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Duel | 52,5854% | 553 | 65 | 14.858 | 90 | 80/187 | 327 | 2.145 |
| ID5 có phục hồi | 56,8071% | 544 | 65 | 16.050 | 89 | 80/187 | 223 | 2.250 |
| ID5 gap | 56,8107% | 541 | 64 | 16.051 | 89 | 81/187 | 223 | 2.250 |
| T33 | 56,8378% | 501 | 64 | 16.051 | 89 | 81/187 | 223 | 2.250 |
| T46, T48 và T50 | 56,9063% | 407 | 64 | 16.051 | 89 | 81/187 | 223 | 2.294 |

- **Lỗi trước Association**. 382/553 lần đổi của Duel vẫn có nguồn Local ID bền với IoU, ít nhất bốn điểm KLT và phiếu hộp. 412 lần chỉ có mã cạnh tranh chưa ghép, 330 trong số đó quay về mã cũ trong một giây. 55 có mã cạnh tranh khớp người khác. Năm cặp mã chiếm 274/553 lần. Các dấu hiệu này hướng tới kiểm nhóm lẫn và việc dùng lại mã, chưa xác định nguyên nhân vật lý từ camera.
- **Kiểm ảnh sáu góc**. T37 giải mã 46.458 lượt khung, 31.842 khung camera khác nhau. Ở khoảng cách sáu khung, KLT giảm bỏ nối 179 → 130 và nối sai 19 → 17. Số cặp chưa rõ tăng 45. Không thay tracker. Ca T33 tại khung 1702 liên quan C3, C4, C6. Năm lô nhiễu làm cùng một điểm C6 vượt qua biên ghép. Không dịch thời gian C4.
- **Thử nghiệm T50**. Xét hai nguồn thuộc nhóm cạnh tranh, đối chiếu với hai nhóm neo ở các khung lân cận, kiểm giao nhau, hai biên và tính toàn vẹn từng đoạn. Không dùng nhóm vừa sửa làm bằng chứng cho quyết định khác. Hoạt động theo đoạn có khung tương lai, mặc định tắt. Đối chiếu với ID5 gap giữ 24.464 khớp, không phát sinh đổi liền mới. Nhóm mâu thuẫn 1.088 → 995. Khung trùng giữ 424. Có 95 nhóm đã khớp bị tách, 190 lượt chuyển không đủ phiếu theo phép kiểm lịch sử dài. MAE tăng từ 178,386 lên 179,045 mm. Spatial IDF1 tăng 0,0956 điểm phần trăm dù IDTP không tăng, do số điểm đầu ra thay đổi.
- **Phạm vi lợi ích**. D18 cho thấy thay đổi ở 9/28 đoạn 10 giây, kể cả đoạn cuối ngắn. Trong 23.651 cửa sổ cùng điểm bắt đầu, 948 cửa sổ tăng số mốc đúng, 338 giảm, 341 tăng thiếu và 95 giảm thiếu. Khi cộng tất cả pha có thêm 13.953 mốc đúng, giảm 203 nhầm và 5.563 thiếu. Có 81/150 pha tăng thiếu và một pha tăng nhầm. Các cửa sổ dùng lại cùng dữ liệu. D19 xác nhận mức tập trung trên một quỹ đạo trong toàn bộ S12.
- **Khả năng chuyển sang đầu vào khác**. Retail 0 A giảm hai đổi liền và một phân mảnh, thêm một IDTP và một lượt bám trọn. Retail 0 C và legacy không đổi. Ba đầu vào cùng đoạn, chưa có cửa hàng độc lập. Không chọn ngưỡng bằng Retail 5 hoặc 6.

![Kết quả G04](../../../.cache/overnight-20261222-1797880874870/figures-v05/doi-id-va-mat-dau.png)

D14 cho thấy tác hại của việc chuyển cảnh báo kỹ thuật thành chỉ dẫn cho nhân viên. Trong 163 lượt bắt đầu được trên Duel, 20 lượt bám nhầm, 125 lượt có cảnh báo, 107 cảnh báo chưa xác nhận bám nhầm, gồm 50 lượt bám trọn. Chỉ dùng để chọn đoạn cần kiểm thủ công.

## ShopMap và khả năng tái tạo

Đã đối chiếu crop theo pixel và chạy lại bước dựng từ độ sâu, nhãn và tư thế đã có. Site03 Crop/VGGT-Height có 1.008.799 điểm, 21 vật, 10 vật đơn góc, 5 kệ, tỷ lệ inlier sàn trên mẫu 73,16%. Tái lập trong 0,530 giây ở bước dựng đã lưu đầu vào. Chưa đo toàn bộ quá trình từ ảnh thô. Cảnh Stereo riêng có hệ tọa độ khác. Hộp minh họa chưa xác nhận kích thước.

| Thử nghiệm | Kết quả trên cùng cảnh | Ý nghĩa sử dụng |
|---|---|---|
| M07b · vùng nhìn | 57 lỗi biên về 0, kiểm 3.686.400 tia mô phỏng và 4.620 cặp Site03 | Nhận sửa lỗi số học của công cụ quan sát |
| M08 · bỏ từng camera | 101/126 lượt vật, 24/30 lượt kệ khớp. Bỏ C5, IoU hợp vùng kệ còn 0,65523 | Ưu tiên thu bổ sung vùng chỉ có một góc hữu dụng |
| M11b và M20 · cảnh báo | Phát hiện 49/50 kệ mất khớp và 3/50 cảnh báo dư. JavaScript trùng 227/227 cảnh báo ở 20 tổ hợp | Dùng để chọn nơi kiểm tra lại |
| M17 · cách đặt trục | Trên 42 tổ hợp và 8 cách đặt trục, 0/1.176 cặp sai khác sau chuẩn hóa. Cùng cảnh đủ góc giữ 20/21 vật, thêm ba | Giữ phép kiểm, chưa thay cảnh gốc |
| M21 · cố định hệ quy chiếu | 42/42 cấu hình giữ kết quả khi đảo chỉ số. Tự chọn hướng lại làm thay đổi 5/42 | Lưu hệ quy chiếu theo phiên bản |
| M23b · 192 điều kiện | Giữ kỳ vọng 50% điểm, 141/160 lượt kệ khớp nếu mất rải rác, còn 82/160 nếu mất theo vùng | Ưu tiên độ phủ trong vùng thiếu |
| M24 · chọn hộp đại diện | Giảm IoU ở 5/6 nhóm, chỉ tăng một lượt kệ trong nhóm mất theo vùng 50% | Loại |

![Thử mất điểm](../../../.cache/overnight-20261222-1797880874870/figures-v05/mat-mau-ke.png)

Chưa có nhãn độc lập cho mặt bằng, vị trí kệ hoặc mô hình 3D. Các IoU trên so với cùng cảnh đủ dữ liệu. Chưa đo Chamfer, sai số kích thước thật, độ đúng vùng đi bộ hay độ chính xác camera ngoài thực địa. Muốn dùng bản đồ để bố trí kệ cần mốc đo ngang dọc, điểm đối chiếu theo từng vùng và ảnh bổ sung đủ thị sai. Không dùng việc kệ mất khớp trên mô phỏng để suy ra thiếu hàng.

## Phương pháp đã đối chiếu và quyết định

Các đường dẫn, bản nghiên cứu, thông tin giấy phép đã kiểm tra được và những điểm chưa xác minh nằm trong [nhật ký nghiên cứu](RESEARCH_LOG.md). Nguồn tham khảo được dùng để thiết kế phép thử. Không nhập mã hay trọng số bên ngoài chưa kiểm chứng.

| Nhóm nguồn | Ứng dụng trong phiên | Kết luận |
|---|---|---|
| MMPTRACK, HOTA, TrackEval | Tách chất lượng phát hiện, liên kết và phép chiếu | Chỉ báo cáo Spatial IDF1 theo sàn. Chưa có giao thức phù hợp cho HOTA, IDF1 ảnh, MOTA, AssA và DetA |
| ByteTrack, BoT-SORT, OC-SORT, StrongSORT, Hybrid-SORT | Kiểm lịch sử nguồn, khoảng trống và chuyển động | Khóa cục bộ bền vẫn có thể nằm trong nhóm lẫn |
| LMGP, ReST, Lifted Disjoint Paths, liên kết đa góc của Dong và cộng sự | Gom nhóm, bảo vệ hai biên, kiểm xung đột và cạnh nối xa | T50 có cải thiện cục bộ. T47, T49 đổi tên cả đuôi làm tăng rủi ro |
| OSNet, TransReID, Deep SORT | Đánh giá nhu cầu bằng chứng ngoại hình | Không thêm sinh trắc học hoặc định danh ngoài phiên |
| COLMAP, Open3D, VGGT, DUSt3R, MASt3R, Depth Anything V2, SegFormer | Đánh giá tư thế, độ sâu, mật độ và sàn | Ưu tiên kiểm hình học và nguồn gốc bản dựng trước khi đổi mô hình |
| Weighted Boxes Fusion | Cảm hứng cho tổ hợp hộp M24 | Cùng điểm đầu vào tạo sai số tương quan. Không coi các hướng lưới là các camera độc lập |

**Chi phí**. P01 trên CPU một luồng, riêng hậu xử lý Retail 1 gồm 4.089 khung. T28 có trung vị 231,412 giây trên ba lượt. T29 all_windows có trung vị 1,361 và P95 1,571 giây trên 20 lượt, nhanh hơn khoảng 170 lần ở chính phép tính tương đương. RSS đỉnh ghi nhận 655,22 MiB. Không suy từ đó ra FPS toàn hệ thống hoặc tốc độ T50. Không đo VRAM đỉnh, độ trễ từ video đến màn hình hay hiệu năng GPU trong phiên này. Máy RTX 3050 Laptop 4 GiB. Không huấn luyện hoặc thay môi trường.

## Kiểm thử và bằng chứng

| Bộ kiểm tra | Kết quả | Bằng chứng |
|---|---:|---|
| Tracking và G04 | 803 đạt | [Log](../../../.cache/overnight-20261222-1797880874870/QA-regression-final.log) |
| ShopMap Python | 80 đạt | [Log](../../../.cache/overnight-20261222-1797880874870/QA-shopmap-close.log) |
| ShopMap Node | 38 đạt | [Log](../../../.cache/overnight-20261222-1797880874870/QA-node-close.log) |
| Xuất bằng chứng và chỉ mục | 20 đạt | [Log](../../../.cache/overnight-20261222-1797880874870/QA-evidence-final.log) |
| Kiểm lần chạy lại | 3 đạt | [Log](../../../.cache/overnight-20261222-1797880874870/Check-repeat-tests.log) |
| Tái lập Core, G04 | Ba tệp chỉ số cùng SHA-256 | [B02](../../../.cache/overnight-20261222-1797880874870/B02/baseline.json) |
| D17 và D20 | Cả hai lần kiểm đều có 0/388 dự đoán khác S12 | [D17](../../../.cache/overnight-20261222-1797880874870/D17-audit.json) · [D20](../../../.cache/overnight-20261222-1797880874870/D20-audit.json) |
| Phân bổ theo quỹ đạo | Tái lập tổng theo pha và so khớp từng điều kiện | [D18](../../../.cache/overnight-20261222-1797880874870/D18-audit.json) · [D19](../../../.cache/overnight-20261222-1797880874870/D19-audit.json) |

Tổng cộng 944 kiểm thử trong năm bộ nêu trên, mã 0. Sau khi khóa chỉ mục CSV, [lần chạy lại T50](../../../.cache/overnight-20261222-1797880874870/Check-repeat.log) từ mã đã commit khớp 36 tệp dự đoán, 4 log, chính sách và toàn bộ chỉ số. Thời điểm tạo niêm phong mới khác lần đầu. Kết quả xác minh này được lưu riêng. Các lượt riêng trong quá trình phát triển có ca thất bại đã lưu. Rà soát độc lập phát hiện lỗi cắt dở đoạn khi mã nguồn đổi giữa chừng và dùng lại nhóm nhận làm bằng chứng tại đoạn khác. T48 và T50 đã sửa từng lỗi, kiểm thử synthetic và phát lại. Nhóm QA kiểm tra bốn lô S12, đủ 388 tệp. Xem [rà soát T46](../../../.cache/overnight-20261222-1797880874870/critic46.md), [QA S12](../../../.cache/overnight-20261222-1797880874870/qaS12final.md) và [rà soát mã gần cuối](../../../.cache/overnight-20261222-1797880874870/qaClose.md).

- [Chỉ mục 953 ID](EXPERIMENT_RESULTS.csv) gồm cả kiểm thử, các lô con, lần chạy lại và đo thời gian. Có 945 mục mã 0, 6 mục mã 1 và hai lần không có mã thoát. Trường min và max mô tả khoảng số đo ở phạm vi đã ghi, bao gồm đối chứng. Không tự chọn nhánh tốt nhất.
- [Chi tiết 34.920 dòng](../../../.cache/overnight-20261222-1797880874870/evidence-final.csv) có SHA-256 `4ce35e74d0114a57ae4431b3cdd5bf9253369706b65f08d23c9dfbb144e8667f`. Đường dẫn bằng chứng tính từ thư mục chạy, cần giữ cache cục bộ. Mỗi ID có nguồn và SHA. Trường commit trong chi tiết và head_at_start trong chỉ mục là HEAD suy từ thời điểm bắt đầu. Với tệp chưa commit, phải dùng dấu bản chụp mã, driver, niêm phong và JSON gốc. T04-one và T19 chỉ có thời điểm tạo log. M07 giữ bằng chứng lỗi trong nhật ký và lượt sửa M07b.
- [Nhật ký giả thuyết](EXPERIMENT_LOG.md), [các phương án bị loại](FAILED_EXPERIMENTS.md), [11 hình so sánh](Visualizations/README.md), [trạng thái máy đọc](AUTONOMOUS_STATE.json) và [lệnh tái lập](NEXT_STEPS.md). Tệp CSV được lưu cùng báo cáo theo yêu cầu. Ảnh, video, dữ liệu, bản chụp và trọng số giữ trong máy.

## Hành động tiếp theo

1. Xử lý nguồn gây nhóm lẫn trước Fusion trên một phiên độc lập đã kiểm đồng bộ. Chấm theo từng quỹ đạo và mọi pha bám. Khóa tiêu chí từ đầu để ngăn một chuỗi dao động quyết định toàn bộ điểm số.
2. Đo số lượng khách theo vùng trong các cửa sổ ổn định trước khi đề xuất nhân sự. Đối với kệ, kiểm lại độ phủ bằng ảnh mới và các điểm đo độc lập. Phân biệt dừng tại kệ, tương tác với hàng và giao dịch POS.
3. Chỉ thử các ràng buộc hình học mềm khi cửa hàng, phiên bản, hiệu chuẩn và phép đổi hệ trùng khớp. Chưa có cặp video và bản đồ thật đạt đủ điều kiện trong phiên này. Cần đánh giá trên bố cục khác trước khi thay cấu hình mặc định.

## Đối chiếu bàn giao lúc 08:58

Xuất lại toàn bộ chi tiết và chỉ mục bằng mã đã commit. Cả hai tệp trùng từng byte với bản đã bàn giao. SHA-256 chỉ mục `37214c85781b0489ceaec40f03bade740ae909a8f7c08401cff2c9de5e25b2c6`. Đã so 19 tệp trong checkpoint, có cả cấu hình Core, ID6 ban đầu, G04 Fusion và AGENTS.md. Cả 19 khớp SHA-256. Git giữ nguyên 2.888 dòng trạng thái đầu phiên. Các thay đổi thử nghiệm ID6 nằm ở module riêng.

Lần đầu khi kiểm liên kết, bộ kiểm tra yêu cầu mọi đường dẫn phải là tệp. Hai liên kết hợp lệ trỏ đến thư mục bằng chứng. Đã sửa phép kiểm để chấp nhận đúng thư mục này và xác minh lại. [Kết quả kiểm bàn giao](../../../.cache/overnight-20261222-1797880874870/Check-handoff-2.log) và [kết quả xuất lại chỉ mục](../../../.cache/overnight-20261222-1797880874870/Check-index-repeat.log) được giữ trong máy.

Mốc 09:00 là giới hạn của phiên tự chủ. Không hẹn tự khởi động lại. Chưa mở giai đoạn mới hoặc triển khai lên hệ thống vận hành.

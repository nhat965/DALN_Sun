# Giao thức nghiên cứu Core 2.0

## Phạm vi đã khóa trước O01

Nghiên cứu ngoại tuyến ở Stage 00, từ `b790ab8`, không mở các giai đoạn 01–11. Chủ nhiệm giữ một người ghi trên mỗi tệp trong `packages/core2`, `scripts/core2`, `tests/core2` và thư mục báo cáo này. Nhóm thị giác rà lại tiền lệ, phản biện kiểm tra nguy cơ rò nhãn, người rà soát độc lập và QA đối chiếu bản tích hợp. Dùng CPU một luồng mỗi tiến trình trên dữ liệu niêm phong, ngân sách ban đầu 2 tiến trình nặng song song, có thể giảm theo bộ nhớ. Không đổi môi trường máy, bộ chấm, mô hình hoặc cấu hình vận hành. Chặn chuyển đổi nếu còn lỗi P0 hoặc P1.

Câu hỏi nghiệp vụ là có thể tin vào lượng người đồng thời và thời gian dừng trong vùng để cân nhắc nhân sự hay chưa. Gộp nhầm làm thiếu người, tách nhầm làm tăng giả số lượt. Duy trì mã sai khách làm sai thời gian tại kệ. Không suy ra giao dịch hay đề xuất thay ca từ các phép chẩn đoán.

| Nguồn | Khoảng nửa mở | Mục đích |
|---|---|---|
| Retail 0 nguồn C | 1600–2818 | phát triển và chống hồi quy |
| Retail 1 | 0–4089 | phát triển và phân tích lỗi |
| Retail 3 | 0–4540 | hồi cứu đã từng dùng |
| Retail 0 nguồn A | 1600–2818 | ghi riêng Core 1.0, khác detector |
| Site03 | bộ 18 ảnh và 6 góc | hình học MAP_ONLY |

Ảnh Retail là real. Tọa độ và nhãn là reconstructed. Đồng hồ 15 Hz danh định. Khóa toàn bộ phiên, không cắt khung để tạo tập mù. Retail 5 và 6 loại khỏi mọi bước. Chưa có validation hay held-out đủ điều kiện. Nhãn D16 là phiếu hộp tương hỗ có IoU tối thiểu 0,5 và cách lựa chọn kế tiếp ít nhất 0,1 ở cả hai phía. Thiếu phiếu ghi chưa xác định. Nhãn sàn ghép 0,5 m theo mã Phase 2. Giữ cả mẫu số khi công bố. Spatial IDF1 đo ghép trên sàn, tách riêng IDF1 chuẩn. Không xuất mã hay hộp tham chiếu gốc.

## Thẻ thí nghiệm

- I00–02. Xác nhận môi trường, SHA và chạy lại bộ đối chứng. Đạt nếu mã thoát 0, A01 hợp lệ và baseline trùng byte.
- O01. Giả thuyết sai vị trí và nhân dạng có tổn thất khác nhau. Tách oracle hộp, local, chiếu, phân hoạch, tâm đã lọc và phục hồi. Đối chứng Duel phải trùng byte. Không tăng số nguồn có nhãn và không ghi dự đoán dùng tham chiếu ra sản phẩm. Đo trần ID ở ghép sàn cố định. Thí nghiệm thành công nếu tái lập, đầy đủ mẫu số và bảo toàn nguồn theo từng can thiệp. Không đưa oracle vào xếp hạng.
- D01. Phân tầng mọi điểm theo bước gây mất, vùng, góc, chất lượng hộp và phiếu. Xét sai số ngoài ngưỡng chấm sàn. Chỉ kết luận lỗi logic khi tái hiện được. Tách lệch đồng hồ danh định khỏi đồng bộ thực.
- G01. So với gom complete-link và G04 cùng đầu vào. Thử tối ưu đồng thời cạnh không gian và thời gian, ràng buộc toàn cụm, có lựa chọn chưa biết. Đo trên mọi quỹ đạo, lịch sử nguồn, dấu hiệu tách và gộp, tỷ lệ giữ nguồn, IDTP, FP/FN, các sự kiện hành trình và chi phí.
- M01. Kiểm chứng backend hình học, sai số và vùng khuyết bằng dữ liệu synthetic có đáp án. Trên Site03 phải bảo toàn trạng thái chưa biết, từ chối sai phiên và không biến mét giả định thành độ chính xác thực địa.

## Gate của chương trình

1. Mọi dự đoán ngoại trừ oracle phải được niêm phong trước khi đọc tham chiếu. So lại mã, đầu vào, tham số, số khung, tọa độ, ranh giới phiên, lịch sử cấp phát và SHA lặp. Bộ chấm cũ giữ nguyên. Lỗi nguồn, rò nhãn, thiếu mẫu số hay bất biến sai đều chặn.
2. So sánh tại cùng camera và đầu vào. Mốc nghiên cứu chính là T50 trên hai phiên phát triển, Duel trên hồi cứu. Yêu cầu trên Retail 1 tăng tối thiểu 1 điểm phần trăm Spatial IDF1, giảm ít nhất 10% đổi liền khung, vẫn giảm khi bỏ quỹ đạo đóng góp lớn nhất và cải thiện từ hai quỹ đạo. Không tăng mốc nhầm, mất dấu, đổi sau trống, tỷ lệ lẫn đủ phiếu hay MAE đếm. Không chấp nhận giảm mẫu có phiếu trên 2% hoặc suy giảm precision hay recall quá 2 điểm phần trăm. Đối chiếu thêm trên cùng điểm đầu và 150 pha. Retail 0 và hồi cứu không được giảm Spatial IDF1 hoặc tăng đổi liền, nhầm, mất dấu hay tỷ lệ lẫn. Công bố đầy đủ các nhượng bộ khi loại. Đo latency riêng từ đầu vào đã lưu. Ngưỡng sàng lọc tốc độ trung bình cho nhánh trực tuyến là 15 khung đa camera mỗi giây trên CPU, báo riêng ngoại tuyến.
3. Chỉ bổ nhiệm Research Champion sau xác nhận độc lập, kiểm tra nhiễu và đủ nhãn để đánh giá gộp sai. Khi thiếu dữ liệu, giữ trạng thái trống. Phân biệt ứng viên tốt trên một trục với bản vượt gate. Core 1.0 là Production Champion. Bất kỳ chuyển đổi vận hành nào cần chủ dự án phê duyệt và đáp ứng tiêu chí chung. Các chỉ số từ phiếu không thay kết luận nghiệm thu.
4. Giữ cấu hình và chỉ mục lần chạy bị loại để điều tra, không bật trên máy chủ. Quay về vận hành bằng cấu hình hiện hành, không cần sửa tệp người dùng hay phục hồi kho. Không dùng kết quả mô phỏng cho tuyên bố về khách thật.

Đọc thêm [báo cáo Phase 2](../phase2_20261222/ROOT_CAUSE_ANALYSIS.md), [tiêu chí dự án](../../../docs/ACCEPTANCE_CRITERIA.md) và [hồ sơ tiếp quản](AUTONOMOUS_STATE.json).

### Bổ sung O01 sau thử kỹ thuật O00-a trên Retail 0

Lần đầu dừng khi đầu vào mất khóa của một điểm chưa chiếu được. Sửa để mọi khóa chưa chiếu tiếp tục nhận giá trị rỗng. Nhánh thay tên cục bộ theo phiếu cho thấy nguy cơ tách mã chỉ vì phiếu đứt quãng. Đăng ký thêm đối chứng giả local_mask giữ mã cũ nhưng tách theo có hoặc thiếu phiếu. local_bracket nội suy giữa hai phiếu tương đồng của cùng khóa liên tục nếu không va chạm. Đây là phép thử độ nhạy ngoại tuyến. Không coi phần nội suy là nhãn đúng. Mọi phép chấm vẫn dùng D16 ban đầu.

### O02 độc lập sau đọc chuỗi hiệu chỉnh

Phát hiện nhánh box ban đầu thay cả hộp và bỏ mạng dịch tọa độ `Adjusted`. Không diễn giải chênh lệch của box ở O01 như hiệu quả thay hộp đơn thuần. Khóa phép O02, dùng cùng hàm proposals và checkpoint gốc cho cả hộp gốc và hộp D16. Thêm đối chứng bỏ hiệu chỉnh với hộp gốc để có thiết kế 2×2. Hộp D16 chỉ thay vị trí trên track đang có, không bổ sung người thiếu, không kết luận oracle detector hoàn hảo. Yêu cầu byte đầu ra giữ nguyên khi tắt can thiệp.

### D01 và D02 · giả thuyết chẩn đoán hình học

D01 phân biệt lỗi tia, miền của phép chiếu, điều chỉnh điểm chân, support âm và nguồn đã qua bằng cách so với quyết định từng hàng A01. Đối chiếu tia K/R/C độc lập với đường cũ và kiểm vòng chiếu ngược. Đo sai số đầu vào, hiệu chỉnh và tâm trên **mọi** điểm có phiếu và tham chiếu, kể cả ngoài ngưỡng chấm. Đếm điểm chưa có góc khác bỏ phiếu và độ phủ thực sự ở ngưỡng 0,5 m. Chẩn đoán lệch pha ±5 khung trên cùng mẫu chuyển động, không thay đồng hồ.

D02 so mô hình đồng nhất, mô hình chỉ có nhiễu ảnh và mô hình có thành phần sai số hệ thống. Dùng Retail 0 để ước lượng thang phần dư, đối chiếu Retail 1, ghi riêng hồi cứu 3. Chỉ nhánh chẩn đoán được đọc nhãn. Đánh giá ellipse 1σ và 2σ theo phân bố χ² hai bậc tự do, NEES và sai số theo phân vị độ bất định. Nếu độ phủ 2σ trên từng góc kiểm chéo lệch trên 5 điểm phần trăm hoặc NEES/2 ngoài [0,75,1,25], không dùng như xác suất. Cấm nhập mô hình fit nhãn trong trình dự đoán. Tất cả kết quả khoảng cách theo đơn vị danh định.

### I03, G01 và G02 trước lần chạy mới

I03 xác minh bất biến từng nguồn trên A01. Tên giống giữa camera không dùng để ghép. Một nguồn có vị trí chưa biết vẫn nằm trong sổ, tách đo retention trước và sau support.

G01 kiểm tra liệu ổn định vị trí trong thời gian và giải đồng thời trên cụm có giảm lẫn mà không xé hành trình. Nguồn ý tưởng gồm [LMGP](https://openaccess.thecvf.com/content/CVPR2022/html/Nguyen_LMGP_Lifted_Multicut_Meets_Geometry_Projections_for_Multi-Camera_Multi-Object_Tracking_CVPR_2022_paper.html), [ReST](https://openaccess.thecvf.com/content/ICCV2023/html/Cheng_ReST_A_Reconfigurable_Spatial-Temporal_Graph_Model_for_Multi-Camera_Multi-Object_Tracking_ICCV_2023_paper.html) và [CalibTrack](https://arxiv.org/abs/2611.32500v1). Đầu vào A01, giữ hiệu chỉnh, không đọc nhãn dự đoán. Đối chứng byte Duel. Tách thử phân hoạch tối ưu cùng bán kính, thêm tương thích giữa tracklet, trọng số hình học và tâm bền vững. Phải giữ đủ nguồn trước quyết định support và ghi mọi từ chối. Chấm cùng bộ cũ, bổ sung ma trận cặp cùng người, khác người và chưa biết theo D16.

G02 kiểm tra khả năng tạo quỹ đạo với bộ quản lý ID mới độc lập và đường ngoại tuyến. [Li và cộng sự](https://openaccess.thecvf.com/content/CVPR2022/html/Li_Learning_of_Global_Objective_for_Network_Flow_in_Multi-Object_Tracking_CVPR_2022_paper.html) gợi ý tách quyết định ngắn và dài. Đánh giá cùng đầu vào G01 và nhóm gốc, đo chi phí, độ liên tục, IDTP, lẫn nguồn và lợi ích sau loại từng quỹ đạo. Bất kỳ cải thiện chỉ trong mô phỏng hay oracle đều không thay Champion.

### G02 · thiết kế tách riêng hiệu ứng trước khi chấm

Trên từng phân hoạch original và joint đã khóa ở G01, giữ nguyên từng nguồn accepted. Bốn đầu ra so sánh cùng điều kiện gồm bộ quản lý ID trực tuyến mới với tâm thô, cùng ID với tâm lọc nhân quả, đường ngoại tuyến chỉ nối các đoạn bằng nghiệm đường đi một đối một, và đường ngoại tuyến làm trơn hai phía sau khi nối. Thêm đối chứng chỉ làm trơn hai phía trên cùng mã nhánh trực tuyến. ID mới không lấy mã prior của G04. Quản lý lịch sử chuyển động và chủ nguồn, giữ giả thuyết cạnh tranh, không lấy embedding hoặc dùng tương lai trong nhánh trực tuyến. Điểm tin cậy là biên quyết định, không phải xác suất. Ưu tiên cải thiện nhiều hành trình mà không kéo giảm tỉ lệ khớp hay làm tăng nhầm. Báo độ trễ riêng cho xử lý hết phiên.

### S02 · Định nghĩa trước kiểm tra pha và phục hồi

Trên mỗi phiên, so cùng cặp (khung, người đã ghép) ở đầu vào và đầu ra, tách mất điểm bắt đầu và số điểm mới. Không dùng giao tập làm mẫu số duy nhất. Cửa sổ 150 khung, 150 pha, loại mốc không có tham chiếu ở chính bước theo sau. Kiểm tra pha 0 với bộ cũ. Giữ mốc nhầm và mất riêng, kể cả khi không pha nào tăng một loại nhưng tăng loại còn lại. Pha lấy mẫu khác nhiễu dịch trực tiếp đồng hồ camera.

Đếm các khoảng trống của mỗi mã có ghép ở hai đầu. Xếp nối có bằng chứng cùng người, khác người và chưa đủ dữ liệu. Đối chiếu thêm xung đột phiếu ở đầu và cuối. Với mỗi người có khoảng trống ghép sàn, đếm lần mã gốc trở lại và lần đổi mã sau trống. Đánh giá chỉ dùng khóa tham chiếu trong bộ nhớ. Không kết luận phục hồi che khuất vật lý từ khoảng thiếu detection.

### G03 · So cạnh tracklet có đối thủ

Kết quả G01 và G02 cho thấy nhiều cặp lẫn vẫn qua khi gần nhau, trong khi hiệu chỉnh tâm làm giảm đổi. G03 không học từ nhãn. Cố định G04 để đo lại liên kết đầu vào. Trên khoảng thời gian danh định hai phía của từng điểm, đối chiếu chuyển động tương đối, độ bền tương thích và cạnh thay thế cùng camera. Giả thuyết cặp đúng phải có đường đi phù hợp trong khoảng cùng xuất hiện và chi phí hợp lý so với các đối thủ. Nguồn [LMGP](https://openaccess.thecvf.com/content/CVPR2022/html/Nguyen_LMGP_Lifted_Multicut_Meets_Geometry_Projections_for_Multi-Camera_Multi-Object_Tracking_CVPR_2022_paper.html) và [ReST](https://openaccess.thecvf.com/content/ICCV2023/html/Cheng_ReST_A_Reconfigurable_Spatial-Temporal_Graph_Model_for_Multi-Camera_Multi-Object_Tracking_ICCV_2023_paper.html). So G01 joint với ba phép tách riêng. Thứ nhất chỉ thêm cửa sổ hai phía. Thứ hai thêm cạnh tranh trực tiếp giữa ứng viên cùng camera. Thứ ba thêm hạn chế khi hai tracklet có bằng chứng cùng tồn tại tách biệt. Không dùng tương lai cho bất kỳ kết luận trực tuyến nào. Yêu cầu giảm tỷ lệ nhóm lẫn và số cặp sai trên cả hai phiên phát triển mà không bỏ nguồn đồng loạt, cùng gate đã khóa. Hồi cứu chỉ báo cáo.

### M02–M04 · Core 2.0 hình học

M02 tái dựng bằng bộ dựng ShopMap đã ghim từ cache VGGT, K, E, độ sâu và SegFormer, so với bản xuất theo 6 camera, kích thước, vật thể, lưới và mọi điểm lấy mẫu đã lưu. Đầu vào khác sản phẩm. Tránh lấy 3 ảnh cùng tâm làm ba phiếu. Theo [OctoMap](https://octomap.github.io/) tách vùng chưa quan sát khỏi trống và có vật. Đo diện tích giữ lại khi có ít nhất hai camera ủng hộ, và diện tích suy giảm khi rút từng góc. Giữ riêng trạng thái nội suy. Không thay mặt bằng chuẩn khi bằng chứng yếu. Không xuất mô hình trang trí.

M03 so kế hoạch chụp nhắm vào vùng chưa rõ với trục cố định trên camera mô phỏng cùng khoảng nhìn và số lần chụp. Dùng [Next-Best View Policy](https://arxiv.org/abs/2008.12664) để đặt bài toán chọn góc. Dự đoán giảm diện tích mù trên mô phỏng bằng giả thuyết tầm nhìn, kiểm bằng vật cản ẩn và đường tia riêng. Không tăng diện tích đã quan sát nếu chưa có ảnh thật. Trên Site03 chỉ xuất đề xuất mục tiêu cần khảo sát và phản biện.

M04 tách kiểm tỷ lệ 1D của Phase 2 khỏi khớp đồng dạng XY không phản xạ theo [Umeyama](https://eigen.tuxfamily.org/dox/group__Geometry__Module.html). Chỉ dùng mốc đo độc lập. Đối chứng mô phỏng phải thu đúng biến đổi đã biết và từ chối mốc kiểm méo, mốc trùng, sai phiên, phản xạ hoặc bộ mốc thẳng hàng. Tất cả giữ release=false. Không cấp quyền ghép Retail.

### X01 · Truy ngược giao cắt và thay có kiểm soát

Mốc tương đối 450 của Retail 0 trong G01 joint nằm ngay sau lệch mã giữa P03 và P07. Có cùng nguồn tức thời nhưng ID khác nhau. Giả thuyết một thay đổi trong lịch sử nhóm trước khi giao cắt quyết định mã nhận được. Giữ nguyên G04, toàn bộ đầu vào sau mốc và detector, thay cửa sổ nhóm joint bằng motion, thay riêng tâm những nhóm có cùng nguồn hoặc thay riêng quyết định lọc. Xét cả chiều ngược lại. Chỉ xét nguồn chưa gán, kiểm tra lại byte đối chứng của cả hai nhánh. Chốt các cửa sổ lũy tiến một giây trước mốc lấy mẫu, thêm tiền tố và phép thay đơn khung gây đổi quyết định. Nếu hai chiều không có hiệu ứng tương thích, không quy lỗi cho riêng một khung. Kết quả là chẩn đoán sau khi xem lỗi, loại khỏi bảng chọn mô hình. Giữ trục thời gian gốc và tương đối riêng. [ReST](https://openaccess.thecvf.com/content/ICCV2023/html/Cheng_ReST_A_Reconfigurable_Spatial-Temporal_Graph_Model_for_Multi-Camera_Multi-Object_Tracking_ICCV_2023_paper.html) gợi ý xem lại liên kết cục bộ trước quyết định toàn cục.

### R04 và G02R · Sửa năm lỗi kiểm tra chéo

Rà soát độc lập phát hiện điều kiện API khai báo nhánh có cửa sổ tương lai là trực tuyến, lặp detection qua Local ID mới, ép chỉ số đồ thị thực thành nguyên, tự củng cố đặc trưng sau khung mơ hồ và khôi phục tâm bền vững bằng mô hình độ phân tán khác. Đăng ký năm ca tái hiện. Cấm làm thay đổi nguồn, nhãn, mức lọc hay định nghĩa phép chấm. G02R phải khôi phục đúng độ phân tán, hiệp phương sai và tọa độ bằng cách dựng lại từ đầu vào đã ghim. Chạy lại original và joint trên G01R, so từng dòng, lưu G02 như bằng chứng lịch sử về lỗi. Không bật đặc trưng thật. Khi có mâu thuẫn, khóa cập nhật gallery đến khi có ít nhất hai tracklet độc lập đã xác thực từ trước và không có đối thủ. Thử trực tiếp cả đường gọi qua API và CLI.

M03 khóa 24 bố cục synthetic với seed 0–23, bốn góc khảo sát cùng thứ tự và điểm đứng, tầm danh định 0,5–4 m, góc mở ngang 75°, hướng tham chiếu cố định +X và quay đều bốn hướng chính. Tiêu chí so trung bình thắng cả hai và tốt hơn trên ít nhất 18/24 bố cục so với mỗi đối chứng, không chấp nhận điểm đứng tại ô vật cản hoặc nguồn thiếu. Đo giao tia với vật cản liên tục có cả phần bị giấu khỏi bộ lập kế hoạch. Diện tích nhắm đến của Site03 là dự báo có điều kiện và không tăng số ô đã quan sát.

### K01 · Lịch sử quỹ đạo trước Fusion

X01 cho thấy khác thành viên ở một khung trước giao cắt làm đảo mã. [GMT, CVPR 2026](https://openaccess.thecvf.com/content/CVPR2026/html/Zhen_GMT_Effective_Global_Framework_for_Multi-Camera_Multi-Target_Tracking_CVPR_2026_paper.html) dùng lịch sử toàn cục để ghép với mục tiêu mới. [MVTrajecter, ICCV 2025](https://openaccess.thecvf.com/content/ICCV2025/html/Yamane_MVTrajecter_Multi-View_Pedestrian_Tracking_with_Trajectory_Motion_Cost_and_Trajectory_ICCV_2025_paper.html) kết hợp nhiều mốc so với quỹ đạo. Thử ý tưởng bằng gán một đối một từng camera trước Fusion, tiết kiệm bộ nhớ bằng giữ lịch sử chuyển động và nguồn, không dùng ngoại hình trên dữ liệu thật. Một camera không được cấp hai phiếu cho một mã cùng khung. Mỗi phiếu mạnh phải có biên so với cả hai hướng cạnh tranh. Hai chủ mạnh khác nhau là cạnh cấm. Cạnh cùng chủ không được đảo cạnh đã cấm theo bằng chứng hình học. Không cấp chủ cho nguồn mới qua tái kích hoạt chỉ dựa vào số local.

So lại G02R joint_causal bằng luồng tích hợp trực tiếp từ A01, chưa đọc GT, kiểm byte. Thử riêng phân tách theo phiếu mạnh trước Fusion, thêm thông tin phiếu vào bộ gán, sau đó tách kiểm chứng nguồn đã đổi tracklet khỏi lịch sử, với chuyển động và trạng thái qua khoảng trống. Giữ nguyên các điểm trước và sau support trong bản lưu, không tăng ngân sách giữ mã. Chấm trước sau với cùng mẫu số, mục tiêu ưu tiên hạ tỷ lệ lẫn và FP cặp so với G02R mà không suy giảm IDF1 quá 1 điểm phần trăm trên hai phiên phát triển. Không thay gate chung. Các đơn vị công thức gồm giây, mét và số phiếu, chưa được kiểm chuẩn như xác suất.

### K02 · Phủ đường đi toàn phiên từ các đoạn ngắn

K01 dùng cùng lịch sử để quyết định nhóm và ID tạo ra xung đột quay lại bước gán. Tách hẳn thời gian khỏi gom nhóm. Khóa nhóm và logit G01R joint. Tách quỹ đạo ngắn khi cặp liền kề thiếu biên hoặc thiếu nguồn chung. Chi phí nối đoạn gồm liên tục nguồn **cùng tracklet**, vị trí, thời gian giữa hai đầu và sai lệch chuyển động hai phía. Dùng gán thưa trên đồ thị có hướng tiến thời gian, cho phép không nối. Không dùng ID từ G04, không thêm khung hay xóa mẫu. [Li và cộng sự](https://openaccess.thecvf.com/content/CVPR2022/html/Li_Learning_of_Global_Objective_for_Network_Flow_in_Multi-Object_Tracking_CVPR_2022_paper.html) nêu tính nhạy với hàm mục tiêu toàn luồng. [OC-SORT](https://openaccess.thecvf.com/content/CVPR2023/html/Cao_Observation-Centric_SORT_Rethinking_SORT_for_Robust_Multi-Object_Tracking_CVPR_2023_paper.html) gợi ý tính hướng từ quan sát thực.

Đối chiếu lũy tiến với G02R joint_raw và joint_refined. Đo riêng ghép liền một đối một, giải toàn cục chỉ đầu mút, thêm nguồn, thêm chuyển động và thêm làm trơn. Kết quả toàn phiên luôn là ngoại tuyến. Điều kiện cho giả thuyết là tăng tối thiểu 1 điểm phần trăm Spatial IDF1 trên hai phiên phát triển so G02R joint_refined mà không tăng nhầm, mất hoặc đổi, báo mọi suy giảm. So thêm với G01R joint có G04 và mốc chính. Chọn cửa sổ hữu hạn theo giây, cùng ngưỡng mọi góc. Giữ nguyên gate chung.

### S03 · Nhiễu trực tiếp trên đầu vào cố định

So Duel và luồng độc lập K01 control tại cùng cửa hàng, cùng khoảng khung và cùng tập sau nhiễu. Giả thuyết độ ổn định ID của quan sát liên tục còn phụ thuộc vào đồng hồ và thay đổi độ phủ góc. Đối chứng sạch phải khớp SHA trước mọi so sánh. Mất hoàn toàn từng camera, đồng thời C3 và C6, dịch chuỗi nguồn C4 ±5, C3 +1, C6 −1 khung, dịch tọa độ sau chiếu 0,2 m danh định C3 hoặc C6, bỏ ngẫu nhiên 10% hoặc 40% các hộp đã vào local với seed 22012. Thêm vùng che nhân tạo một giây mỗi mười giây, vị trí theo trung vị các tia của chính khung đầu vùng che, không sử dụng nhãn. Khóa dữ liệu trước chấm, giữ đúng ánh xạ khung nguồn khi chuyển phiếu đánh giá và bảo toàn toàn bộ trục thời gian khi dịch. Không điều chỉnh K/E hoặc đồng hồ thực. Không tuyên bố đo độ chính xác detector. Cả trường hợp dùng khung sau để mô phỏng đều đánh dấu ngoại tuyến. Mục tiêu kiểm đường lỗi là không vỡ luồng hoặc mất nguồn không ghi nhận, không tự nối nhầm mã theo khóa số của góc còn lại. Báo độ chênh so sạch và so hai phương pháp, gắn cờ giảm quá 5 điểm Spatial IDF1 hoặc tăng quá 25% đổi, nhầm, thiếu trên cùng phiên. Đây là phép sàng lọc lỗi, không thay gate.

### R05 · Dừng tự xác nhận và sửa dòng bằng chứng

Phản biện lần hai tái hiện lịch sử đủ để tách hai nguồn tại cùng một vị trí suốt 21 khung, rò chủ giữa hai đoạn cùng số và thiếu ứng viên tranh cột khi mở khóa đặc trưng. Kiểm thử đầu vào tổng hợp trước sửa. K01R phải chặn tự cấp thêm bằng chứng cho các đầu cạnh mà chính phiếu trước đó đã tách, dùng đúng khóa liên tục cả khi chấm và cập nhật ở nhánh scoped, khóa ghi đặc trưng khi còn đối thủ theo một trong hai hướng. Bổ sung tâm và đặc trưng khoảng cách đúng ở đầu vào support. Yêu cầu chứng minh lại SHA luồng control. Giữ K01 cũ để kiểm toán. Tách ảnh hưởng đến số liệu ra khỏi kết luận có lỗi logic.

### K03 · Học điểm cạnh từ phiên khác bằng dữ liệu tổng hợp theo cặp

Kết quả K01R và K02 cho thấy hai nguy cơ. Lịch sử ID đưa lỗi trở lại phân hoạch và tối ưu các đoạn ngắn dễ sinh thêm mã. Trước khi thử mô hình nặng hơn, kiểm tra bộ phân loại cạnh tuyến tính có phạt L2. [ReST](https://openaccess.thecvf.com/content/ICCV2023/html/Cheng_ReST_A_Reconfigurable_Spatial-Temporal_Graph_Model_for_Multi-Camera_Multi-Object_Tracking_ICCV_2023_paper.html) học quyết định giữ cạnh. Ở đây chỉ dùng hồi quy logistic lồi theo [hàm mất mát chuẩn](https://scikit-learn.org/stable/modules/linear_model.html#logistic-regression) và [L-BFGS-B](https://docs.scipy.org/doc/scipy/reference/optimize.minimize-lbfgsb.html) trong SciPy hiện có. [Guo và cộng sự](https://proceedings.mlr.press/v70/guo17a.html) nhắc về kiểm chuẩn riêng. Không gọi đây là bản tái hiện ReST.

1. Fit A chỉ dùng D16 của Retail 0 phát triển, đánh giá phát lại Retail 1. Fit B chỉ dùng D16 của Retail 1, đánh giá Retail 0 và hồi cứu Retail 3. Không fit R3. Tuyệt đối tách recording cho bộ học cạnh mới. Nhóm C và nhãn cùng recording ở những nghiên cứu trước vẫn là hạn chế của toàn pipeline. Không đổi cấu hình production. Chỉ chạy CPU ngắn trên đặc trưng gọn của dự đoán đã khóa. Tệp hệ số cục bộ không chứa mã hay ảnh.
2. Cặp khác camera, chỉ cạnh hợp lệ theo joint. Nhãn proxy bằng hai phiếu D16 cùng hoặc khác người. Thiếu một phiếu thì bỏ khỏi fit và thống kê chất lượng cạnh. Mọi dự đoán vẫn giữ nguồn thiếu phiếu. Không dùng số người, tên cửa hàng, camera, giá trị local ID, vị trí tuyệt đối hay ID toàn cục làm đặc trưng. Điểm đầu vào gồm sai lệch không gian và độ phân tán, độ tin cậy hộp, sự ổn định sai phân hai đoạn trong lịch sử, và lợi thế trước các ứng viên khác. So ba mức đặc trưng cùng mẫu và cùng phạt một đơn vị sau chuẩn hóa, không tìm ngưỡng trên phiên đích.
3. Bộ fit có thể đọc nhãn của **một** nguồn phát triển. Chỉ xuất hệ số và thống kê tổng. Bộ dự đoán ở tiến trình khác, chỉ đọc A01 và hệ số niêm phong của recording khác. Cấm nhập công cụ chấm vào mã dự đoán. Fit có nhãn riêng của K03 khác với phép kiểm chuẩn D02 đã bị bác bỏ. Không đưa D02 vào pipeline. Phải kiểm băm đầu vào, nguồn và khóa hệ số. Hệ số là điểm quyết định chưa xác nhận như xác suất. Đo log loss, Brier và sai khác hiệu chỉnh trên các cạnh đủ hai phiếu theo khoảng điểm bằng nhau.
4. Chấm riêng tác động của điểm cạnh và quyền bác bỏ cạnh không thuận lợi. Baseline joint giữ trực tiếp phân hoạch và ID G02R, phải khớp byte. Không thay mạng support, cơ chế ID, vùng chấm hay nhãn. Đo trước sau Fusion trên nguồn giữ được và số nhóm lẫn. Tiêu chí kỹ thuật là giảm lỗi cặp trên cả hai phiên, không làm mất quá 2 điểm phần trăm recall cặp, không giảm Spatial IDF1, không tăng nhầm và thiếu so G02R. Điều kiện Research Champion vẫn như đầu giao thức.

### E01 · Liên kết xuyên suốt trên hai bản đồ mô phỏng

Mẫu ShopMap trước đây cấp sẵn một ID. Giả thuyết có thể thay bằng các hộp chưa có mã, giữ nguyên hợp đồng miền, điều kiện nguồn, vị trí và phiên khi liên kết nhiều người. Dùng hai fixture do ShopMap sinh, 4 camera mỗi bộ, kiểm SHA. 15 Hz, 180 khung, hai người đối hướng và ca đông 6 người. Chọn các lối đi từ hình học từng cảnh. Một ca đối chứng pinhole sạch, ca che do nội thất, mất camera, mất detection với khoảng khuất toàn góc, và ca đông cùng đặc trưng hình học. Không dùng appearance thật. Đổi thứ tự hộp bằng seed cố định. Dùng [ByteTrack](https://github.com/FoundationVision/ByteTrack) đã ghim trong dự án. Chỉ hộp có detection mới vào sổ. Tách bảng người mô phỏng ra khỏi đầu vào. Dùng Core 2.0 không G04, support chỉ kiểm hiện diện hộp vì không có mạng được huấn luyện cho cảnh tổng hợp. Giữ mọi nhóm và ghi xung đột.

Chuyển ID đã gán và pixel thực sự được dùng qua adapter ShopMap. So phép chiếu tia với homography, tâm hợp nhất của adapter và tâm lọc nhân quả riêng. Yêu cầu không trùng hay mất nguồn vô cớ, không đổi ID khi bật chẩn đoán, sai số chiếu hai cách dưới 10⁻⁶ m mô phỏng. Từ chối sai phạm vi, sai phiên, sai thời gian hoặc MAP_ONLY. Hai người sạch phải giữ mã xuyên suốt, không đổi và không trộn nguồn. Báo cáo lỗi với ca khó kể cả khi luồng hoàn tất. Chấm theo người, nguồn, ID, số người, thời gian lưu và chuyển vùng sau khi đóng kết quả. Tất cả chỉ là synthetic, không kết luận chất lượng khách thật, không thay gate.

Điểm E01. Phép ghép sàn độc lập ưu tiên số cặp trong 0,5 m rồi tối thiểu hóa tổng sai lệch. Tối đa hóa số khung khớp theo mã suốt phiên bằng gán một đối một lần hai. Tính thời gian một người ở mỗi phần ba mặt bằng theo trục X bằng tổng số khung chia cho 15, tính cả ô trống, không lấp khoảng mất. So chuỗi chuyển vùng không tính lặp liền kề, chấm riêng ảnh hưởng khung trống. Hai bộ này không so điểm trực tiếp với Retail. Khóa trước khi mở đáp án.

### D04 · Phân rã mất IDTP trên cùng phép ghép sàn

K03 time tăng Spatial IDF1 trên Retail 1 dù số đổi cao. Trên mỗi đường đã khóa, lập ma trận số lần ghép sàn theo người và ID. Tổng TP trừ tổng cực đại từng hàng là tổn thất do mỗi người đi qua nhiều ID. Tổng cực đại hàng trừ IDTP là hao hụt bổ sung của ràng buộc gán ID toàn cục một đối một. Tính riêng TP trừ tổng cực đại cột để lượng hóa một ID đi qua nhiều người, không cộng hai lần. Kiểm tổng với bộ chấm đã khóa cùng mẫu số. Phân loại đổi mã liền khung khi cả ID cũ và mới đều còn đồng tồn tại hoặc khi một ID biến mất. Đo tỷ lệ quay lại trong 1, 5, 15 khung liên tục và bằng chứng lẫn tại hai đầu, trùng vị trí và nguồn. Đây là chẩn đoán hậu nghiệm, không sửa evaluator hoặc thước đo. Nguồn định nghĩa [ID measures](https://arxiv.org/abs/1609.01775), [HOTA](https://arxiv.org/abs/2009.07736) và mã chấm Phase 2.

### K04 · Phân hoạch có chi phí dương và âm

Cạnh xung đột chắc chắn luôn cấm. K03 bác bỏ cứng từng cạnh điểm âm gây nhiều nhóm nhỏ. Nhánh penalty của K03 chỉ còn trọng số dương nên mọi clique trọn vẹn đều được ghép. Thử một hàm mục tiêu khác dựa trên multicut trong [LMGP](https://openaccess.thecvf.com/content/CVPR2022/html/Nguyen_LMGP_Lifted_Multicut_Meets_Geometry_Projections_for_Multi-Camera_Multi-Object_Tracking_CVPR_2022_paper.html) và mô hình hệ số có dấu của [DeepCut](https://arxiv.org/abs/1511.06645) phương trình 8, 12. Tối đa hóa tổng logit cặp trong các nhóm, ghi riêng điểm âm ở bên trong. Không coi các cạnh là độc lập có xác suất đúng. Cấm cặp cùng camera hay ngoài rào kiểm hình học, thời gian bất kể các cạnh kề. Cho phép không liên kết. Không đưa điểm ID đã chọn về đầu vào. Giữ máy quản lý ID, phép chiếu và mô hình support của K03.

Dùng đúng hai fit tách recording của K03. Các nhánh signed_time, signed_rivals dùng cùng đặc trưng với từng đối chứng K03 time, rivals. Sau đó history dùng trung vị logit rivals qua đúng 5 độ trễ của đồ thị và khung hiện tại khi có cùng đoạn, không mở lại cạnh cấm. So byte control với G02R. Kiểm bằng liệt kê mọi phân hoạch nhỏ, cạnh âm, điểm đồng hạng, bộ giải xấp xỉ khi thành phần dương lớn hơn 13. Bác bỏ nếu không giảm số đổi và số cặp cùng người bị tách so với nhánh K03 tương ứng trên hai phiên phát triển, tăng nhầm, tăng lẫn so với K03 control hoặc giảm Spatial IDF1 so với control. Không thay cổng nghiên cứu chung, không điều chỉnh trên hồi cứu.

### R06 – E01R · Khóa liên kết ở hai đầu và thời lượng

Rà soát E01 trước nghiệm thu cho thấy bộ chấm có thể nhận sai FPS và tráo chỉ số detection. Tái hiện ca âm, chặn tại nguồn, adapter lẫn đánh giá. Bổ sung kiểm đủ 180 khung, mốc 0, 15 Hz, provenance, tập hộp theo camera, định danh và ảnh nguồn, kiểm chỉ số trong đáp án. Thêm đếm chuyển vùng có khoảng trống, không ghi đè số đo lộ trình ban đầu. Áp lại phép đo cho toàn bộ 10 hồ sơ và so từng trường cũ với E01. Cập nhật băm phụ thuộc Node và đóng gói cục bộ các tệp chưa được quản lý trong Git. Không đưa thay đổi sẵn có của người dùng vào commit. Lưu các tệp chỉ dẫn cho phép kiểm tra ngoại tuyến.

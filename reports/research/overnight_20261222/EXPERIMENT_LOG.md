# Nhật ký nghiên cứu ngày 22/12/2026

Giờ Việt Nam UTC+7. Commit nền `61f7ee5da66bc352d40570bb2b7b542fd69c8d89` với thay đổi cục bộ. Mỗi lần chạy dùng thư mục riêng trong [bộ hồ sơ tại máy](../../../.cache/overnight-20261222-1797880874870/). Bản chụp 19 tệp đầu phiên có SHA-256 `844f524e69adda57955e34d3aa6c9031dd2d09cebdbcffa40866bac2fe25b487`. Không dùng Retail 5/6, không huấn luyện. Nhãn chỉ dùng chấm sau khi khóa dự đoán.

## B00 · 02:21–02:24 · Kiểm tra đối chứng

Cần tái lập Core 1.0, 64 dự đoán ID5, 12 bộ chỉ số, cảnh tổng hợp và bản dựng từ cache trước khi chỉnh thuật toán. Nếu sai dấu băm, phiên, đơn vị hoặc khớp thì dừng nhánh đó. Đạt, xem [mốc ban đầu](BASELINE_REPORT.md). Chạy CPU, một luồng tính toán NumPy. Tệp baselineMOT, baselineMap và baselineCrop ghi thời điểm và thời lượng.

## T01 · 02:24 · Chuyển nguồn giữa hai mã

Theo [StrongSORT, LMGP, ReST và OC-SORT](RESEARCH_LOG.md), hai mã có thể cùng xuất hiện ngắn dù phần lớn nguồn bám một hành trình. Thử mã ID6 có sẵn trước khi dừng phiên trước. Giữ nguyên tọa độ, nhóm và thứ tự từng nhánh gốc. Thử `isolated`, `direct`, `context`, `split` trên ID5. So thêm `split` trên Duel và lịch sử chưa phục hồi, giữ hai mã ID5 đã can thiệp. Dự toán vài phút CPU, không dùng GPU. Cần tăng IDTP, giảm đổi liền, không thêm đổi mới, không giảm số khớp, bám trọn hoặc tăng mốc thiếu, phân mảnh, lẫn người. Áp dụng thêm điều kiện gốc trong g04-duel-fusion.json. Cải thiện trên tập phát triển chưa đủ thay Champion.

## M01 · 02:24 · Đánh dấu vùng chưa đủ bằng chứng

Theo [MRPT và Open3D](RESEARCH_LOG.md), không thể suy ra sàn trống chỉ vì không có hộp kệ. Chạy trên lưới ShopMap Crop đã khóa và cảnh tổng hợp. Phân loại đủ diện tích, giữ riêng vùng không có mẫu, vùng xung đột và hộp vật cản. Dự toán dưới một phút CPU. Loại nếu có sai phiên bản, mất diện tích, ô trống được kết luận là đi được hay thay quyết định MOT.

### T01 · Kết quả lúc 02:25:36 · Loại

Chạy dự đoán và chấm 36 tệp, mã 0, 54,20 giây. [Kết quả](../../../.cache/overnight-20261222-1797880874870/T01/metrics.json). Retail 1, ID5 → split tăng IDTP 16.050 → 17.632, giảm 544 → 541 đổi liền nhưng tăng phân mảnh 89 → 93. Riêng [0,2896) khi gán lại ID toàn đoạn, IDTP 11.584 → 13.332. Retail 0 A tăng 6.351 → 7.309 IDTP nhưng thêm hai đổi liền, mất một, bám nhầm tăng 21 → 26. Hai đầu 493–494 khớp hai tham chiếu khác nhau. [Rà soát](../../../.cache/overnight-20261222-1797880874870/review.md) tái hiện ba lỗi. Không đưa T01 vào cấu hình tốt nhất. Lưu nguyên bản trong checkpoint trước phiên để tái lập.

## T02 · 02:26 · Giới hạn đoạn liên tục và bảo toàn tranh chấp

Theo hướng kiểm tra từng tracklet của LMGP và quan sát của OC-SORT, giả thuyết nguồn cấp lại và hai chuyển giao hòa điểm gây ghép nhầm. Cấm chọn một đầu từng có nhiều đối thủ dù có cặp hòa. Chỉ nhận phiếu khi hai neo có bằng chứng liên tục qua biên. Tách phạm vi đổi tên tại mất nguồn, đổi nhóm xa hoặc hở trên một giây. Từ chối hai điểm đồng hiện cả hai bên khi không thể khẳng định hướng chuyển. Kiểm bằng hồi quy tổng hợp, sau đó cùng bốn đầu vào T01, chi phí khoảng một phút CPU. Giữ phép chấm gốc, chỉ thu hẹp số đếm giải thích theo đúng các điểm đã đổi. Điều kiện như T01 và ba lỗi phải được chặn.

### T02 · Kết quả lúc 02:28:03 · Loại khỏi Champion

36 dự đoán, mã 0, 50,01 giây. [Số liệu](../../../.cache/overnight-20261222-1797880874870/T02/metrics.json). Retail 0 giữ kết quả từng đối chứng. Retail 1 với lịch sử và phục hồi còn 542 lần đổi, không có đổi liền mới, IDTP 16.129, phân mảnh 92 so với 89 của ID5. Tại 1496 mất nguồn chung với mốc trước, ngắt liên kết tạo đuôi mới. Giữ các kiểm tra an toàn. Không dùng mức tăng nhỏ này để chọn mô hình.

## T03 · 02:28 · Ba camera với một neo bền

Tại một lần chuyển, hai góc có thể chỉ vừa trở lại sau mất dấu trong khi một góc bám liên tục. Theo cách kết hợp bằng chứng yếu của Hybrid-SORT và đồ thị đa góc LMGP, thử nhánh bổ sung cần ít nhất ba nguồn chung xuyên mốc, đa số lịch sử ổn định, một khóa bám liên tục tối thiểu 0,4 giây ở mỗi phía và hai nguồn đồng hành liên tục tối thiểu 0,2 giây ở mỗi phía, khoảng cách giới hạn như nhánh direct. Không dùng phiếu của nguồn trước khi trở lại. Đối chứng riêng chỉ ba góc và kết hợp với direct. Chi phí khoảng một phút CPU. Dùng lại chỉ tiêu T01, đánh giá thêm số khớp cùng tham chiếu ở cả hai đầu. Bác bỏ nếu nhầm nguồn, suy giảm ràng buộc hoặc thay đổi quyết định khi tắt.

## M02 · 02:28 · Mặt sàn bền vững theo góc

Ba trong sáu góc đóng góp gần như toàn bộ điểm sàn. Theo RANSAC, Huber và Open3D, thử tái ước lượng mặt sàn từ đồng thuận đã có bằng bình phương tối thiểu có trọng số bền vững. So riêng trọng số đều, cân bằng đóng góp theo căn số mẫu và đối chứng gốc. Đánh giá trên cùng điểm bằng tỷ lệ trong 0,15 m, trung vị và P95 độ lệch tuyệt đối Z, độ lệch khoảng cách tâm camera và bỏ lần lượt từng góc có mẫu. Cùng chiều cao công bố và cache Crop. Không dùng tỷ lệ trong mẫu RANSAC làm mục tiêu. Cần cải thiện trên phần bỏ ra, không giảm độ phủ hoặc làm xấu hình học camera, không nâng trạng thái bản đồ. Dự toán dưới hai phút CPU. Không fit khi thiếu miền sàn hợp lệ.

### T03 · Loại khỏi Champion

[44 dự đoán](../../../.cache/overnight-20261222-1797880874870/T03/metrics.json). Không có lần chuyển đạt ba chuỗi liền kề. Tổ hợp giảm hai đổi liền trên Retail 1 nhưng tăng bốn phân mảnh so với ID5. Đã chặn cạnh nối phần dư ngoài nhật ký. 28 ca kiểm độc lập cuối đạt sau khi chặn cả kiểu float và bool giả số nguyên ở scope và camera. Không đưa nhánh thất bại vào đường chạy mặc định.

### M01 · Chấp nhận công cụ chẩn đoán

[Đếm vùng](../../../.cache/overnight-20261222-1797880874870/support_checked.json) và [phản biện](../../../.cache/overnight-20261222-1797880874870/gridreview.md). 5.637 ô hoàn toàn trống cộng 60 ô chỉ có một điểm cao thành 5.697 ô thiếu bằng chứng theo cùng quy tắc vẽ ShopMap. Tái hiện lỗi thêm cột rỗng với bước 1/6, mã 1, rồi sửa, đạt 14/14, mã 0. Hash kết quả trên cảnh thật giữ nguyên trước và sau. Commit `4e4cf7b` trên nhánh `research/smartstore-20261222` chỉ gồm module tắt mặc định và kiểm thử. Chưa cập nhật mô hình.

### M02 · Loại

[Đối chứng trên 283.020 điểm sàn](../../../.cache/overnight-20261222-1797880874870/planes.json), 5 lượt bỏ từng góc, C4 không có mẫu nên trả null. Tỷ lệ khớp bình quân từng góc bỏ ra tăng từ 63,8000% lên 63,8228% với dạng cân bằng. Trung vị trên toàn bộ điểm tăng từ 18,76 lên 20,41 mm danh định. Thay đổi nhỏ, có đánh đổi và không giúp C4. Chưa thay thuật toán RANSAC.

## M03 · 02:34 · Đối chiếu độ sâu với hiệu chuẩn

Mốc Git `4e4cf7b`. Khi có bộ K và tư thế đúng nguồn, thử thay K,E của VGGT bằng camera theo hồ sơ đã hiệu chỉnh và so riêng hiệu chỉnh tỷ lệ độ sâu bằng stereo. Dựa trên kiểm tra nhất quán hình học của MVS và tài liệu COLMAP. Tách ô pixel thành hai phần theo ô bàn cờ 32 px. Chỉ dùng một phần để ước lượng tỷ số trung vị, chấm phần còn lại. So trên cùng raster, giữ riêng số cơ hội và tỷ lệ khớp sâu hai chiều trong 5%, sai số tương đối và độ khớp phân đoạn. Cần cải thiện cả số cặp điểm đồng thuận, tỷ lệ, sai số độ sâu trên ô giữ lại và vùng phủ. Nếu dùng hiệu chuẩn làm đầu vào, không tính sai số camera so với chính hiệu chuẩn như cải thiện. Chi phí dự kiến dưới 2 phút CPU. Không xác nhận tỷ lệ, đường đi hoặc quyền ghép quỹ đạo.

## T04 · 02:34 · Liên tục khi camera cấp lại mã

Theo OC-SORT và Hybrid-SORT, một góc có thể cấp lại mã trong khi các góc còn lại vẫn bám. Giả thuyết dùng khóa nối tạm chỉ trong lịch sử Duel khi một người được ít nhất hai góc khác chứng kiến, khóa cũ biến mất, khóa mới chưa từng xuất hiện, cùng camera, chuyển động sàn và hộp tương thích. Phải giữ khóa gốc ở đầu ra. Chạy khớp Duel với cùng mô hình, không thay trọng số. Đối chứng trên tập phát triển và stress test đổi khóa có kiểm soát, đo theo khớp sàn cố định, số đổi phát sinh và phân mảnh. Không coi stress test là phiên thực mới. Cần cải thiện theo giao thức cũ và không có hồi quy khi tắt. Dự toán vài phút cho gốc, kiểm tra độ bền theo lô nếu đủ bằng chứng.

### M03 · Kết quả lượt đầu

[Độ sâu theo góc](../../../.cache/overnight-20261222-1797880874870/depth.json). Chấm 247.214 pixel giữ lại từ stereo, tỷ lệ sai lệch trung vị giảm từ 14,79% xuống 4,93% khi hiệu chỉnh từng camera. Nhưng khớp đa góc theo độ sâu giảm từ 78.484/106.567 xuống 17.349/99.380, bản dựng mất liên thông. Bác bỏ. Giữ bộ đo độc lập, chờ kiểm chung miền theo [đánh giá QA](../../../.cache/overnight-20261222-1797880874870/geometryQA.md).

## M04 · 02:37 · Độ nhạy theo mẫu số

Mốc `4e4cf7b`. So bốn phép chiếu M03 trên giao các bộ ba pixel nguồn, camera nguồn và camera đích hợp lệ. Từng nhánh dùng đúng camera, raster, nhãn, quy tắc lấy gần nhất và ngưỡng riêng của cùng bộ đo nhất quán trước đó. Đích chiếu theo nhánh có thể là pixel khác. Giả thuyết thứ hạng giữ nguyên khi so trên điểm chung. Phải tái tạo số cơ hội, số khớp toàn bộ trước khi xét giao. Dự toán 20 giây CPU. Không dùng để điều chỉnh tham số.

### M04 · Chấp nhận phép đo miền chung

Hash kết quả chi tiết ở [đối chiếu miền chung](../../../.cache/overnight-20261222-1797880874870/depth_checked.json). Kiểm lại toàn bộ số liệu bốn nhánh M03 trùng trước khi thêm phép đo. Trên đúng 86.649 bộ ba, tỷ lệ khớp lần lượt là 75,55% với bản gốc, 49,36% khi thay camera, 47,47% khi thêm tỷ lệ chung, 17,36% khi thay tỷ lệ riêng. Loại cả ba cách thay đổi. Bộ chẩn đoán đã được lưu tại `4c68ee6`. Kiểm thử Python ShopMap đạt 30/30 bằng unittest discover sau khi lệnh theo tên gói bị trùng tên `tests`, Node 10/10.

### T04 · Kiểm soát phiên bản

Hai lần đầu trên dữ liệu gốc và đổi tên toàn phiên cho đúng kết quả Duel. Một lượt mô phỏng bị chặn trước chấm do module cập nhật sau khi khởi chạy. Không dùng lượt đó. Phiên bản bổ sung kiểm tra khóa nguồn đồng hành bị cấp lại. Tái chạy từ đầu trong các thư mục T04b, T04b-control, T04b-one với mã đã cập nhật.

## T05 · 02:42 · Khởi động lại cả camera

Git `4c68ee6`. T04 không chỉnh mã tự nhiên. Trong Retail 1, 224/347 mã bị loại khi xét khoảng trống toàn phiên. Theo OC-SORT, Deep SORT và hình học hộp của G04, xét sự kiện toàn bộ tập khóa biến đổi trong hai khung liền kề của cùng camera có từ hai hộp mỗi phía. Đòi hộp nguyên vẹn và duy nhất hai chiều, chuyển động sàn hợp lý trên đoạn liên tục, từ chối cạnh tranh. So riêng cần một góc đồng hành với cho phép chỉ dùng hộp khi có ít nhất hai cặp hộp rõ. Không sử dụng tên khóa đặc biệt, nhãn, số camera, thời điểm mô phỏng hay ID nhóm để phát hiện sự kiện. Không đổi XY và khóa lưu ở đầu ra.

Dự tính vài phút CPU cho gốc, đổi tên cả phiên và can thiệp lần lượt từng góc tại trung điểm. Nếu có cơ hội, mở rộng theo các khoảng thời gian bằng nhau với cùng tiêu chí. Đo số sự kiện phục hồi đúng khóa theo phép can thiệp, số trường hợp sai hoặc chưa rõ, đổi liền phát sinh, khoảng trống, phân mảnh, IDTP so với Duel không bảo vệ và Duel trước mô phỏng. Cần tránh nối nhầm, không làm xấu đối chứng và có lợi trên dữ liệu gốc để xét thay mô hình. Kết quả mô phỏng chỉ đánh giá độ bền khi cấp lại khóa.

### T03-final và T04b · 02:45 · Loại phương pháp

Tái chạy T03 sau sửa kiểm kiểu, 44 tệp dự đoán và toàn bộ trường kết quả trùng. T04b gốc và đổi tên cả phiên trùng Duel, 24 can thiệp mô phỏng cũng không kích hoạt hai quy tắc sửa. Một lần mô phỏng khởi động lại C3 Retail 1 tăng 4 đổi liền và 1 đổi sau trống. [Phản biện](../../../.cache/overnight-20261222-1797880874870/alt.md) và [kiểm tra độc lập](../../../.cache/overnight-20261222-1797880874870/driftreview.md).

### T05 · Giao thức chấm phiên bản 2

T04 giữ nhóm cố định nhưng kế thừa yêu cầu phải giảm khung trùng. Lưu cờ gốc trong `gateOriginal`, tách khỏi cảnh báo suy giảm. Giữ nguyên bộ chấm sàn cũ. Tính thêm gán ID tối ưu theo đúng cặp điểm gốc, thống kê sai khác khi ghép lại và yêu cầu không mất cặp. Khóa hash thứ tự, XY và nguồn từng điểm, luồng hộp cục bộ cho mọi lô. Chạy lại cả đối chứng và hai phương án T04, không ghép chỉ số từ hai phiên bản. Giữ lựa chọn vận hành bị chặn.

## T06 · 02:47 · Phục hồi nguồn bị loại trước khi gán

Git `4c68ee6`. [Phân tầng đầu ra Duel](../../../.cache/overnight-20261222-1797880874870/T06-pre.json). Tại Retail 1, 484/553 lần đổi có ít nhất một đoạn bám tối đa hai khung. Trong nhiều trường hợp một nhóm hai nguồn ở giữa hai người trong khi hai hộp cục bộ của nhóm lâu đời vẫn còn nhưng không vào nhóm nào. Ví dụ các mốc 348, 800 và 914 có nguồn C1 và C2 của hai nhóm khác nhau trước và sau. Không dùng số khung hoặc mã cụ thể làm điều kiện.

Từ [OC-SORT](https://arxiv.org/abs/2203.14360), StrongSORT và ReST, thử tái tạo nhóm qua cửa sổ ngắn bằng nguồn có hộp liên tục và hai đầu có cùng mã trong lượt thăm dò Duel. Không học theo nhãn và không thêm người. Khi số nhóm hai bên cân bằng, chọn gán một đối một duy nhất qua nguồn và vị trí nội suy, từ chối khi các phương án sát điểm. So đổi mã ở đầu ra, phục hồi nhóm trước Duel, thay thêm XY và tổ hợp. Giữ số điểm và thứ tự, báo riêng nguồn mới, nguồn đổi nhóm, khớp cố định theo vị trí trong mảng và khớp lại, lỗi hộp, phân mảnh, IDTP và tỷ lệ bám 10 giây. Bác bỏ khi có đổi mới, thiệt hại IDTP hoặc suy giảm cổng cũ. Chi phí dự kiến vài phút CPU.

## T07 · 02:47 · Hoán đổi hai đoạn đồng hiện

Git `4c68ee6`. [Phản biện](../../../.cache/overnight-20261222-1797880874870/groupreview.md). Đồ thị LMGP và OC-SORT gợi ý kiểm bằng chứng tương hỗ. Với 98 lần có hai mã đồng hiện cả hai khung, chỉ đổi chéo đoạn khi có hai neo hai phía, cùng cải thiện nguồn và chuyển động, không cạnh tranh với mã thứ ba. Không thay các điểm sàn hoặc nguồn. Dùng cùng phép chấm cố định T06, so bảo toàn biến thể tắt, số cơ hội, số đổi mới, chuyển sau trống, phân mảnh và IDTP, bác bỏ tự động khi không có bằng chứng. Chi phí dự tính dưới 2 phút CPU sau khi triển khai.

### T05 · 02:49 · Bác bỏ bản đầu

So đối chứng không thay khóa và đổi tên cả phiên, bốn đầu vào giữ nguyên kết quả. Trên Retail 1, mô phỏng C3 cấp lại khóa tại giữa đoạn gây tăng 553 → 557 đổi, 65 → 66 sau trống, giảm IDTP 14.858 → 13.010. Cả peer và cascade đưa ba chỉ số về mốc trước khi gây nhiễu. Tuy nhiên C4 vẫn tăng một lần đổi sau trống, C6 có suy giảm chỉ số nguồn. QA tái hiện 4 trường hợp khóa tạm lan qua mất hộp. Không dùng lô này để chọn cấu hình.

## T05b · 02:49 · Kiểm soát hiệu lực của mã tạm

Mốc `4c68ee6`. Kiểm toàn bộ thời gian sống riêng hai khóa đổi ở nhánh peer và cascade. So với nhánh segment chỉ đổi tên trong đoạn liên tục sau ranh giới và bỏ trường hợp mã đầu đã xuất hiện ngắt quãng trong phạm vi 10 giây nhớ của Duel ngay trước đó. Không áp dụng thời lượng này làm ngưỡng mới cho Duel. Kiểm QA bắt buộc cho peer và cascade, kiểm riêng đoạn. Cần giảm tổn thất IDTP trong mô phỏng, đo cả số quyết định sai khóa và độ nhạy theo mốc thời gian. Giao thức 2, không chỉnh ngưỡng theo kết quả. Dự toán dưới 6 phút cho lượt thăm dò.

## T08 · 02:51 · Quan sát bị cắt đáy có góc khác chứng kiến

Git `4c68ee6`. Trên các ca 348, 800 và 914, hộp ở đáy ảnh 357–360 px khiến T06 bỏ qua cả nhóm, trong khi góc khác vẫn có hai hộp nguyên vẹn. Theo [ByteTrack](https://arxiv.org/abs/2110.06864v3), [Hybrid-SORT](https://arxiv.org/abs/2308.00783) và OC-SORT, thử dùng chuyển động của hộp cắt đáy để xác nhận tính liên tục, tuyệt đối không chiếu đáy bị cắt thành điểm chân. Cần góc nguyên vẹn độc lập trên từng đường, cả hai đầu đồng ý với nguồn yếu, giới hạn mất nguồn như T06. Giữ nguyên phép chấm, tách ảnh hưởng sửa ID và sửa nhóm, kiểm thêm điểm không có phiếu. Chi phí dự kiến 1–2 phút CPU, loại khi xuất hiện chuyển sai, mất khớp hoặc phân mảnh.

### T05b · 02:54 · Chưa chọn

Bản giới hạn toàn bộ thời gian sống không khắc phục C3. Bản giới hạn theo đoạn khôi phục 1.848 IDTP ở phép mô phỏng C3 nhưng tăng một phân mảnh trong một ca Retail 0 C. Bản gốc không có can thiệp. Kiểm thử trực tiếp 46/46 mã 0. Giữ mã nghiên cứu ngoài vận hành.

### T06 và T08 · Đính chính và bác bỏ

Việc lọc theo nguồn của đúng hai điểm đổi ID đã bỏ sót nhóm thứ ba ở các mốc 348, 800 và 914. Xem đủ khung, sáu hộp có mặt trong cả ba nhóm sàn. Vì vậy giả thuyết thiếu hộp bị bác bỏ cho các mốc này. Không có thao tác sửa ở các ví dụ đó ngay cả khi cho phép cắt đáy. Hai phương án cùng kích hoạt 4 sự kiện trên Retail 0 A và 2 trên Retail 1, không đổi 553 lần đổi ở Retail 1, thêm 1 IDTP. Retail 0 A giảm 111 → 103 ở nhánh project nhưng hai trong bốn hộp thêm thiếu phiếu xác nhận. Không dùng làm mô hình.

## S01 · 02:54 · Độ nhạy với sự cố ở các khoảng khác nhau

Mốc `4c68ee6`. Giả thuyết lợi ích T05b có thể chỉ đến từ một mốc. Giữ nguyên chính sách và bộ chấm trong toàn bộ lần chạy. Chia mỗi đầu vào thành 32 khoảng bằng nhau, đảo bit thứ tự để phủ rộng ngay cả khi hết giờ. Tại trung điểm, lần lượt tái gán toàn bộ khóa từng camera, từng cặp và cả sáu. Tối đa 32 × 22 × 4 kịch bản `synthetic` trên đầu vào thật. Không dùng như các phiên độc lập. Quan sát mất và tăng IDTP, thay đổi so với Duel gốc và với tình huống không sửa, phát sinh đổi mới, khôi phục chính xác chuỗi ID, sai khóa và các cảnh báo khác. Không chọn theo một tình huống riêng lẻ. Dừng khi đổi mã, lỗi lô, trống đĩa dưới 2 GiB hoặc gần 08:30. Dự toán khoảng 3–5 giờ CPU một luồng, có chốt từng lô trong thư mục S01. Ghi nhận cả lô chưa xong. Không dùng kết quả này thay chất lượng gốc.

### T07 · 02:55 · Bác bỏ

21/21 ca tổng hợp đạt. Bốn đầu vào đều không có giao cắt đáp ứng đồng thời điều kiện, dự đoán giữ nguyên. Không có cải thiện.

## T09 · 02:55 · Tách điểm có nguồn thuộc hai nhóm đang cùng hiện

Mốc `4c68ee6`. Trong các xung đổi đúng một khung rồi trở lại trên Retail 1, 87 trường hợp mất mã cũ, 61 trường hợp mã cũ còn và có phiếu phù hợp, trong khi nhóm mới có ít nhất một phiếu khác. Tại 348, điểm chứa hai nguồn mâu thuẫn cách tham chiếu 0,181 m, gần hơn điểm có nguồn phù hợp cách 0,342 m. Mốc 800 lần lượt 0,145 và 0,350 m. Ghép theo khoảng cách vì vậy dễ chọn nhóm lẫn.

Theo ReST và LMGP, xét các thành phần có dư một nhóm mà hai chủ giữ neo riêng và chuyển động phù hợp ở cả hai phía. Kiểm độc lập gán trước và sau Duel, cùng điểm chủ cũ, không xóa hộp. Đối chiếu số nguồn mâu thuẫn, khớp bị tách, mất hoặc cùng đích, kiểm định độ nhạy theo phép gán bắt buộc từ nguồn và số lần đổi mới. Giữ yêu cầu giao thức ID5. Không diễn giải chênh lệch sau ghép lại thành số nhận dạng đúng đã xác nhận. Dự toán 1–3 phút CPU.

### T09 · Loại

80 điểm được phân lại trên Retail 1. Nhóm xung đột 1.088 → 1.010. Sau Duel 459 đổi, trước Duel 458, 7 đổi mới ở nhánh trước, 8 ở nhánh sau. Tất cả 102 lần đổi bị loại đều chạm điểm tách. IDTP giữ 14.858. Khi cùng dịch các khớp sang điểm xa hơn trong 0,5 m, chính Duel còn 459. Chỉ chênh 1 thay vì 95 lần. Thêm một phân mảnh ở nhánh trước. Không coi đây là tiến bộ ID đã xác minh.

## M05 · 02:58 · Phân biệt vùng nhìn chân và phần thân

Mốc `4c68ee6`. Hàm visibility ở spatial.mjs trả outside_fov ngay khi chân ra ngoài, không xét thân có còn trong ảnh. Theo mô hình camera pinhole và phép giao tia với hộp, kiểm đoạn thẳng theo Z từ chân đến chiều cao giả thuyết, tách chiều cao ngoài vùng nhìn và bị che. So với bộ lấy mẫu độc lập trên cảnh synthetic và Site03 Crop theo lưới. Cần tái hiện ca cắt đáy, giữ nguyên đường cũ khi tắt, không gắn quỹ đạo lên Site03 và không loại detection. Chỉ xác nhận tính toán trên mô hình, chi phí dự kiến dưới vài phút CPU.

## T10 · 02:59 · Lịch sử mã chủ qua một khoảng ngắn

Mốc `4c68ee6`. Trên Retail 1, có 87 lần đổi rồi trở lại ngay sau một khung mà mã cũ không đồng hiện ở giữa. Có khi mã giữa chính là mã bền và hai mã đầu cuối sai. Thay vì tự động nối, so lịch sử của cả hai tên trong 0,8 giây hai phía với ít nhất hai nguồn đi xuyên khe. Chỉ xét mã giữa không hiện tại hai biên. Nếu một điểm không dùng hết các góc, hai neo cần có hộp liên tục trong cửa sổ xác nhận. Theo OC-SORT và ReST. Kiểm đối chứng chỉ ID, giữ nguồn, XY và thứ tự. Giữ từ chối khi lịch sử không phân định, có xung đột, đổi sau khoảng trống, phân mảnh hoặc đổi mới. Dự toán 1–2 phút CPU.

## T09b · 03:00 · Tranh chấp hai nguồn

Mốc `4c68ee6`. [QA độc lập](../../../.cache/overnight-20261222-1797880874870/qa9.md) tái hiện nhóm hai nguồn cách bốn mét vẫn được bỏ qua khi tìm bằng chứng cùng chủ. Xét cả đối thủ hai nguồn và kiểm lại thời gian sống của các góc trong cửa sổ. Không cho ngoại suy qua lần gán sang nhóm cạnh tranh. Kiểm bằng phản ví dụ trước và sau cùng dữ liệu T09, không đổi phép đo. Chi phí 1–2 phút CPU.

### T09b · 03:01 · Chấp nhận sửa lỗi kiểm tra, loại biến thể

Phản ví dụ hai góc lỗi trước sửa, mã 1. Lần sửa đầu làm mất đoạn nhiễu kéo dài sáu khung, mã 1. Chỉ chặn nhóm khác với nhóm đang xét, giữ kiểm tra tính liên tục của các khóa, 13/13 đạt mã 0. Retail 1 còn 72 lần phân lại, bốn xung đột trên 144 dịch chuyển và 140 chưa đủ phiếu. Nhánh trước Duel còn 470 lần đổi, phát sinh 7 lần đổi mới, đối chứng nhạy theo khớp còn 471. Không đủ điều kiện.

### T10 · 03:01 · Có tín hiệu trên tập phát triển

Ba đầu vào Retail 0 giữ nguyên. Retail 1, bốn sự kiện majority giảm 553 → 546, 65 → 64 sau trống, không tạo đổi mới, 14.858 → 14.860 IDTP. Tất cả khớp cố định trùng với ghép lại. Giảm số đổi trên nguồn có phiếu xác nhận cùng người từ 1.189 → 1.173 nhưng số đổi theo khóa cục bộ sau gián đoạn tăng 312 → 314. Không chọn. Cờ duplicateTicks theo quy tắc cũ đòi giảm khung trùng, trong khi nhánh này giữ nguyên số điểm và nguồn.

### S01 · Cập nhật cơ chế tiếp tục

Sau hai lô, rà soát phát hiện chưa kiểm lại tệp nén khi bỏ qua lô đã chấm. Tạm dừng ở biên lô. Bổ sung ghi tệp tạm rồi công bố nguyên tử và kiểm toàn bộ dự đoán, giữ nguyên thuật toán, chỉ số, tập đầu vào, kế hoạch 96 lô. Hai kiểm thử gồm thay bytes dự đoán đều đạt. Đã tiếp tục từ lô ba sau khi kiểm lại 84 tệp đầu. Cờ disturbed chỉ báo chuỗi mã thay đổi, không đồng nghĩa độ chính xác giảm.

### M05 · Lượt đầu

Tổng cộng 4.620 cặp vị trí và camera trong khung Site03 Crop. Không đặt điểm thử trong hộp vật cản. Mỗi cặp kiểm 256 tia theo chiều cao và một tia chân. 52 cặp được xếp ngoài ảnh theo chân nhưng có đoạn thân trong ảnh và không bị hộp chặn. Cả 52 được phân loại feet_outside. Sai số cực đại 0,003830 phần chiều cao so với lấy mẫu, dưới 1/256. Chỉ số tính toán trên mô hình, không phải tỷ lệ phát hiện khách.

## T11 · 03:02 · Thử T10 trên ID5 và kiểm quyền sở hữu từng nguồn

Mốc `4c68ee6`. T10 có hai trường hợp nguồn phụ gần nhất trước đoạn thuộc chính mã xen vào, tăng hai lần đổi theo nguồn sau trống. Một ca khác có nguồn thứ ba theo một chủ khác ở cả hai phía. Theo OC-SORT và LMGP, đối chứng giữ majority, từ chối khi nguồn ngắt quãng chuyển chủ hoặc đòi mọi nguồn giữa cùng xác nhận một chủ. Kiểm riêng trên Duel và ID5 có phục hồi. Không cộng phiếu qua khe, chỉ xét quan hệ gần nhất của nguồn khi tính rủi ro. Báo khớp cố định, mức cải thiện theo từng sự kiện, số trường hợp có bằng chứng trái chiều, không chấp nhận khi các chỉ số bảo vệ suy giảm. Dự toán 2–3 phút CPU.

### M05 · Chấp nhận công cụ chẩn đoán

Sửa lỗi chạm mép hộp do làm tròn ở mức máy, kiểm lại các trường hợp tiếp xúc. 20/20 Node đạt, chạy lại toàn bộ 4.620 vị trí và camera cho đúng kết quả lần đầu. Lưu tại `7b7a24c`. Tắt mặc định, không thay hàm cũ hoặc kết quả vận hành.

## M06 · 03:04 · Kiểm tra tỷ lệ bằng đường cơ sở giữa camera

Git `7b7a24c`. Theo Umeyama và hình học nhiều góc, thay duy nhất hệ số tỷ lệ từ độ cao trung vị bằng phép khớp khoảng cách các cặp tâm camera. So ước lượng trung vị, bình phương tối thiểu và hệ số đồng dạng. Vẫn giữ mặt phẳng, tư thế tương đối và raster VGGT. Khi chấm từng góc phải loại tâm hiệu chuẩn, điểm sàn và chiều cao góc đó khỏi bước khớp, đo khoảng cách cặp tâm và chiều cao trên góc giữ lại. Không dùng điểm lân cận làm nhãn thật. Camera VGGT vẫn được dự đoán chung. Cần cải thiện sai số giữ lại theo cả khoảng cách và chiều cao, không đổi kết nối và không suy giảm nhất quán nội tại. Không nâng trạng thái kiểm định vật lý. Dự kiến dưới hai phút CPU.

### T11 · 03:04 · Ứng viên nghiên cứu

Bốn đầu vào, đối chứng Duel và ID5 được chấm từ cùng dữ liệu. Nhánh `gap` trên Retail 1 giữ nguyên thứ tự, tọa độ, nguồn và mọi khớp. So Duel 553 → 550 đổi, 65 → 64 sau trống, 80 → 81/187 bám trọn 10 giây. ID5 544 → 541, 65 → 64 và 80 → 81. Mỗi nhánh tăng đúng 1 IDTP, số lần đổi theo nguồn sau trống giữ nguyên. Không nhân hai bằng chứng từ cùng ca. 589 có phiếu của hai chủ trong nhóm nên chưa xác nhận đúng người. Phương án majority giảm nhiều hơn nhưng tăng số đổi theo nguồn sau trống, strict lại tăng một mốc thiếu. Giữ trạng thái BLOCKED. Trong stdout lịch sử, bộ chấm dùng tên nội bộ duel cho mốc gốc kể cả khi truyền ID5. Trường control, policy.base và nhánh có tên riêng trong metrics.json mới là căn cứ đối chiếu.

## B01 · 03:04 · Tái lập bằng lệnh đóng gói

Mốc `7b7a24c`. Kiểm lại dấu băm toàn bộ tập kết quả B00 bằng lệnh chạy độc lập, chỉ định đường dẫn bằng đối số. Chạy từ cache, CPU, chuyển đầu ra Core sang thư mục mới trong lúc chạy rồi phục hồi thư mục gốc. Cần khớp chính xác B00.

### B01 · Đạt

Hai kết quả baseline.json khớp SHA-256 `689f5bfc84c2baf073e94e2b0f87464f67897fefccbc628d8e23c64d9195f670`. Lệnh độc lập tái lập được trên máy với cache và mã chưa commit.

## M05b · 03:06 · Kiểm tra tiếp xúc góc với tọa độ thập phân

Git `7b7a24c`. [Phản biện](../../../.cache/overnight-20261222-1797880874870/reviewM05.md) tìm được tia từ [4,1] tới [4.1,6] chạm đúng góc [4.02,2] ở 1/5 và bị coi là xuyên. Lấy mẫu chiều cao chịu cùng sai số. Thêm kiểm thử bằng tọa độ nguyên chia tỷ lệ, kiểm tra cả hai phía biên. Sai số sau khi chia phụ thuộc chênh tọa độ nên kiểm giao chặt theo tọa độ không gian. Báo riêng dải chưa lấy mẫu được khi quá mỏng, không gọi số tia lấy mẫu bằng 0 là che hết. Cần qua hồi quy và tái lập lưới, dưới một phút CPU.

### M05b · Đạt

Tái hiện lỗi 0 thay vì 1 tại góc 1/5, mã 1. Bù sai số theo chênh tọa độ khi chia tham số tia và chỉ xét mặt thực sự giới hạn đoạn. 15 vị trí tiếp xúc và 30 kiểm tra hai phía của góc đạt. Tổng cộng 21/21 Node. Trên cùng 4.620 cặp, 256 mẫu báo 77 trường hợp không có mẫu thân nhìn thấy khi chân bị che, hai trường hợp vẫn còn dải mỏng. Với 1.024 tia còn 75 trường hợp, không thấy dải mỏng bị bỏ sót. Sai số lớn nhất 0,00082445, dưới 1/1024. Cả hai lượt đều xác nhận cùng 52 vị trí thấy thân nhưng chân ngoài ảnh.

## T12 · 03:08 · Đổi cặp neo qua điểm đồng quan sát

Git `b15d0c2`. Từ LMGP, ReST và nguyên tắc liên tục của OC-SORT. T03 không dùng được bằng chứng từ hai góc mới trở lại vì đòi cùng cặp có lịch sử đủ dài ở cả hai phía. Một khóa bám bền có thể được một góc khác xác nhận trước và sau, dù cặp thứ hai thay đổi. Giả thuyết yêu cầu ba nguồn xuyên qua cùng một biên, hai bộ đôi có một neo chung, mỗi bên có trên 2/3 phiếu cùng chủ với đủ 0,4 giây đồng quan sát trong hai giây liền mạch. Không tính phiếu qua mất nguồn. Khóa chuyển có cảnh báo đổi chủ bị loại.

Hai đối chứng sau chọn cạnh. Một nhánh chỉ đổi trên đoạn liên thông, một nhánh bảo toàn các cạnh gốc sẵn có trên phần đuôi, trừ cạnh bị thay tại mốc nối. Không được tạo cạnh mới nào bên ngoài nhật ký. Bác bỏ khi ghép nhầm hai đầu, phát sinh đổi tên mới, giảm bám trọn, tăng phân mảnh, tăng lỗi theo nguồn hoặc vi phạm giao thức ID6. Dự toán 1–2 phút CPU. Dữ liệu phát triển đã xem, không dùng để khẳng định tổng quát hóa.

### M06 · Bác bỏ

Trên sáu lần giữ lại từng camera, RMSE chiều cao danh định 48,43 mm ở baseline và 38,65 mm khi dùng Umeyama. RMSE khoảng cách cặp tâm lại tăng 101,52 → 119,82 mm. Hai phương án khác cũng làm xấu sai số cặp. Giữ tỷ lệ gốc. Không tính 30 cặp có hướng như 30 phép đo độc lập. Không dựng lại hiện trường.

## T13 · 03:10 · Thứ tự kiểm tra đoạn rồi mới xếp hạng

Mốc `b15d0c2`. T12 phát hiện hai điểm chuyển từ cùng cặp chủ trong khoảng dao động. Điểm 1371 nhận 27 phiếu nhưng chuỗi bên trái chỉ dài 6 khung, trong khi điểm 1363 nhận 24 phiếu có đủ độ dài cả hai phía. Hàm chọn cũ lấy điểm cao nhất rồi mới chặn chuỗi quá ngắn, bỏ cả cạnh. Kiểm độ dài trước khi chọn trong cùng một cặp, giữ mọi đối thủ khác trong kiểm tra tranh chấp. Không xóa ứng viên hòa điểm có đủ độ dài. So đoạn giới hạn và giữ cạnh cũ như T12, không đổi tiêu chí. Dự toán 1–2 phút CPU.

### T12 và T13 · Chưa đạt

T12 trên mốc ID5 tăng một phân mảnh và chỉ bớt một đổi, IDTP không thay đổi. T13 xét độ dài từng đoạn trước xếp hạng cùng cặp. Nhánh giữ cạnh gốc có hai sự kiện Retail 1, IDTP 16.050 → 17.399 và Spatial IDF1 56,8071% → 61,5818%. Đổi liền 544 → 542, không phát sinh đổi mới, phân mảnh 89 → 91. Bám nhầm 223 → 123, mốc có mã nhưng chưa khớp 964 → 973. Theo cùng nguồn sau trống 313 → 315. Lần nối ở 1363 có 2.555 điểm cùng tham chiếu, một điểm khác và 21 điểm không rõ. Lần 3713 chưa có mốc đủ phiếu đồng thuận. Bác bỏ thay Champion.

## T14 · 03:12 · Phân tách theo chiều dài và mức hỗ trợ

Git `b15d0c2`. Theo LMGP, tách tác động đoạn dài và độ tin cậy hai phía, giữ nguyên cặp ghép sàn và phép chấm. Thử yêu cầu hai chuỗi đều bám tối thiểu cửa sổ nhớ 10 giây sẵn có của Duel hoặc có đồng thời từ bốn khóa nguồn trở lên. Không chỉnh ngưỡng dựa vào từng camera hay mốc cụ thể. Kiểm riêng nhánh nhận cạnh gần nhất còn cặp hộp tin cậy, bác bỏ khi cùng mã cục bộ sau trống có thay đổi xấu. Phân tích định lượng tác động lên các mã dư. Chỉ xem là phân tích hậu nghiệm trên tập phát triển, không dùng như xác nhận mới. Dự toán dưới 2 phút CPU.

### T14 · 03:14 · Bác bỏ

Trên ID5, điều kiện độ dài và bốn nguồn đều chỉ giữ cùng một lần nối. 17.399 IDTP, 61,5818%, 543 đổi, 90 phân mảnh. Trong phép thử bám, số mốc theo sai giảm từ 223 xuống 123, không khớp từ 964 lên 965 và thiếu 2.250 xuống 2.249. Chi tiết cho thấy mã dư bị cắt thêm, tại một khóa cục bộ có khoảng hở từ 1358 đến 1363. Nguồn liên tục không thể giải thích toàn bộ trường hợp đồng hiện. Hai điểm trước biên khớp với một tham chiếu khác. Không chọn.

## T15 · 03:14 · Phân công lại trong khoảng tranh chấp

Mốc `b15d0c2`. Dựa trên ReST, LMGP, mạng luồng và phép gán một đối một. Khi hai mã cạnh tranh có một cặp neo thay đổi ở biên đã chứng minh bằng T13, thử giữ số mã ban đầu. Phân công từng điểm tại vùng chuyển thay cho cắt thành ba mã, dùng tổng chi phí chuyển động và khóa cục bộ theo thời gian. Chỉ cho phép chuyển giữa hai mã đã có bằng chứng nối. Ngoài vùng tranh chấp, giữ nguyên các cạnh nội bộ. Báo mọi cạnh mới, cấm gán hai điểm cùng mã. Đối chứng riêng chuyển tại một thời điểm và tối ưu đường toàn đoạn, với hạn thời gian và độ dịch chuyển cho mỗi cạnh mới, giữ nguyên nhóm và tọa độ. Thử trên Duel và ID5. Kiểm cả chỉ số cũ và áp lực đổi theo nguồn. Dự toán 2–3 phút CPU.

## M07 · 03:17 · Kết nối kiểm tra tầm nhìn theo chiều cao với chế độ quan sát

Mốc `b15d0c2`, tài liệu PBRT và COLMAP như M05. Giả thuyết có thể bổ sung bằng chứng chiều cao vào đúng phiên đã kiểm định, giữ nguyên kết quả khi tắt hoặc không đủ điều kiện. Kiểm tra luồng bằng dữ liệu synthetic, kể cả từ chối lệch cửa hàng, đồng hồ và bản đồ MAP_ONLY. Bác bỏ nếu đổi kết quả gán hoặc lọt phiên. Dự toán dưới một phút CPU, chưa có tham chiếu thực địa.

## M06b · 03:18 · Cảnh báo chiều cao
Mốc `b15d0c2`. Rà soát độc lập phát hiện góc bị bỏ có thể nằm dưới mặt phẳng ước lượng, song chưa có cảnh báo. Giả thuyết thêm cờ và công bố giới hạn mốc chiều cao, giữ mọi sai số kể cả góc không hợp lệ, tránh báo sai chất lượng. Yêu cầu nhận biết mẫu âm tổng hợp, giữ nguyên toàn bộ RMSE M06. Dữ liệu và nguồn như M06, dự toán dưới một phút CPU.

### M06b · Kết quả

Bộ kiểm định báo cảnh báo mẫu có chiều cao âm, 37/37 kiểm thử Python ShopMap đạt. Không có góc dưới sàn trong dữ liệu M06. Đã đối chiếu mọi con số trước và sau qua hai bản JSON. Không thay thuật toán chạy chính, chưa kiểm chứng vật lý. Lưu mã công cụ, giữ bản cũ trong `M06-previous-code.zip`.

### T15 · 03:20 · Bác bỏ cả hai phương án

12/12 kiểm thử hai module đạt. Mã `T15-code.zip` SHA-256 `d82e018b6bfb60ffdfd9c4030961ca200b44192d55b389ef19353f5662a7f148`. Bộ dự đoán và chấm mã 0 trong 87,49 giây CPU và I/O theo thời gian tường. Đổi toàn đuôi trên ID5 bị chặn vì không có khóa chung cho nhánh còn lại. Nhánh phân công tối ưu so mức mất nguồn, dịch chuyển, khoảng trống và từ chối hòa điểm. Giữ số nhóm và tất cả tọa độ. Trên Retail 1, so ID5 giảm 544 → 541 đổi liền, nguồn sau khoảng trống 313 → 311, bám nhầm 223 → 123, IDTP 16.050 → 17.393. Tuy nhiên phát sinh hai lần đổi mới, phân mảnh 89 → 90, thiếu 2.250 → 2.253, chưa khớp 964 → 967. Năm trong mười cạnh thay đổi chưa biết tham chiếu ở ít nhất một đầu. Trên Duel còn 541 thay vì 553, IDTP 16.435, tăng hai phân mảnh, cũng có hai đổi mới. Ba đầu vào Retail 0 không kích hoạt. Không thay Champion.

## D01 · 03:21 · Độ nhạy ghép sàn và bằng chứng theo góc

Git `24d6931`. Dựa trên phép gán một đối một đang sử dụng, đối chiếu khái niệm định vị và liên kết trong HOTA, kiểm đa góc theo LMGP. Giả thuyết nhiều lần đổi liền được tính tại các điểm có phương án ghép cạnh tranh cùng số khớp hoặc có phiếu hộp không đồng nhất. Sau khi khóa dự đoán, bỏ thử từng cạnh khớp sàn tại hai đầu đổi và đo mức tăng tổng khoảng cách của ghép tối ưu khác cùng số khớp. Giữ cửa 0,5 m và kết quả chấm cũ. Phân tầng bằng chứng hộp 2D, khóa camera và tia chiếu chân trên cùng khung theo vùng ảnh, đối chiếu trung vị và P95, báo cả dữ liệu thiếu và bị cắt. Không dùng nhãn để đổi mã hoặc hiệu chỉnh máy. Đối chứng Duel và ID5, mọi đầu vào phát triển. Dự toán dưới hai phút CPU. Yêu cầu khớp số đổi ban đầu, không suy thành sai số vật lý hay quan hệ nhân quả.

### D01b · 03:23 · Chấp nhận công cụ chẩn đoán

D01 mã 1 do khóa hộp Retail 1 kiểu số nguyên, còn phiếu đã đổi thành chuỗi. Chuẩn hóa tại bước tra và từ chối nếu trùng khóa. Sáu kiểm thử đạt, chạy lại trong 27,69 giây, mã 0. Tệp `D01b-audit.json`. Ghi nhận đúng 111, 33, 23, 553 lần đổi liền trên Duel và 544 trên ID5 Retail 1.

Trên Duel Retail 1, 412/553 lần có ít nhất một cạnh thay được mà không giảm số khớp, 119/553 có độ chênh tổng khoảng cách không quá 0,1 m, so với 315/23.484 ở các bước liền giữ ID. Có phiếu hộp mâu thuẫn ở ít nhất một đầu trong 234/553, hai đầu đầy đủ cùng khớp chỉ 43/553, 382/553 có ít nhất một khóa chung được hộp ủng hộ. Các phân nhóm giao nhau. Trên các hộp đủ điều kiện ở cả hai cách chiếu chân, sai số trung vị tracker so với sàn ở C3, C4, C6 lần lượt 0,381, 0,339, 0,322 m, P95 0,694, 0,763, 0,529 m. Với hộp tham chiếu trên chính tập đó là 0,275, 0,218, 0,331 m ở trung vị. Chưa tách đồng bộ vật lý và sai số hình học. Chi tiết từng camera và ô ảnh ở tệp JSON.

## D02 · 03:24 · Đối chiếu quy ước hộp với mô hình chiếu khối 3D

Git `24d6931`. Nguồn MMPTRACK v1 và hình học bao 2D của Mousavian. Thử tính ngược tâm chân bằng các mặt phẳng tiếp xúc biên thay vì tia giữa đáy. Bốn ẩn gồm XY, chiều cao và bán kính nửa đáy. Giải cả mô hình đáy vuông theo trục và đáy tròn đồng hướng, thêm đối chứng đáy 1 m như bài báo. Không chọn hoặc lưu tham số cá nhân. Báo điều kiện suy biến, độ phủ, sai số trên cùng hộp, phân vị độ rộng tổng hợp và riêng kết quả tracker. Hai phiên Retail 0 A và Retail 1 dùng để chẩn đoán, chưa đưa vào dự đoán. Bác bỏ giả định nếu nghiệm không ổn định, sai khác khoảng cách và độ rộng hình học. Dự toán dưới 3 phút CPU.

### M07 · Kết quả và giả thuyết M07b

M07 không đổi báo cáo cũ với 900 cặp điểm và camera synthetic. Có 38 trường hợp chân bị che nhận thêm cảnh báo che khuất toàn đoạn. Đối chứng 230.400 tia, sai khác tối đa 0,002609. QA riêng 3.686.400 tia sai khác tối đa 0,00016837, chặn đúng các ca lệch phạm vi. Phát hiện 57/400 lỗi tại mép ảnh 8 × 8 khi tọa độ thập phân, và cờ tắt dạng chuỗi vẫn chạy. M07b dựa trên giới hạn sai số tích vô hướng, giả thuyết sửa có thể giải quyết mép ảnh và không đổi 800 kết quả lệch ±10⁻¹⁰ m. Kiểm bằng hồi quy và đối chiếu dữ liệu cũ. Nguồn PBRT, Git `24d6931`, dự toán dưới 2 phút CPU.

### D02 · 03:26 · Bác bỏ đáy cố định, chấp nhận chẩn đoán

Bốn kiểm thử hình học tổng hợp đạt, chương trình mã 0. Áp dụng trên hộp không cắt bốn biên và có tia chân hợp lệ, dùng tia chân gốc nếu nghiệm không đủ hạng, tham số không dương hoặc tâm ngoài sàn. Trên các hộp tham chiếu hai đoạn, trung vị kích thước cạnh đáy vuông suy ngược theo từng camera nằm trong 0,402–0,403 m. Trung vị sai số tâm 0,009–0,018 m. Ép đáy 1 m như bản thảo lại cho trung vị 0,463–0,649 m. Không cố định kích thước theo mẫu quan sát và không coi độ khớp nhãn là độ chính xác thực địa.

Trên 4.504 hộp tracker C4 Retail 1, trung vị giữa đáy 0,284 m, nghiệm tự do 0,108 m, P95 sau 0,335 m. C3 trên 5.893 mẫu là 0,357 → 0,273 m và P95 sau 0,903 m. C6 trên 3.478 mẫu là 0,320 → 0,159 m, P95 sau 0,750 m. C1 lợi ích ít và còn đuôi sai số lớn. Các số này chỉ so với tia đáy trực tiếp, chưa đối chiếu tọa độ đã học trong Core và chưa đo hiệu quả trong MTMC. Nghiệm ở hộp tham chiếu và hộp tracker được giải riêng, mẫu số khác nhau.

## T15b · 03:26 · Chặn khóa đã qua chủ trung gian

Git `24d6931`. Rà soát độc lập T15 phát hiện cạnh mới vẫn được nối khi có quỹ đạo thứ ba dùng khóa giữa hai đầu. Thử không nhận khóa chung nếu nó được quan sát tại bất kỳ thời điểm nào nằm giữa hai đầu cạnh mới. Kiểm riêng mẫu synthetic 118→120 với bên thứ ba ở 119, so với trường hợp để trống. Đo lại như T15. Bác bỏ dùng vận hành nếu phát sinh đổi mới hoặc thiếu bằng chứng như trước, dù chặn được phản ví dụ. Nguồn như T15, dự toán 2 phút CPU.

## T16 · 03:27 · Hộp bao đa góc trong G04 Duel

Git `24d6931`. MMPTRACK, MVDet và Mousavian như D02. Giả thuyết các nửa không gian tiếp xúc hộp đủ bù sai lệch chân khi có hai camera trở lên. Giữ nguyên mọi nhóm và nguồn. Thử khớp đồng thời tâm sàn qua tất cả cạnh chưa bị cắt, trên hai tập hộp đầy đủ và cho phép thiếu cạnh. So thêm nhánh yêu cầu ít nhất hai nghiệm đơn góc tự do đồng thuận. Dùng kích thước khối làm ẩn phụ, không dựa tham số đo từ nhãn, không lưu theo người. Chiếu sau gán để đo riêng ảnh hưởng khớp và trước gán để chạy lại Duel. So số khớp, MAE, P95, Spatial IDF1, đổi mới, đổi trên cặp cố định, phân mảnh và bám theo ID. Bác bỏ nếu xấu đi so với **tọa độ G04 đã qua mô hình** hoặc phát sinh đổi mới dù giảm trung vị. Dự toán 2–5 phút CPU.

### T15b · Bác bỏ

Tái hiện đúng lỗi nguồn trung gian 1/13 ca, sau sửa đạt 13/13. Dự đoán thay đổi dù cùng tập đầu vào. Retail 1 trên ID5 có 17.388 IDTP, 543 lần đổi liền, một lần đổi mới và còn hai cạnh chưa rõ. Thiếu 2.258 mốc và 90 phân mảnh. Trên Duel, hai đoạn ghép giảm 553 → 543, nhưng phân mảnh 90 → 92. Lưu công cụ thử trong `T15b-code.zip`. Không coi sửa được lỗi tổng hợp là giải pháp chung cho ghép ID.

### T16 · 03:30 · Bác bỏ thay tọa độ toàn bộ

7/7 kiểm thử khối bao đạt. Khóa dự đoán và chấm lại hết 101,37 giây, mã 0. Retail 1 `full_duel` có 24.255 khớp so với 24.464, đổi liền 553 → 732. Cho phép cạnh bị cắt còn 23.782 khớp, 712 đổi. Nhánh đồng thuận theo từng góc và chỉ thay điểm sau gán `agree_xy` cho 24.472 khớp và MAE 178,4 → 173,7 mm nhưng có 18 lần đổi mới. Khi đưa trước gán `agree_duel`, số đổi trên khớp cố định 553 → 546, số đổi khi ghép lại 557, IDTP 14.858 → 14.187. Điểm yếu của khớp ngược từ các hộp tracker là đuôi sai số khi hộp bị cắt và khi nhiều nguồn cùng nhóm lẫn. Bác bỏ thay quy tắc này trong G04.

## T17 · 03:30 · Ràng buộc chỉ hiệu chỉnh lúc không có tranh chấp

Git `24d6931`. Đối chứng T16 và phương pháp hình học như D02. Giả thuyết có thể giữ phần giảm sai số của nhánh đồng thuận ở những vùng không có nhóm khác cạnh tranh. Chỉ dùng sau Duel, giữ thứ tự, tên ID và nguồn. Thử tách khỏi các nhóm khác trên cả điểm cũ và điểm mới hơn hai lần bán kính ghép (bao gồm cả trường hợp cùng di chuyển). Nhánh thứ hai yêu cầu thêm bằng chứng thời gian hai phía qua nguồn đồng thuận và thử hòa trộn trọng số bằng nhau. Chặn xác nhận ở đầu, cuối hoặc khi đổi chủ cục bộ. So lỗi vị trí, số khớp, mốc bám, trường hợp đổi mới, nguồn sau trống. Mục tiêu giảm MAE và không tăng P95 ở cả hai đoạn, không tạo đổi mới, không giảm khớp, không thay ID. Không suy từ kết quả này sang khả năng gán mã. Dự toán 2–3 phút.

### M07b · Kiểm chứng chẩn đoán

34/34 kiểm thử Node đạt. Các điểm sai biên giảm 57/400 → 0/400. Giữ đúng cả 800 dịch chuyển. Kiểm bổ sung 3.686.400 tia, sai khác cực đại 0,00016837 trên fixture synthetic. So cùng tập 4.620 điểm–camera MAP_ONLY trên Site03, kết quả của cả sáu góc trùng khớp hoàn toàn với M05b, lỗi tỷ lệ cực đại 0,00082445. Nhận công cụ tùy chọn trong `115eaca`, chưa thay dữ liệu bản đồ hoặc quyết định theo dõi.

### T17 · Giữ cho nghiên cứu tọa độ

Lần đầu kiểm thử 11/12 do khởi tạo ba khung dùng chung đối tượng. Bản sao độc lập giữ kiểm tra mất khóa ở đúng một đầu, 12/12 qua, mã dự đoán không đổi. Ảnh mã `T17-verified-code.zip`. Chạy chống nhãn và tái lập trước chấm. Trên Retail 0 A, C, legacy, nhánh blend cho MAE 134,9 → 132,9, 132,6 → 130,8 và 131,0 → 129,2 mm. Không đổi khớp. Retail 1 giảm 178,4 → 177,3 mm, P95 402,9 → 402,8 mm, tổng khớp giữ 24.464, mất 1 cặp và thêm 1. Chỉ số theo sau tăng 80 → 81 trên 187 mốc và sau trống 65 → 64. Mọi ID và số đổi theo cặp cố định giữ nguyên. Không gọi thay đổi khớp là phục hồi ID. Giữ cờ bộ chấm gốc về mất cặp, số khung trùng và số đổi không giảm. Nhánh isolated thêm một đổi trên C và legacy. Nhánh temporal giảm một IDTP trên cùng hai đầu vào. Không chọn bất kỳ nhánh nào thay Duel. Cần đánh giá độ ổn định của tọa độ theo thời gian.

## S02 · 03:33 · Đối chiếu đổi đồng thời tập khóa bằng hộp cục bộ

Mốc `115eaca`. S01 cho thấy ở 5 lô đầu mỗi loại, nhánh segment chỉ khôi phục chính xác ba trên 51 lần bị ảnh hưởng khi hai camera đổi khóa trên Retail 1, tám ca giảm IDTP và 35 lần đổi liền mới. Giả thuyết cần phân biệt bàn giao tập mã với phát hiện lại từng hộp đơn lẻ. Khi camera đồng thời hết toàn bộ khóa và có nhiều khóa mới, tìm ánh xạ một đối một ở biên bằng IoU, loại cặp cạnh tranh không tách được. Không cấp thời điểm lỗi hoặc tên khóa gốc cho phương pháp. Giữ riêng nhánh nghiêm ngặt đòi song ánh đầy đủ và nhánh chấp nhận tập con có từ hai cặp không tranh chấp. Thử sức bền với tên trong một phiên tracker, không truyền mã qua lần ghé. Dùng cùng bộ chấm S01. Áp dụng điều kiện khớp đối chứng, không phát sinh can thiệp trên luồng tự nhiên và phép thay tên tĩnh. Chạy mẫu khói ở giữa đoạn, sau đó tối đa 16 khoảng thời gian khác S01 theo ba kiểu khóa, 1.408 kịch bản ghép cặp, dưới 4 giờ CPU, khóa lúc 08:20. Đếm khôi phục nguyên chuỗi, nhầm ánh xạ, tăng giảm IDTP và đổi mới. Bác bỏ triển khai nếu có nối sai hoặc làm xấu kết quả. Không coi các mô phỏng là phiên độc lập.

## T18 · 03:36 · Chỉ tách trọn đoạn nhóm thừa

Mốc `a1cc92a`. T09b sau gán gây tám lần đổi liền mới. Sáu lần trong cùng đoạn 750–760 do chỉ sửa từng phần. Hai lần còn lại tại biên đoạn sửa. Từ LMGP và ReST, thử chỉ nhận trọn đoạn liên tục có điểm gốc và hai đích y hệt đã xác minh cả hai phía, không thêm nguồn và không xóa khóa. Cả hai đích phải giữ mã, nhận lại đúng các khóa từ nhóm thừa ở khung kề. Nhánh chặt đòi nguồn thừa vắng mặt ngoài biên và các đích đều ổn định qua ba mốc xung quanh. Thử thêm nhánh chặn mọi điểm thừa có mã liên tục với một trong hai phía. Dùng nguyên bộ chấm T09, kể cả cờ không xác định khi cặp khớp bị chia. Theo dõi đổi mới, số khớp, xung đột, bám, tác động nếu buộc phép gán cũ chọn điểm khác. Dự toán 2 phút. Không tự chọn ngưỡng theo mốc cụ thể.

### H00–H02 · 03:37 · Từ chối mô hình chỉ dùng hộp

H00 tự nhiên và H01 thay tên toàn phiên giữ đầu ra Duel, không sửa nguồn. 24 ca H02 cấp lại mã giữa đoạn cho thấy trên Retail 1 cả hai nhánh phục hồi đúng chuỗi gốc của 4/4 trường hợp bị tác động, không ghép sai khóa. Với C6, đổi theo nguồn so với phiên bị sự cố vẫn xấu đi ở hai chỉ tiêu dù đã về đúng chuỗi gốc. Phản ví dụ độc lập quan trọng hơn kết quả này. Khi hai đối tượng đổi vị trí tại thời điểm đổi khóa, sai 2/3 cặp dù IoU bằng 1. Nếu đồng loạt thay người, sai 6/6. Không mở rộng đợt S02 cũ. Đã giữ bản mã S02 trong cache.

## S02b · 03:37 · Bắt buộc có khóa đồng quan sát qua biên

Git `a1cc92a`. Thêm chứng cứ từ góc khác ngay hai phía biên và chặn tất cả khóa có mặt ở nhóm đối thủ. Phải từ chối nếu tất cả camera cùng mất khóa. Thử `strict` cần đủ mọi cặp và `subset` nhận phần có bằng chứng. Kiểm định thêm tên tập, SHA dữ liệu từng đầu vào, dấu dự đoán tự nhiên, cảnh báo nối sai khóa của thử khói và số kịch bản trước khi mở lô lớn. Các trường hợp cảnh báo so với nhánh sự cố vẫn phải được báo cáo, kể cả khi dự đoán khôi phục đúng chuỗi gốc. Mục tiêu giữ nguyên chính sách chấm S01 và tiêu chí loại đã đăng ký. Nhãn kiểm chứng là phép đổi ký hiệu có kiểm soát, chưa đại diện đổi người hoặc camera vật lý. Khung thời gian và chi phí như S02.

### H00b, H01b, H02b · 03:41 · Mở S02b để đánh giá độ bền

12/12 thử nghiệm phương pháp và bộ điều phối đạt, bao gồm đổi chỗ, mất mọi góc và huỷ giao khi nguồn khác nhau. Hai đối chứng không can thiệp. H02b 24 trường hợp thử trước khi mở lô lớn, không nối sai khóa. Trên Retail 1, subset khôi phục 1.848 IDTP cộng dồn trong sáu ca, không phục hồi nguyên vẹn chuỗi ở bốn ca chịu ảnh hưởng. Đây là số cộng trên mô phỏng, không phải tăng chất lượng của phiên gốc. SHA bộ mã `S02b-code.zip` là `7b60f20458c24ce98ba392f7697c651214ee9094c5f0083a9869dcbe5d86efab`. Phiên bản cũ H00–H02 chỉ giữ làm bằng chứng từ chối.

### T18 · 03:40 · Có tác động lớn lên nhóm, chưa đạt nghiệm thu

19/19 kiểm thử T18 cùng T09b đạt. Trên Retail 1, hai nhánh flank và clear cùng 62 lần sửa. Từ 553 còn 465 lần đổi, 0 mới, 65 sau trống không đổi. Số nguồn đổi chủ khi hai đầu có phiếu cùng người giảm 1.189 → 1.034. Nhóm mâu thuẫn 1.088 → 1.028. FP sàn 3.782 → 3.720, giữ đủ 24.464 khớp, 14.858 IDTP và 90 phân mảnh. Tuy nhiên toàn bộ 88 lần giảm đều chạm điểm chia, phép gán gốc không có đích duy nhất. Nếu giải bằng quy tắc điều kiện thì vẫn còn 465. Mốc thiếu khi bám 10 giây 2.145 → 2.176, chưa ghép 965 → 935, MAE 178,39 → 178,81 mm. Cờ gốc ghi 4 mâu thuẫn và 120 chưa đủ phiếu. Cả bốn mâu thuẫn nằm ở mốc 908–911 do phiếu một góc neo 8–12 khung trước đó. Kiểm riêng hiện tại có 122/124 phiếu khớp đích. Không bỏ các cờ theo lịch sử. Strict còn 517 lần đổi, thiếu 2.156 mốc, không có chuyển nguồn mâu thuẫn, 54 lần thiếu bằng chứng. Ba đầu vào Retail 0 không kích hoạt. Không nâng cấp mô hình.

## D03 · 03:41 · Độ nhạy theo điểm bắt đầu bám

Git `a1cc92a`, dùng quy ước đã khóa của `scripts/yolo_tracker_follow.py`, tách chẩn đoán khỏi bộ chấm chính. Giả thuyết kết quả bám phụ thuộc pha lấy mẫu. Đánh giá cửa sổ 10 giây tại mọi điểm bắt đầu còn đủ độ dài thay vì chỉ các mốc 0, 150, … Trong pha 0 phải tái lập chính xác toàn bộ các số đếm cũ. So số theo đúng, nhầm, thiếu, chưa khớp, bám trọn và số pha tốt hơn hoặc xấu hơn. Giữ các cửa sổ chồng nhau ở mức chẩn đoán mô tả, không tính ý nghĩa thống kê. Chỉ chạy trên các dự đoán Retail 0 và Retail 1 đã khóa. Dự toán khoảng một phút CPU trên mỗi bộ T18, T11-ID5 và các nhánh kết hợp sau nếu có.

### D03 · Đọc kết quả tách nhóm và lấp khoảng

Đối chiếu bộ đếm cửa sổ trượt qua 37 pha synthetic ở 5 độ dài với hàm gốc, 2 kiểm thử qua. Với các pha bắt đầu 0–149 của Retail 1 có 23.651 cửa sổ khởi động được, tổng 3.547.650 mốc bám chồng lấn. T18 flank so với Duel tăng 8.326 mốc bám đúng, giảm 143 nhầm và giảm 3.376 thiếu. Tuy vậy số thiếu cao hơn ở 99/150 pha và số cửa sổ bám trọn không thay đổi. T18 strict tăng 3.938 đúng, giảm 41 nhầm, không thêm pha tăng nhầm. T11 gap so với ID5 tăng 151 cửa sổ bám trọn và tăng tỷ lệ bám trọn trong cả 150 pha. Những phép tính này không thay thế giao thức gốc.

## T19 · 03:43 · Kết hợp các phần có tác dụng bổ sung trên nền ID5

Git `a1cc92a`. Giả thuyết T18 có thể xử lý nhóm thừa sau ID5 mà không phá tác dụng của T11 trên các mã bị mất trong khoảng rất ngắn. Theo ReST và LMGP, tách giai đoạn quyết định tên sau Duel khỏi tách nhóm và kiểm tương tác. So Duel, ID5, ID5 với gap, từng nhánh flank / strict, áp dụng một hoặc cả hai trên cùng ID5. Không đổi đầu vào, dữ liệu, mô hình, điểm XY của nhóm còn lại, bộ chấm hay tiêu chí cũ. Tất cả thao tác trên ID5 là ngoại tuyến, dự đoán có khóa nguồn. Kiểm điều kiện trên cặp chia, mốc đúng, lỗi mới và thời gian bám ở mọi pha. Không đưa vận hành vì thiếu dữ liệu độc lập, không chấp nhận nếu tăng đổi mới hoặc sai khớp khác ngoài điểm chia. Dự toán hai phút CPU.

### T19b · 03:44 · Đối chứng đúng nguồn nhóm

T19 dừng trước chấm với mã 1. Giả định ID5 chỉ thay mã không đúng. Đối chiếu toàn đoạn cho thấy ID5 đã đổi số điểm, XY và phân nguồn tại hai khung trong mỗi đầu vào Retail 0 và ba khung Retail 1. Tập khóa nguồn luôn giống Duel. Chuyển phép đo tác động gia tăng sang chính ID5 đã khóa làm nhánh cha, kiểm tra nhóm và XY giữ nguyên so với ID5 trừ các thao tác T18, kiểm điều kiện tách với ID5. Giữ đối chiếu Duel riêng cả về khớp sàn, đổi liền mới và các cảnh báo kế thừa. Không sửa hàm chấm đã dùng.

## D04 · 03:45 · Độ liên tục theo phiếu hộp độc lập với phép ghép sàn

Mốc `a1cc92a`. Dùng nguyên phiếu hộp IoU của multiview_score, đánh giá các cạnh trong cùng camera và sự đồng thuận cặp camera của nhóm cùng tham chiếu bằng cùng nguồn đầu vào giữa các nhánh T19b. Giả thuyết giảm đổi thực sự theo nguồn sẽ hiện cả trên các cặp góc ổn định, không riêng ghép lại theo sàn. Bỏ phiếu trùng trong cùng camera và khung, ghi mẫu không xác định. Báo riêng nhóm hai nguồn cùng tham chiếu nhưng khác mã toàn cục và hai nguồn khác tham chiếu nhưng cùng mã, tách từng cặp camera. Kiểm mẫu số cố định, không gọi đây là IDF1 hay HOTA, không đổi bộ chấm chính. Hộp 2D và sàn có nguồn nhãn liên quan. Chi phí dự toán 1–3 phút CPU.

### T19b · 03:46 · Giảm 100 lần đổi, chưa đạt điều kiện

Retail 1 có 453 đổi liền ở `id5_gap_flank` so với 553 của Duel, giảm 18,08% và không xuất hiện đổi liền mới. Số đổi ở liên kết có phiếu nhất quán giảm 1.189 → 1.007. Số đổi sau trống theo sàn 65 → 64, theo khóa 312 → 313. IDTP 14.858 → 16.051, bám nhầm 327 → 223, bám trọn 80 → 81/187, thiếu 2.145 → 2.281. So ID5, chỉ thêm 1 IDTP, 88 lần đổi giảm liên quan tách nhóm. Nhánh gap không thay nhóm so với ID5 có 541 đổi liền và 64 sau trống. Nhánh strict kết hợp còn 505. Giữ cờ theo giao thức và kiểm tiếp các mâu thuẫn. Không thay mô hình.

## T20 · 03:46 · Bảo toàn chính nhóm neo tại hai biên

Mốc `a1cc92a`, nguồn như T18–19. Phản biện độc lập cho thấy một mốc có thể mang đúng mã đích và nguồn di chuyển nhưng nhóm neo đã đổi sang ID khác. Giả thuyết buộc giữ nhóm neo qua đoạn, trong mọi mốc kiểm chứng hai bên sẽ chặn trường hợp này và hạn chế chuyển sai. Kiểm trên mẫu tổng hợp và đo lại cả lô T19b theo cùng giao thức, trước khi thử độ nhạy. Điều kiện tối thiểu là giữ nguyên các neo trên toàn khoảng, không tạo đổi mới, kiểm mốc thiếu và xung đột. Dự toán 2 phút.

## S03 · 03:48 · Độ nhạy của bước sau ID5 với sai lệch tọa độ

Git `a1cc92a`, nguồn theo RESEARCH_LOG lúc 03:47. Giả thuyết lợi ích lấp khoảng và tách đoạn có thể biến mất nếu phép ghép sàn chỉ thay đổi vài cm. Từ luồng ID5 đã khóa trong T20, thêm nhiễu XY độc lập theo điểm hoặc một vectơ cố định theo từng camera rồi lấy trung bình các góc hỗ trợ điểm. Vectơ đều trong đĩa, bán kính 0,025 / 0,05 / 0,10 m, tương ứng 5 / 10 / 20% bán kính ghép. Dùng PCG64 với 16 hạt giống cố định cho từng họ, cùng mẫu cơ sở ở ba mức. Mỗi phép thử áp dụng cùng nhiễu cho tất cả nhánh, gồm ID5 không sửa, thêm gap, gap với flank, gap với strict. Không thay projection, nhóm hay mã của đầu vào ID5 trước nhiễu. Không thêm thông tin nhận dạng hoặc trộn cửa hàng. Nhiễu không mô tả phân phối thực địa.

Dự đoán tách biệt chấm, so băm dự đoán và chỉ số của phép không nhiễu với T20. Mỗi lô tối đa 4 đầu vào đã dùng phát triển. Lưu riêng lỗi mới, số nhóm thay đổi, IDTP, số đổi, bám và chia nhóm. Không chấp nhận khi xuất hiện đổi mới, xung đột, thiếu khớp hoặc suy giảm kể cả khi trung vị đẹp. Dừng ngay nếu đối chứng sai, mã thay đổi, không đủ tài nguyên hoặc gần 08:15. Tối đa 96 lô bổ sung, dự toán dưới 3 giờ CPU. Các lô là phép thử độ nhạy có tương quan. Không tính p-value hoặc suy rộng chất lượng vận hành.

### T20 · 03:49 · Tái hiện và chặn trường hợp sai neo

Kiểm thử đầu tiên dựng khoảng quá dài nên phương án gốc không nhận. Đổi sang mốc sát hai biên, tái hiện lỗi ở bước xác nhận, trước sửa 19/20, sau sửa 20/20. Lưu mã `T20-code.zip`, SHA-256 `f361fff402fed056325953615c1c759beca9ceec9cb7834f2b8ed59d3a4085f2`. Chạy T20 mã 0. Dự đoán niêm phong `313ead582f4509093927226cf2cc21e1e7c7a0fb5e94feb693c44c3489b03cd9`. Trên Retail 1, nhánh ghép gap và strict còn 21 lần tách, 511 đổi liền, 2.256 thiếu và 1.110 lần đổi theo nguồn đã xác minh. Nhánh ghép gap và flank giữ 62 lần tách, 453 đổi, 2.281 thiếu, cờ mâu thuẫn và không xác định vẫn còn. Không giảm điều kiện chấm. Gate vận hành vẫn chặn.

### S03-control · 03:49 · Tái lập

Kiểm tra đồng nhất từng điểm và từng trường trong bộ chấm sau đọc lại dự đoán, đối chiếu T20 trên cả bốn nhánh và cả bốn đầu vào. Mã 0. Năm kiểm thử gồm ba phép thử nhiễu và hai kiểm thử các pha đạt. Mở S03, ghi từng lô độc lập.

## D03-T20 và D04 · 03:56 · Đối chiếu qua cửa sổ và cặp camera

Mốc a1cc92a. QA-regression-a 667/667, QA-source 12/12. Cả D03-T20, D04-T19b và D04-T20 kết thúc mã 0. D03-T20 ở Retail 1 so ID5, gap_flank tăng 151 cửa sổ bám trọn trong 23.651 cửa sổ khởi động được, tăng 8.717 mốc đúng, giảm 154 nhầm, giảm 3.771 mốc thiếu cộng dồn nhưng thiếu tăng ở 96/150 pha. Không độc lập. Nhánh gap đóng góp toàn bộ 151 lần bám trọn tăng thêm.

D04-T20 chỉ trên các cặp nguồn có phiếu IoU duy nhất ở cả hai đầu. Trên Retail 1 có 52.495/72.822 nguồn trong nhóm đủ phiếu, 20.306 thiếu và 21 trùng. Các lần đổi qua 49.487 cặp liên tiếp cùng tham chiếu là 1.201 với Duel, 1.180 với ID5, 1.019 với gap_flank. Có 78 lần giảm ở C1, 80 ở C2 và 3 ở C5 so với ID5. Cùng tham chiếu khác mã giảm 4.146 → 4.021/43.264, khác tham chiếu cùng mã giảm 1.535 → 1.475/242.175. Cả ba phép đo không có lỗi mới so ID5. T19b cũng đạt các số này ở gap_flank. Không có cải thiện tương ứng ở ba đầu vào Retail 0. Không thay cờ mâu thuẫn tính trên lịch sử dài, không diễn giải nhãn hộp độc lập với nhãn sàn.

## D05 · 03:56 · Tách thời lượng và loại xung đột góc

Mốc a1cc92a. Theo LMGP, ReST và MMPTRACK trong sổ nghiên cứu. Giả thuyết các cặp C3–C4 và C4–C6 còn nhiều tách nguồn do sai lệch chiếu, hoặc do hai nhóm đã lẫn người trước liên kết. Tách chuỗi liên tiếp theo cặp góc và tham chiếu trên các phiếu như D04, phân biệt nhóm trùng camera, phiếu khác tham chiếu và nguồn thiếu bằng chứng. Đo khoảng cách điểm nhóm và tia chân trên cùng khung, bỏ tia không thấy đáy và ghi mẫu số riêng. Không sửa đồng hồ. Phải tái hiện số cặp D04, không xuất mã tham chiếu, chỉ đo mô tả. Dự toán 1 phút CPU.

## S04 · 03:56 · Đánh giá cùng kịch bản

Phản biện độc lập chỉ ra lịch 16 và 32 khoảng khác thời điểm. Không so hạng S01 với S02b. S04 chạy lại chính sách S02b với lịch 32 khoảng của S01 khi còn đủ tài nguyên, mốc mã a1cc92a. Dùng đối chứng H00b, H01b, H02b và cùng dữ liệu, cùng khung và tập góc, xác minh chuỗi tự nhiên và nhánh sự cố trước khi tính chênh lệch. So sánh segment, strict và subset. Điều kiện cần là không nối sai, không tăng lỗi so đối chứng và cải thiện tỷ lệ phục hồi trên các ca thật sự bị tác động. Tách riêng khôi phục đúng chuỗi gốc với thay đổi điểm so với nhánh bị sự cố. Đây là mô phỏng, không dùng để thăng cấp. Dự toán 3 giờ CPU, dừng trước 08:30.

### D05 · 03:58 · Chẩn đoán được xác nhận

4 kiểm thử synthetic đạt. Từng cặp, từng đầu vào và cả hai nhánh khớp số đếm D04. D05 SHA-256 1c8d9e1f102c65840d65ea81c79d2d31e32b59e67e75a0e7cbe54cd169ec47fc. Trong 4.021 cặp bị tách của T20 gap_flank trên Retail 1, 1.532 có nhóm chứa tham chiếu khác, 1.260 thiếu bằng chứng, 1.229 có đủ phiếu cùng người, không trùng góc. Trong 1.229 cặp có 334 trường hợp từ tối đa ba góc, 302 vượt khoảng cách tâm 0,82 m. Một người có thể đóng góp nhiều cặp. C3–C4 và C4–C6 có 346 và 347 cặp đồng thuận, chuỗi tách dài nhất đều 88 khung. Trung vị khoảng cách tâm trên cặp đồng thuận 0,757 và 0,753 m. Trung vị khoảng cách hai tia đáy ở tập tách có hai tia hợp lệ 0,217 và 0,278 m, mẫu số 275 và 273. Các tập con này không nhất thiết trùng nhau. Không suy thời gian C4 hoặc kết luận về nguyên nhân vật lý từ đồng biến.

## T21 · 03:59 · Hợp nhất hai nhóm giữa các mốc đồng quan sát

Mốc a1cc92a. Dựa trên ReST và LMGP. Giả thuyết ngoại tuyến là hai nhóm rời góc, có trọn nguồn đồng quan sát trước và sau, có thể hợp nhất mà không phải mở rộng ngưỡng cũ cho các cặp xa. Sử dụng duy nhất luồng id5_gap của T20. Tìm các khoảng hai nhóm độc lập, mỗi nguồn được neo trong cùng nhóm tại hai phía, không cho phép đổi neo hoặc nguồn lạ xen giữa. Giữ một ID neo suốt đoạn, kiểm xung đột cạnh, thử giữ tọa độ neo hoặc trộn theo số góc cùng nhánh đối chứng chỉ ghép trường hợp đa số camera. Dùng đủ ba mốc tương ứng 0,2 giây mỗi phía, giới hạn đoạn 2 giây, không dùng các khoảng đã sửa làm bằng chứng. Dừng nếu dự đoán cha sai. So thêm đổi mới, nhóm trùng, lỗi gộp, mất khớp, bám 10 giây và IDTP trên từng đầu vào. Không chấp nhận một thay đổi có thêm đổi mới, thiếu khớp, xung đột hoặc giảm chất lượng bám. Dự toán 1–2 phút CPU.

### T21 · 04:01 · Loại do mất khớp

6 kiểm thử đạt. Dự đoán SHA-256 03632b8d5f92ff47d7728e697149a0412c0b66c78788c7dfa809d028e9d5a8af. Trên Retail 1, anchor khắc phục 12 lần đổi ở mẫu cố định, tăng IDTP 16.051 → 16.064, nhưng tăng thiếu 2.250 → 2.267 và còn 27 chuyển nguồn thiếu phiếu. Retail 0 C và legacy mỗi cấu hình có một trường hợp hai khớp cùng bị gộp. C giảm 3 khớp ở anchor và 1 ở average. Retail 0 A giảm trùng 58 → 50 khung, tăng 2 thiếu. Không chấp nhận.

## T22 · 04:02 · Kiểm đường đi và đồng thuận độc lập

Mốc a1cc92a. Theo D02, D05 và bài MVTrajecter trong sổ nghiên cứu. Giả thuyết hai đầu đồng quan sát chưa đủ. So với T21, kiểm độc lập đường đi của nhóm neo trong các khoảng được đề xuất và toàn bộ nguồn tại mốc ghép, từ tia đáy hoặc nghiệm hộp bốn cạnh trên sàn. Thử tách kiểm chuyển động, kiểm tia, cả hai và kiểm cạnh tranh. Dùng giới hạn trước đây 0,35 m của T11 cho độ lệch so với nội suy neo và 0,25 m của ID5 cho đồng thuận hình học. Từ chối hai nhóm thiếu tia xác nhận. Nghiệm bốn cạnh có lỗi đuôi lớn nên không dùng để thay XY. Không thêm ưu tiên camera hay thay thời gian. Giữ giao thức, dữ liệu, điều kiện nghiệm thu và mức chi phí của T21. Dữ liệu đã mở, kết quả chỉ dùng nghiên cứu.

### T22 · 04:03 · Cải thiện cục bộ có đủ phiếu trên Retail 0 A

4/4 kiểm thử mô phỏng đạt. T22 mã 0, SHA dự đoán 8bee62aac15450ccb97d61936388302d9669c8873354a1e884f250294088d5ac. Nhánh foot giảm 58 → 56 khung trùng, 353 → 351 FP, không thêm FN, 2/2 ca chuyển nguồn đủ phiếu. Không có lần đổi mới. Spatial IDF1 74,7220% → 74,7308% do bớt 2 điểm dư, IDTP không đổi. Ba đầu vào khác không có tác động, vẫn bị cờ bắt buộc giảm trùng. Kiểm chuyển động đơn thuần còn gộp hai khớp, kiểm khối bao bốn cạnh không đủ bao phủ. Chỉ lưu ứng viên ngoại tuyến, chưa có bằng chứng đủ để sử dụng.

### D06-check · 04:03 · Đối chiếu chéo

QA-pair chạy 7/7 test trong test_g04_reset_pairs.py với Python .venv. D06-check mã 0, đối chiếu 24 ca chung đầu tiên giữa S01 và S04, xác nhận cùng đối chứng. Số liệu tạm không dùng xếp hạng. QA-export 6/6 đạt. Bổ sung cột thay đổi sau gián đoạn và giao ca khôi phục có cảnh báo, tách cờ duplicateTicks của bộ chấm khỏi chênh lệch số khung.

## QA-regression-b · 04:04 · Chốt bộ thử ngoại tuyến

Bộ kiểm thử hồi quy tracking mở rộng chạy 700/700, mã 0. Lưu mã nghiên cứu, gồm cả các nhánh đối chứng âm dùng riêng cho thử nghiệm, tại 2e843f07dca50a7e9be7ec99699d02130b127deb. Không nhập vào Core. Dấu SHA từng dự đoán và giao thức được kiểm riêng. Phép đếm S03 kiểm các lô theo đúng loại nhiễu và cùng hạt giống, giữ riêng số ca xấu với tổng sự kiện mới. QA-stress 2/2 đạt.

## S03 · 04:54 · Chấm hết lô đã đăng ký

Giữ mã đã niêm phong trong suốt S03. 96/96 lô mã 0 trong 3.886,08 giây, tổng hợp 72 nhóm tại commit 3f5e5af. SHA-256 S03-summary-audit.json là 1591cf354ceba4a15abedb7b3f29a11fdf962faf9be4c3a837a0f45a1dce685e. Trên Retail 1, so ID5 có cùng nhiễu, giảm 3–4 lần đổi với gap, giảm 84–93 với gap_flank và 31–34 với gap_strict. Không phát sinh sự kiện đổi mới hoặc mất khớp. Thiếu bám tăng lần lượt 0/96, 96/96, 95/96. Cờ duplicateTicks trên cả 4 đầu vào do số trùng bằng đối chứng, chưa đạt yêu cầu giảm. Nhánh flank còn cờ mâu thuẫn ở 96/96 lô. Không suy rộng sang nhiễu đầu vào detector hoặc cửa hàng khác.

## D07 · 04:55 · Chuyển trạng thái bám trên cùng cửa sổ

Mốc 3f5e5af. Theo nguyên tắc tách lỗi định vị và nhận dạng của HOTA đã dẫn, đối chiếu đúng cùng tham chiếu, cùng điểm xuất phát và thời điểm đích. Giả thuyết một phần mốc thiếu tăng do điểm dư đã không ghép được trước khi tách nhóm. Kiểm đủ tổ hợp bám đúng, nhầm, chưa khớp và thiếu, tách mất ngay lúc bắt đầu. Đếm cả pha 0 và toàn bộ cửa sổ D03. Kiểm hai tổng biên với số liệu D03 đã niêm phong. Chỉ xuất số đếm, không thay bộ chấm, không miễn cảnh báo. Dự toán 1 phút CPU.

### D07 · 04:56 · Không thể giải thích toàn bộ bằng loại điểm dư

Hai thử nghiệm synthetic đạt. D07 đối chiếu đủ hai tổng với D03 cho mọi đầu vào, mã 0, SHA d3210aa83821fbad6e7fc3855e636fc26c6cddc65f37208b620a132d9b10129c. Trên Retail 1 pha 0, gap_flank so với gap có 31 mốc đúng thành thiếu và 30 mốc chưa khớp thành đúng. Mọi cửa sổ cộng dồn có 2.977 mốc đúng thành thiếu, 821 đúng thành chưa khớp, 6.052 thiếu thành đúng, 6.062 chưa khớp thành đúng, 10 nhầm thành đúng. Có một mốc thiếu thành nhầm. Gap_strict ở pha 0 có 6 đúng thành thiếu, 14 chưa khớp thành đúng. Cùng một mốc có thể được tính ở nhiều cửa sổ. Đối chiếu trên dự đoán cho thấy 62 khung tách của gap_flank tập trung vào bốn mã dự đoán và bốn mẫu cặp nguồn, tất cả trong cùng một đoạn.

## T23 · 04:57 · Cạnh đồng quan sát của hai nhóm tồn tại song song

Mốc 3f5e5af, xem LMGP, ReST và MVTrajecter. Giả thuyết dao động qua lại giữa hai và ba nhóm làm kiểm tra từng khung bỏ lỡ chuỗi dài. Với cặp khóa của nhóm thừa, tìm hai nhóm neo tách biệt có ít nhất một góc chung và các góc phân biệt lẫn nhau. Chỉ chấp nhận bằng chứng từng nguồn đã thuộc nhóm đích cùng toàn bộ neo ở cả trước và sau, không có ứng viên cạnh tranh. Giữ nguyên tọa độ và mã của hai nhóm đích. Tách thử nghiệm khoảng gần, cửa sổ 2 giây và đa số khóa. Nhánh bảo vệ từ chối khi một trong các nguồn có quan hệ lâu dài với chính mã sắp mất. Không dùng tham chiếu để quyết định. Mỗi lượt bắt đầu từ ID5 gap, kiểm lại cùng bộ chấm, điều kiện loại như T20. Thời gian dự tính 2 phút CPU.

### T23 · 04:59 · Bảo vệ quan hệ dài hạn

4 kiểm thử đạt. SHA-256 dự đoán 2fd730ef9d550812b6bcea20f683120308c0893efc36659862758fab5acef257. Không thay Retail 0. Retail 1 so với ID5 gap có 541 đổi liền, 21.013 đúng và 2.250 thiếu. Nhánh gần và cửa sổ dài còn 475 và 467 nhưng phát sinh 2 và 1 đổi mới. Đa số còn 499, 21.029 đúng, 2.256 thiếu. Bảo vệ quan hệ lâu dài còn 511, cũng 21.029 đúng, 2.251 thiếu. Vẫn còn 2 mâu thuẫn và 36 chuyển nguồn thiếu phiếu. Không sử dụng.

## M08 · 04:59 · Độ bền đối tượng trên cùng sàn

Mốc 3f5e5af, cùng nguyên tắc bỏ từng góc M06 và ghép một đối một SciPy trong sổ nghiên cứu. Giả thuyết số góc ghi nhận ở một vật chưa bảo đảm vật còn giữ bố cục khi thiếu một góc. Giữ hệ trục, tỷ lệ và tập điểm bản dựng 18 ảnh Crop đã khóa. Thử bỏ từng nguồn điểm rồi chạy lại bước trích xuất hình chữ nhật. Đối chiếu từng loại vật, diện tích, IoU với bản toàn bộ và số kệ còn được tái hiện. Không tính IoU với thực địa. Kiểm mẫu đủ góc khớp xuất gốc, kiểm synthetic chống cạnh tranh và hỗ trợ một góc. Chi phí dự kiến dưới 1 phút CPU. Chỉ đánh dấu bằng chứng yếu nếu chẩn đoán đạt, không thay bố cục.

## D05b · 05:00 · Không dùng phiếu trùng làm bằng chứng xung đột

Phản biện độc lập xác nhận cả 120 tổ hợp mẫu số D04 và D05 trùng nhau nhưng phát hiện nguồn thứ ba không duy nhất có thể bị tính là bằng chứng lẫn người. Trước khi sửa, bảo toàn mã D05 ở 2e843f0 và D05-v1-code.zip. Tạo ca tối thiểu, chỉ ghi xung đột nếu có phiếu khác tham chiếu duy nhất. Các nguồn thứ ba thiếu bằng chứng hoặc trùng được xếp chưa chắc chắn. Chạy lại cùng dữ liệu 4 đầu vào và 2 nhánh, không đổi bộ chấm MOT. Ghi rõ mọi thay đổi. Dự toán dưới 1 phút.

## T24 · 05:00 · Giữ nguyên đoạn không đủ bằng chứng dài hạn

Mốc 3f5e5af. T20 giữ đủ hai biên và không sinh đổi mới nhưng làm mất mốc bám, T23 giảm mất mốc nhưng chưa kiểm trọn đoạn. Dựa trên LMGP, ReST và MVTrajecter, chỉ giữ cả đoạn nếu mọi quyết định qua cùng kiểm tra trên ID5 gap gốc. Thử giao của T20 với T23 protected, với quyền sở hữu nhiều nhất và với tỷ lệ 2:1 đã có trong T11 trên các lần xuất hiện của từng nguồn. Khi xung đột, giữ nhóm gốc. Không sửa cờ của người chấm, không lọc bằng nhãn. Cùng đầu vào và tiêu chí T20. Chỉ ứng dụng nghiên cứu. Dự toán dưới 2 phút CPU.

### D05b · 05:01 · Kết quả hiệu chỉnh

Kiểm thử mới thất bại đúng trường hợp phiếu khác tham chiếu bị trùng, trước sửa 4/5. Sau khi bắt buộc phiếu khác người phải duy nhất, 17/17 kiểm thử D04 và D05b đạt. SHA-256 hồ sơ D05b là 9186abc29621d0595eed773aee2093dcc58e1ca5061dc70dcd4763d71982124b. Toàn bộ 120 tổ hợp góc và nhánh ở 4 đầu vào có số liệu giống D05. Lỗi được xác nhận ở dữ liệu giả lập, không làm thay đổi kết luận ở dữ liệu hiện có.

### T24 · 05:02 · Không tăng mốc thiếu khi bảo vệ quyền sở hữu

3/3 kiểm thử đạt. SHA-256 20ae89de1160dd9d42dbad0f0a6dca984abf472af00864b1befef7e6ff6baabd. Retail 1, nhánh plurality còn 481 lần đổi và 2.270 mốc thiếu, protected 515 và 2.251. Dominant còn 517 lần đổi so với 541 của ID5 gap, giữ nguyên 2.250 mốc thiếu, tăng 13 mốc đúng, không phát sinh đổi mới hay xung đột theo phiếu. Giữ đủ 24.464 khớp và 16.051 IDTP. Có 14 khung tách và 28 lượt chuyển chưa xác minh đầy đủ, duplicateTicks không giảm. Chưa thể thăng cấp. Không tác động Retail 0.

## T25 · 05:03 · Tách nhóm và ghép nhóm có bằng chứng riêng

Mốc 3f5e5af. T22 foot và T24 dominant tác động lên hai lớp lỗi khác nhau. Thử kết hợp trên cùng ID5 gap với từng nhánh độc lập làm đối chứng. Một phương án sửa nguồn không được dùng kết quả của phương án khác để quyết định. Bác bỏ kết hợp nếu cùng ghi một nhóm hoặc thay đổi nhóm dùng làm bằng chứng cho sửa đổi khác. Không nối ngoài phiên. Chi phí tối đa hai phút CPU. Đòi từng nhánh đơn trùng dự đoán T22 và T24, không thêm lỗi so với từng phương án riêng. Chưa đủ điều kiện phát hành dù tăng điểm. Nguồn ReST, LMGP, MVTrajecter, quy tắc cũ đã đăng ký.

### T25 · 05:04 · Ghép đúng đầu ra của hai thành phần

3/3 kiểm thử đạt. SHA-256 568862ff68a9156316351851d52fa3641f54fe7c37dddfd4866a994ff2f83d18. Trên 4 đầu vào, xác minh dự đoán và mọi trường chấm của 2 thành phần riêng lẻ giống T22 foot và T24 dominant. Joint giống foot ở Retail 0 A, dominant ở Retail 1 và giữ nguyên ID5 gap trên hai cấu hình còn lại. Không phát sinh thêm sự kiện đổi hoặc mất khớp so ID5 gap. Giữ nguyên các cờ. Chưa đủ bằng chứng để thăng cấp.

## S05 · 05:04 · Kiểm độ bền gia tăng sau lấp khoảng

Mốc 3f5e5af. Dùng 96 dự đoán ID5 gap đã khóa từ S03, cùng loại nhiễu, mức và seed. Giả thuyết T25 joint sẽ giữ được chênh lệch về đổi và trùng mà không tăng lỗi sau nhiễu. Không lấy dữ liệu đánh giá mới. Đối chứng S03-control không nhiễu phải tái lập T25, cả dự đoán lẫn chỉ số. Chấm bằng evaluator ID5 trên cùng lô sau khi niêm phong, kiểm mọi mốc đếm với S03. Xác minh số lần giảm đổi, mốc thiếu, trùng, gộp và phát sinh đổi mới. Chặn nếu chỉ một lô có thêm đổi mới hoặc mất khớp. Không gộp hai đoạn, ghi trường hợp thoái lui thay vì trung bình chung. Dự toán 1–2 giờ CPU, dừng ở biên lô trước 08:25.

### M08 · 05:05 · Nguồn điểm hỗ trợ từng vật

10/10 kiểm thử đạt trên Python ShopMap. Chạy dữ liệu thật mã 0 trong 2,924 giây, tái lập đủ 21 vật. Có 101/126 lượt ghép lại vật và 24/30 lượt ghép lại kệ. Khi bỏ đúng một trong các góc từng hỗ trợ, còn 12/37 lượt đối với mọi vật, 6/12 lượt đối với kệ. Kệ 01 khớp sau cả 6 lần bỏ góc. Kệ 02 và 06 mỗi kệ không ghép được ở hai lượt, 12 và 13 mỗi kệ mất ở một lượt. IoU hợp diện tích kệ từ 0,65523 khi bỏ C5 đến 1 khi bỏ C1. Đây là độ bền ở tầng trích vật thể. Giữ sàn, tỷ lệ và dự đoán VGGT ban đầu, không kiểm độ chính xác thực địa. Ưu tiên bổ sung góc độc lập ở kệ phụ thuộc C3 và C5 của Site03.

## M09 · 05:06 · Kiểm lại khi bỏ hai nguồn

Mốc 3f5e5af. Theo cùng phương pháp M08. Mục tiêu kiểm tra liệu nhãn cảnh báo phụ thuộc nguồn M08 có giúp phân biệt các đối tượng khó dựng lại khi đồng thời mất hai nguồn hay không. Định nghĩa cảnh báo cũ là một nguồn điểm, định nghĩa mới là mất ít nhất một lần trong M08. Không thay đối tượng, không dùng kết quả M09 để đặt ngưỡng. Thử đủ cặp camera trên sàn cố định, báo riêng lượt có và không cảnh báo bị mất, nhận nhầm cảnh báo khi vật còn, mức giữ IoU, theo tầng kệ. Các tập bỏ góc tương quan, không phải validation độc lập. Không dùng để chặn detection. Chi phí dự kiến dưới một phút CPU.

### S02b · 05:06 · Đủ 48/48 lô, lịch 16 khoảng

1.408 kịch bản mô phỏng, 581 làm thay đổi chuỗi mã. Strict phục hồi 106/581, subset 230/581. Có 53 và 96 trường hợp xuất hiện cảnh báo, 14 và 42 trường hợp giảm IDTP so với off. Hai nhánh không kích hoạt khi tất cả camera cùng thay khóa. Không thấy nối khác khóa trong phép đổi tên có kiểm soát. Trên Retail 1 riêng có 201/352 tình huống làm thay đổi chuỗi, strict khôi phục 27 và subset 57. Thời gian 5.133,85 giây trên CPU đồng thời với các phép thử khác. Không so trực tiếp với lịch 32.

### M09 · 05:07 · Đủ 15 cặp

3/3 kiểm thử đạt. M09 mã 0, SHA 2e94cf8ccd35eccd8135f1777ca0d0492e4043d6c58ce8982ea108da7f0cf1fd. Có 27/75 lượt không ghép lại được kệ. Cảnh báo chỉ dựa vào một nguồn phát hiện 10/27 và còn cảnh báo trong 20 lượt ghép được. Dùng mọi vật có ít nhất một lần mất trong M08 phát hiện 27/27 nhưng báo cả 33 lượt vẫn giữ kệ. Cảnh báo 19/21 đối tượng, quá rộng để chỉ ra góc nào cần bổ sung. Bỏ C3+C5 cho IoU hợp kệ thấp nhất 0,52282. Không đưa cảnh báo bao trùm vào luồng chính.

## M10 · 05:07 · Rủi ro theo đúng nguồn sẽ vắng

Mốc 3f5e5af. Dựa vào mô hình bỏ nguồn M08. Giả thuyết hai góc có thể hỗ trợ thay thế nhau, đồng thời cảnh báo không nên phát khi góc quyết định vẫn có mặt. Dùng duy nhất ma trận ghép của M08, chỉ cảnh báo vật có ít nhất một nguồn mà khi bỏ riêng thì vật không còn được ghép và nguồn đó nằm trong tập sẽ thiếu. Bổ sung nhánh cảnh báo khi mất toàn bộ góc từng hỗ trợ vật. Không học trên M09. Đánh giá lại 15 cặp M09 đã xem như phân tích thăm dò. Kiểm giữ phát hiện lượt mất kệ, giảm lượt cảnh báo khi kệ còn. Không biến tín hiệu này thành kết luận hết hàng hoặc thay đổi bản đồ. Chi phí dưới 10 giây CPU.

### M10 · 05:08 · Cảnh báo gắn với đúng nguồn đã thiếu

3 kiểm thử đạt, giữ khớp SHA dữ liệu và hiệu chuẩn. Trong 315 lượt kiểm tra nội bộ, phương án source báo 116/117 trường hợp mất vật, 2 cảnh báo ở vật vẫn giữ. All_support bổ sung trường hợp mất toàn bộ góc hỗ trợ đạt 117/117 và 2 cảnh báo khi vật vẫn giữ. Riêng kệ 27/27, 1 cảnh báo trong 48 lượt vẫn ghép lại kệ. Kết quả trên cặp M09 đã xem, lệ thuộc cùng điểm dự đoán, chỉ dùng chẩn đoán.

## M11 · 05:08 · Kiểm tra trên các bộ ba nguồn chưa dùng ở M09

Mốc 3f5e5af. Giữ nguyên hai nhánh cảnh báo M10, bắt buộc tính dự đoán và ghi dấu băm trước khi thực hiện trích vật với ba nguồn bị bỏ. Lặp hết tổ hợp ba trong sáu góc. Sử dụng cùng hệ trục, điểm gốc, quy ước IoU và hàm trích của M08. Kiểm tra số lần bỏ sót, cảnh báo khi vật còn và thay đổi về tỷ lệ giữ, thêm, diện tích chiếm sàn so với bản đủ góc. Chỉ chấp nhận hướng cảnh báo nếu phát hiện nhiều hơn phương án một nguồn và ít báo thừa hơn phương án cảnh báo toàn bộ đối tượng từng mất. Không đánh đồng độ bền liên quan cùng bản dựng với tập xác minh độc lập. Dự toán dưới một phút CPU.

### M11 · 05:09 · Kiểm tra khi còn ba nguồn

Hai kiểm thử đạt. Dự đoán niêm phong f1523683922d412bf300a5e050e58df2d2610fb1d164cac56f87d20de2039847 trước khi chạy trích với 20 bộ ba. Mã 0, kết quả 7673984086bf9b942729c059c19c30f5a6e438684e68d616db86e72a470ef788. Trong 420 lượt ghép vật, 223 lượt không tái hiện. All_support cảnh báo được 222/223, còn 5 cảnh báo ở 197 lượt giữ vật. Riêng kệ, phương án chỉ cảnh báo vật một góc phát hiện 20/50, 20 báo thừa. Phương án luôn báo vật từng mất phát hiện 49/50 với 31 báo thừa. Source và all_support đều đạt 49/50 với 3 báo thừa. Đạt điều kiện giữ công cụ kiểm tra nội bộ, chưa xác nhận độ chính xác ngoài thực địa và không cập nhật bản đồ đang dùng.

## M10b, M11b · 05:10 · Kiểm toán bộ đếm và phạm vi

Phản biện độc lập xác nhận M08–M10 và một trường hợp mất kệ khi bỏ một nguồn nhưng kệ lại ghép được khi bỏ đồng thời hai nguồn. Không giả định quan hệ đơn điệu. M10 đọc bộ đếm single và unstable trực tiếp từ M09. Thử thay đếm mà vẫn giữ danh sách vật hoặc lặp mã, kiểm yêu cầu từ chối dữ liệu không nhất quán. M11 đã chạy ba nguồn, các mức khác chưa có bằng chứng. Duy trì nhãn chẩn đoán và nêu rõ chưa xác minh trong kết quả. Kiểm thử trước/sau, chạy lại M10b, M11b trên cùng đầu vào và đối chiếu từng trường kết quả. Mã gốc lưu ở M11-code.zip. Không thay giả thuyết hoặc nhãn.

### M10b, M11b · 05:11 · Sửa kiểm tra bộ đếm

Trước sửa, 2/3 kiểm thử mới thất bại, xác nhận chấp nhận bộ đếm không khớp và lặp mã. Sau sửa, 58/58 kiểm thử Python ShopMap đạt. M10b và M11b chạy lại mã 0, kết quả và từng lượt bỏ nguồn trùng M10, M11. M11b niêm phong 39809c3974800a7bdcbb9523d6af0ed23cbc605b75678412656ffcbac524d446, SHA kết quả 903d9778ebecf43700906efee8f332aa8721091270524968942ff22487d251a1. Không xem mức thiếu nguồn chưa thử là đã xác minh.

## T26 · 05:12 · Kiểm lại nhánh ID2 trên chính đầu vào ID5 gap

Mốc 3f5e5af. Theo [báo cáo ID2](../G04_DUEL_ID2.md), nhánh strict giảm trùng ở nhiều đầu vào nhưng còn thiếu phiếu. Kiểm lại độc lập khi thay luồng cha sang ID5 gap. Hai nhóm gần hoặc chạm biên phải được bảo vệ, vị trí can thiệp Duel tham chiếu dự đoán Duel nên phải truy theo tập nguồn sang đầu vào hiện tại. Từ chối nếu thiếu hoặc không nhất quán. Đối chiếu strict, strict với xác nhận tia đáy của cả hai nguồn trong cả đoạn, và từng nhánh khi ghép với T24 dominant. Dùng nguyên chi phí và góc theo ID2 và T22. Không chấp nhận phát sinh đổi mới, giảm số khớp, tăng mốc thiếu hoặc lỗi phiếu. Dự toán 2 phút CPU.

### T26 · 05:14 · Đánh đổi một nguồn

2/2 kiểm thử đạt. T26 mã 0, SHA-256 0f2eb37b355aaec3561f465e9576121ff66d94e78891debeb2453c97b68a19a1. Strict nối 1, 3, 3, 1 khung trên bốn đầu vào nhưng tất cả thiếu phiếu khi kiểm toàn đoạn. Retail 0 C và legacy giảm khung trùng 72 → 71, Retail 0 A và Retail 1 giữ nguyên. Điều kiện tia đồng thuận cả đoạn từ chối mọi lượt. Kết hợp T24 không cải thiện số lần đổi so với T24. Không chọn thêm bước ID2.

### QA · 05:14

QA-regression-c 719/719, QA-map-count-after 58/58. Tệp chẩn đoán ShopMap được lưu ở 516f6205a498eeee00f9fd221b546df5b2deb40c. Mã đo S05 liên tục xác minh dấu dự đoán. Đối chứng không nhiễu S05 tái lập đầy đủ T25 trước các lô mô phỏng.

### S05 · 05:58 · Chênh lệch khi dùng lại đầu vào S03

97/97 lô, gồm đối chứng không nhiễu và 96 lô nhiễu, mã 0 trong 3.148,01 giây. So với ID5 gap cùng nhiễu trên Retail 1, joint giảm 20–24 lần đổi, giảm nhóm mâu thuẫn trong cả 96 lô. Cả 96 còn tình trạng tách nhóm có khớp, thiếu bằng chứng. Không tăng mất mốc bám, không thêm đổi mới, không mất khớp, không tăng IDTP. MAE tăng trong 96/96 lô, khoảng 0,026–0,168 mm. Retail 0 A giảm 1–2 khung trùng, các đầu vào còn lại không thay đổi. Số tăng giảm tuyệt đối ở đây chỉ mô tả can thiệp sau ID5 gap.

## T27 · 05:58 · Giới hạn lịch sử

Mốc d60fae8. Tham khảo MVTrajecter và ReST trên các cửa sổ hữu hạn, dùng cùng quy tắc T25. Giả thuyết sửa lỗi chỉ cần thông tin cục bộ vài giây, có thể giảm độ trễ xử lý gia tăng mà không phát sinh đổi mới. Giữ ID5 gap ngoại tuyến làm đầu vào đã niêm phong. Chạy T25 trực tiếp để xác nhận đối chứng. Đối chiếu với các khối đầu ra một giây, có 3 giây quá khứ và tối đa 1 giây sau cuối khối. Thử thêm cửa sổ dài 10 giây và không nhìn trước sau khối. Kiểm không dùng mẫu ngoài cửa sổ, sai biên và mọi cờ cũ. Không gọi đây là thời gian thực vì các bước trước vẫn dùng dữ liệu tương lai. Thời gian dự kiến dưới 5 phút CPU. Nếu có tác động, S06 sẽ kiểm toàn bộ 15 cách đặt pha khối trên các đoạn gốc, không chọn pha tốt nhất.

### T27 · 06:01 · Tác động phụ thuộc thời lượng lịch sử

3/3 kiểm thử đạt. Mã 0 trong 135,95 giây, SHA-256 dự đoán 235ae1eacbf03d4e2435201b77a321fad090f476cd55c590be2cc4077fc40b4d. Xác minh full giống T25 joint trên cả 4 đầu vào theo SHA từng dự đoán và từng trường chấm. Pha 0, Retail 1 có 505, 497, 507 lần đổi với no_next, local, extended. Hai nhánh đầu tăng 6 mốc thiếu. Extended giữ nguyên 2.250 mốc thiếu và tăng 20 mốc đúng so với ID5 gap, vẫn 42 chuyển nguồn chưa xác minh.

## S06 · 06:01 · Tất cả cách chia khối

Mốc d60fae8. Giữ nguyên T27, thay duy nhất SMARTSTORE_BLOCK_PHASE qua 1–14, lấy pha 0 ở chính T27, tổng 15. Yêu cầu trùng cả ID5 gap và full của T27, không chọn pha theo nhãn. So phân bố các lần đổi, mốc thiếu và đổi mới do mép khối. Bất kỳ pha nào có thêm đổi mới hay giảm khớp đều không đạt. Dừng trước 08:20. Dự toán 35 phút CPU. Phân biệt khối của thuật toán với pha lấy mẫu điểm bám D03.

### S01 · 06:25 · Đổi khóa cục bộ mô phỏng

Hoàn tất 96/96 lô ở S01-resume, mã 0. Có 1.052/2.816 ca đổi chuỗi khi thay khóa. Segment tái lập 92 chuỗi, có 215 ca cảnh báo và 30 ca giảm IDTP so với off. Dùng D06 để đối chiếu từng trường hợp với S04 cùng lịch. Không suy ra tỷ lệ nối đúng người thật. Thời gian 12.281,42 giây của lệnh tiếp tục tách riêng khỏi 380,39 giây của lệnh đầu.

### S06 · 06:32 · Phát hiện lỗi biên

14 lô cộng pha 0 của T27, mã 0 trong 1.840,93 giây. Kiểm SHA tất cả nhánh, đối chứng full và id5_gap. Retail 1, lần đổi liền theo min, trung vị, max lần lượt là 499, 505, 509 với no_next, 493, 497, 499 với local và 501, 503, 509 với extended. Tỷ lệ pha có đổi mới là 5/15, 3/15, 1/15. Local có xung đột nguồn ở 6 pha và 2.256 mốc thiếu. Extended giữ 2.250 ở 15 pha. Một đoạn duy nhất của extended bị chia đôi theo chữ ký nguồn và đích qua cả 15 pha. Pha 11 sửa khung 926 mà bỏ 925. Dùng lại matches và changes phát hiện lần đổi mới ở 926. Chỉ giữ nguyên 925–926 thì hết lần đổi mới, vẫn giảm 38 lần đổi so với ID5 gap. Đây là chẩn đoán sau khi xem kết quả. Không chọn pha theo nhãn.

## T28 · 06:37 · Bảo toàn đoạn khi ghép các khối

Mốc 6ef908c, căn cứ phát hiện S06 và nguyên tắc xử lý theo đoạn của LMGP, ReST. Giả thuyết việc đòi đủ mọi lần chuyển nguồn trong từng đoạn liên tục của T22 hoặc T20 sẽ chặn lỗi cắt đoạn mà không buộc sửa thêm điểm nào. Dùng nguồn và dự đoán, không dùng nhãn để quyết định. Thử lại mọi pha extended trên đủ bốn đầu vào, thêm một nhánh giao tất cả các pha. Nếu bất kỳ pha nào phát sinh đổi mới, xung đột hoặc mất khớp so với ID5 gap thì bác bỏ hiệu quả sửa lỗi biên. Kiểm thêm thiếu mốc và IDTP. Cổng phát hành vẫn cần danh tính nguồn đã kiểm, đánh giá độc lập và tính liên tục. Chi phí dự kiến 15 phút CPU.

## T29 · 06:39 · Đếm nguồn trực tiếp theo thời gian

Mốc 6ef908c, dùng T24, T25 và T28. Giả thuyết chỉ cần tìm các đoạn ứng viên một lần và kiểm phiếu của từng đoạn ở các cửa sổ hợp lệ bằng hai phép tìm kiếm nhị phân trên danh sách mốc xuất hiện. So quy tắc 2:1 tại mọi cách đặt biên, cửa sổ 10 giây trước và 1 giây sau đoạn, và lịch sử chỉ trước đoạn. Cả ba dùng đoạn ngoại tuyến đầy đủ. Đối chiếu SHA của dự đoán mọi biên với kết quả giao T28. Nếu khác, xác định rõ phạm vi lệch, không gọi là tăng tốc tương đương. Không lấy pha tốt nhất. Giữ các kiểm tra lỗi của T28. Chi phí dự kiến 2 phút và sẽ đo riêng hiệu năng nếu tái lập.

### T29 · 06:41 · Chọn nhánh để thử độ bền

8/8 kiểm thử T28 và T29, mã 0. T29 mất 56,68 giây, SHA-256 dự đoán 27ae184f83bb1bcdcb28c1ad52ba3d8c4aca93a8cc274dc96ad02702ead6a094. Retail 1, all_windows, context, prior giảm 32, 40, 44 lần đổi so với 541 lần của ID5 gap. Không thêm đổi mới, không tăng mốc thiếu và tăng lần bám đúng từ 21.013 lên 21.032, 21.037 và 21.042. IDTP đều 16.051, MAE tăng 0,136–0,190 mm. Prior có 4 lượt mâu thuẫn, loại. Hai nhánh còn lại có 40 và 50 chuyển nguồn thiếu phiếu, còn tách nhóm từng có khớp nên chưa đủ điều kiện phát hành.

## S07 · 06:41 · Thử nhiễu cùng lịch

Mốc 6ef908c, lặp lại giao thức S05 với hai quy tắc all_windows và context của T29. Dùng cùng ID5 gap của S03, kiểm lại T29 tại mức nhiễu 0. Chạy CPU dự kiến 70 phút, 2 cách tạo nhiễu × 3 mức × 16 hạt giống. Giả thuyết quy tắc ngữ cảnh sẽ giảm đổi tốt hơn joint mà không phát sinh đổi, tăng mốc thiếu, xung đột hoặc mất khớp. Đối chiếu mỗi lô giữa S05 và S07. Lưu dự đoán trước khi nạp nhãn. Loại nếu bất kỳ lô nào vi phạm. Độ bền là tiêu chí phụ, chưa kiểm tra tổng quát trên cửa hàng khác.

## T30 · 06:43 · Hai đường đi và neo xa

Mốc 6ef908c. T15b có cạnh cắt sang đường phụ ngay khi chưa có điểm thứ hai. Tham khảo Lifted Disjoint Paths và LMGP. Giả thuyết neo từ những đoạn nằm ngoài khoảng tranh chấp và yêu cầu không tự tạo khoảng trống cho đường chính sẽ ngăn điểm đổi mới do cạnh bắc qua các khung vốn có người. Dùng các cặp neo dài của T15b. So chi phí cũ, thêm bằng chứng từ hai giây ngoài vùng tối ưu, bảo toàn đường chính, và kết hợp cả hai. Chỉ phân công một đối một giữa hai nhãn đang có, không đổi XY, nhóm hay nguồn. Đòi cạnh mới có nguồn chung và không bị chiếm ở giữa, kiểm cả phần đuôi. Chấm theo mã T15b trên cùng ba đối chứng, ưu tiên ID5. Bác bỏ nếu có lần đổi mới, tăng phân mảnh, thiếu bám, tăng lỗi theo nguồn hoặc có cạnh không đủ phiếu. Chi phí dự kiến 2 phút CPU. Không tự động đưa vào Core.

## M12 · 06:46 · Ảnh hưởng của hướng trục khi trích vật thể ShopMap

Mốc 6ef908c, cùng cảnh M08 với đủ góc. Giả thuyết thao tác chia lưới từ một góc của sàn làm thay đổi cụm điểm khi đổi dấu hoặc hoán vị trục dù các điểm vẫn ở nguyên vị trí tương đối. Cố định mặt sàn, lưới, nguồn và nhãn. Chạy trích vật ở 0, 90, 180, 270 độ và quy hộp về cùng hệ. Yêu cầu khớp tuyệt đối bản xuất tại 0 độ. Dùng ghép từng loại một đối một IoU ≥ 0,5 của M08, IoU hợp diện tích, số kệ mất hoặc thêm và độ dịch tâm. Chênh lệch cho thấy cần cảnh báo biên kệ trước khi đo vùng dừng, không thể kết luận lỗi vật lý. Không chạy lại mạng. Dự kiến dưới 1 phút CPU.

### S04 và D06 · 06:47 · Đổi khóa khi có camera khác làm chứng

S04 đủ 96/96 lô trong 9.942,55 giây, D06 mã 0 trong 3,31 giây. Hai lịch khớp 2.816/2.816 ca, đối chứng off khớp ngoài thời gian tính. Có 1.052 ca thật sự thay đổi chuỗi do đổi khóa mô phỏng. Kết quả trong [bảng cặp](../../../.cache/overnight-20261222-1797880874870/D06-audit.json).

| Cách nối | Tái lập chuỗi | Tái lập không cảnh báo | Có cảnh báo trên mọi ca | Giảm IDTP trên mọi ca | Tái lập và giảm IDTP |
|---|---:|---:|---:|---:|---:|
| segment | 92 | 67 | 215 | 30 | 9 |
| strict | 158 | 100 | 75 | 20 | 15 |
| subset | 451 | 345 | 145 | 39 | 23 |

Subset tái lập toàn bộ 92 ca của segment và thêm 359. Có 106 ca vừa tái lập vừa có cảnh báo so với off, 23 trong số đó giảm IDTP. Không có ca khôi phục khi mất khóa đồng loạt mọi camera với strict và subset. Không đồng nhất khôi phục chuỗi dự đoán với danh tính chính xác. Không phát hành.

### T30 · 06:46 · Neo xa không đủ

11/11 kiểm thử, mã 0 trong 126,26 giây. Dự đoán 7ecfab01c976cbfc8a367125404b435b5c7b254b727efff1af003260aa14f323. Tái lập toàn bộ chỉ số chung T15b. Với ID5 Retail 1, điểm neo xa vẫn cho 543 lần đổi, 17.388 IDTP, 90 phân mảnh, 2.258 mốc thiếu và một lần đổi mới. Bắt buộc giữ đường chính từ chối nối, trở về 544, 16.050, 89 và 2.250. Với Duel giảm 553 → 544, phân mảnh tăng 90 → 91 và có thêm mã lẫn. Bác bỏ.

### M12 · 06:47 · Số vật phụ thuộc hướng đặt lưới

3/3 kiểm thử. Mã 0. Trích 21, 22, 23, 22 vật tương ứng bốn hướng. Có 20–21 cặp vật khớp trên từng cặp hướng. Cả 6 cặp đều khớp đủ 5 kệ. IoU hợp diện tích kệ trong khoảng 0,98464–0,99573. Biến đổi tọa độ không thay đổi cảnh nhưng có thể thay số vật trích xuất. Không diễn giải chênh lệch thành thay đổi hàng tồn.

## S08 · 06:49 · Khi chỉ một cặp hộp đủ tin cậy ở camera đổi mã

Mốc 6ef908c. Theo kiểm tra hai chiều của S04, chuyển động quan sát trong OC-SORT và tương tác liên camera của LMGP. Giả thuyết một cặp còn hai nguồn camera khác bám liên tục qua 0,2 giây mỗi phía có thể thay thế bằng chứng từ cặp người thứ hai. Vẫn đòi toàn bộ khóa cũ đã chấm dứt và loại khi có xung đột. Không xem tiền tố mã. Dùng lịch S02b 16 khoảng để so cùng 1.408 ca, gồm cả mất khóa đồng loạt. Nếu có can thiệp trên đầu vào tự nhiên hoặc hoán vị toàn cục, ghép sai nguồn, giảm khôi phục hoặc thêm rủi ro so với subset thì bác bỏ. CPU tối đa đến 08:38, lưu từng lô. Đánh giá chẩn đoán, không phát hành.

## D08 · 06:51 · Kiểm tính toàn vẹn theo pha

Đối chiếu tất cả 60 cặp extended của T27, S06 với T28. Chữ ký gồm khung, chỉ số gốc và nguồn, đích của từng lần chuyển. So từng điểm cắt theo đoạn T20, số đổi mới của từng lịch và mọi tệp dự đoán cùng đối chứng. Mục tiêu không sửa nhánh đã nhất quán. Đối chiếu thêm T29 all_windows với giao T28. Kiểm trực tiếp biến động số đổi của T29 do thay đổi ghép sàn bằng trường sensitivity. Hồ sơ đối chiếu không chứa nhãn tham chiếu. Kiểm tra này độc lập với đường dự đoán, cùng dữ liệu phát triển.

### T28 và D08 · 06:51 · Khắc phục lỗi cắt đoạn

T28 mã 0 trong 849,32 giây. SHA-256 dự đoán 9647ab87ad1a3507c59b4372e8a11b641989d5dc4ae909d724ca409a861a678b. D08 mã 0. [60 cặp đánh giá](../../../.cache/overnight-20261222-1797880874870/D08-audit.json) cho thấy chỉ pha 11 trên Retail 1 thay đổi, bỏ đúng một lần tách ở 926 đã cắt ngang 925–926. Từ một lần phát sinh đổi mới xuống 0, tổng số đổi vẫn 503 vì số lần loại được cũng giảm 39 → 38. Sau sửa có 0 pha bị cắt, 0 pha thêm đổi, 0 xung đột mới, 0 mất khớp, không giảm IDTP. Retail 1 vẫn dao động 501–509 lần đổi, 2.250 mốc thiếu. Retail 0 A giảm 2 khung trùng. 4/4 dự đoán T29 all_windows, nhật ký và chỉ số khớp giao T28. Chấp nhận bản sửa ở công cụ ngoại tuyến, chưa chấp nhận mô hình.

QA độc lập xác nhận 572 phép đếm lịch sử và 12/12 tổ hợp đối chứng S07 không nhiễu. Khoảng nhìn trước vẫn được dùng để tạo ứng viên của cả prior. Phép kiểm độ nhạy khi chỉ ghép lại điểm sàn cũ tái hiện 509 và 501 lần đổi như hai nhánh S07. Cần bằng chứng riêng theo nguồn, chưa có căn cứ khẳng định giảm đổi đúng người tương ứng.

### S08 · 06:52 · Đối chứng

14/14 kiểm thử. H08a và H08b giữ đủ bốn chuỗi đối chứng, không can thiệp khi dữ liệu tự nhiên hoặc đổi tên toàn cục. H08c kiểm từng camera ở giữa đoạn, không nối nhầm hoặc không rõ khóa. Đã khởi chạy S08, giữ nguyên cả hai nhánh off và subset để kiểm trùng từng ca của S02b, chỉ bỏ thời gian CPU khỏi so sánh.

## D09 · 06:52 · Chấm lại bằng chứng trên hộp cho T25 và T29

Mốc 56d4efa. Dùng kiểm tra D04 nguyên trạng ngoài danh sách nhánh được đo, khóa T20, T25, T29 và mọi dự đoán trước khi đọc nhãn. Tái lập 7 nhánh cũ trong mọi nhóm camera. Giả thuyết sửa nguồn cũng giảm bất đồng theo hộp cùng tham chiếu liên tiếp và giữa các góc, không thêm bất đồng mới. Nếu chỉ cải thiện do phép khớp lại trên sàn thì không đủ căn cứ tiếp tục. Vẫn không phải kiểm chứng độc lập vì nhãn hộp và sàn liên quan nhau. Chi phí dưới một phút CPU.

### D09 · 06:53 · Điểm hộp tách khỏi phép ghép sàn

Mã 0, tái lập số đếm của toàn bộ 7 nhánh D04 trong mọi nhóm. [Kết quả](../../../.cache/overnight-20261222-1797880874870/D09-T29-audit.json) Retail 1 trên 49.487 cặp hộp liên tiếp đủ phiếu, ID5 gap, T25 joint, T29 all_windows và context lần lượt có 1.174, 1.129, 1.114, 1.101 lần đổi. Context giảm 38 ở C1 và 35 ở C2, còn lại không thay đổi. Cùng tham chiếu khác ID còn 4.094 thay vì 4.146/43.264 cặp. Khác tham chiếu cùng ID còn 1.512 thay vì 1.535/242.175 cặp. Không thêm bất đồng mới so ID5 trên các cặp đủ phiếu. Retail 0 A giảm 333 → 329 và 711 → 707, hai đầu vào còn lại không thay đổi. Điều này bổ sung bằng chứng cục bộ cho T29 nhưng không bù cho 20.306 nguồn thiếu phiếu và 21 nguồn trùng phiếu trên Retail 1.

## D10 · 06:54 · Phân nhóm lần tách theo cặp quỹ đạo

Mốc 56d4efa. Dùng D05b làm chuẩn đếm theo cặp camera và kiểm thêm số cặp nhóm quan sát khác nhau. Giả thuyết một nhóm đơn góc liên tục bị tách có thể tạo nhiều cặp đồng thuận trùng lặp theo camera. Đo độ dài chuỗi có nguồn ổn định, khoảng cách XY, độ biến động véc-tơ chênh, sự tồn tại của nguồn trên nhóm kia trước hoặc sau, tỷ lệ cùng tham chiếu và khác tham chiếu theo phiếu hộp. Phân biệt nguồn nào thiếu phiếu. Không dùng tham chiếu làm đầu vào thuật toán. Dự kiến dưới một phút CPU.

### D10 · 06:55 · Cặp nhóm có số lượng nhỏ hơn cặp góc

2/2 kiểm thử, D10 mã 0 trong 26,35 giây. Khớp số cặp theo từng góc của D05b. Trên ID5 gap có 430 lượt cặp nhóm đủ phiếu cùng tham chiếu, tương ứng 1.229 cặp góc, trong 160 đoạn Retail 1. Trung vị 1 khung, P95 10 khung. 135 lượt nằm trong bảy đoạn từ 1 giây, chỉ 5 đoạn đồng thuận trọn vẹn. Với khoảng cách tối đa 0,82 m, độ lệch véc-tơ so với trung vị tối đa 0,25 m và ít nhất hai góc ở nhóm lớn, 235 lượt cùng tham chiếu nhưng 21 lượt mâu thuẫn và 282 chưa rõ. Ngay cả có lịch sử đồng nhóm hai phía vẫn còn bốn lượt mâu thuẫn. Không áp dụng quyết định gộp chỉ bằng khoảng cách.

## P01 · 06:55 · Chi phí của xử lý theo đoạn

Mốc 56d4efa, căn cứ giao thức T28–29 đã chấm. Giữ nguyên đầu vào ID5 gap và điểm chân được tính trước một lần. So 3 lần tính giao đủ 15 pha với đường tìm nhị phân T29, thêm 20 lần T29 và T25 để ước lượng P50 và P95 trên các phiên. Tất cả đầu ra phải trùng dự đoán và nhật ký đã khóa. Không nạp nhãn, ảnh hoặc detector. Dùng process_time và perf_counter riêng, bộ nhớ đỉnh của cả tiến trình Python gồm thư viện và dữ liệu. Báo P95 chỉ cho nhánh đủ 20 mẫu, nêu tải đồng thời. Tăng tốc chỉ được ghi nhận nếu không lệch bất kỳ dự đoán hoặc nhật ký nào và thời gian CPU giảm. Dự toán 30–50 phút CPU. Dừng trước 08:25.

## T31 · 06:57 · Nhóm đơn góc và đường chiếu chân

Mốc 56d4efa. Theo LMGP, MVDet và D10. Giả thuyết một nguồn đơn góc thực sự thuộc nhóm nhiều góc nếu điểm chiếu chân của nguồn khớp đồng thời ít nhất hai góc trong nhóm, ổn định trọn đoạn và đã cùng xuất hiện gần đó. Giữ ngưỡng 0,82 m trên tâm và 0,25 m trên hai đường chiếu của T22. Chỉ xét các cặp không chung camera trong cả đoạn có cùng nguồn. Không gộp nếu có cạnh cạnh tranh. Kiểm lẻ điều kiện hai phía, một phía, chỉ hai tia, và giới hạn thời gian tồn tại ID phụ. Không dùng nhãn. Tách rõ mất ghép, gộp hai điểm đã khớp, phát sinh đổi mới, mốc bám giảm và thiếu phiếu. Mục tiêu giảm số khung trùng của ID5 gap, không chịu tổn thất các chỉ số trên. Dự kiến dưới ba phút CPU.

## M13 · 06:58 · Đặt lưới cân hai bên

Mốc 56d4efa. Theo bài toán tương đương khi xoay đã ghi cho M12. Cloud rộng 6,142 × 11,395 m danh định, lưới 0,07 m. Nếu trích từ một góc, ô cuối bị khuyết nên lật trục đổi biên chia cụm. Thử đệm đều hai cạnh mỗi trục tới bội số bước lưới, giữ điểm, nhãn, độ phân giải, thuật toán gốc, rồi dịch ngược và cắt hộp về vùng quan sát. Đệm chỉ là miền tính toán, không thêm điểm hay vật. Kiểm riêng số vật, diện tích, chênh tâm và độ cao theo 6 cặp hướng. So kệ của bản đủ điểm ở hướng cũ với kết quả mới. Thêm 6 phép bỏ nguồn M08 và chuẩn bị kiểm các tổ hợp bỏ hai và ba nguồn. Bác bỏ nếu phương sai số vật không giảm, mất kệ đã khớp ở hướng gốc hoặc độ ổn định của kệ theo hướng giảm. Không đưa bản mới vào luồng chính vì chưa có mốc đo vật lý. Dự kiến dưới một phút CPU.

### T31 · 06:58 · Giảm trùng nhưng mất khớp ở Retail 1

5/5 kiểm thử. T31 mã 0, 54,13 giây, dấu băm 46799db3137425e80db344b8b0809e27f54b7e9a96daa6b1cd5a98d969393d4a. Retail 0 A giảm bốn khung trùng, C và legacy giảm một với two_sides. Retail 1 rays bớt 20 khung trùng nhưng giảm 4 khớp, 2 IDTP và có 4 đổi mới. Two_sides bớt 10 nhưng có 2 lần gộp hai khớp và 2 đổi mới. Short_id chỉ sửa một khung chưa đủ phiếu, không giảm khung trùng. Bác bỏ cả bốn. Phải tách vấn đề lịch sử nguồn khỏi hình học cục bộ.

### M13 · 06:58 · Kệ giữ ổn định với bốn hướng

3/3 kiểm thử, mã 0. Giữ các điểm ở độ chính xác float64 cho cả hai nhánh trước xoay. Không đệm tái lập đối tượng gốc. Trên cảnh đầy đủ và sáu lần bỏ một camera, 7/7 trường hợp thay đổi số vật theo góc khi neo một cạnh, 0/7 khi cân hai bên. Trong 42 cặp, kệ có IoU hợp thấp nhất từ 0,98102 lên 1. Tại hướng gốc, đủ góc, khớp đủ 21 hộp, thêm một vật, vẫn giữ đủ năm kệ, dịch tâm tối đa 10,92 mm danh định. Không biết vật bổ sung có đúng hay không.

## M14 và M15 · 06:59 · Thử thêm 35 trường hợp

Giữ nguyên M13, mã đã khóa trong M13-code.zip. Kiểm đủ 15 tổ hợp bỏ hai nguồn, 20 tổ hợp bỏ ba nguồn. Dự đoán tính bất biến khi đổi hướng trục vẫn giữ, không vứt bỏ các lần không khớp. Nếu có kệ mất khi so với bản gốc cùng nguồn, ghi rõ giới hạn. So số cặp kệ đổi theo hướng và số lần biến đổi vị trí. Không dùng các lượt bỏ góc của cùng cảnh để chứng nhận tổng quát. CPU dưới 2 phút.

### M14–M15 · 07:00 · Cùng các trục đã chuẩn hóa

Hai lệnh mã 0 sau 17,27 và 17,08 giây. Loại bản đủ góc bị lặp trong từng lệnh. Tổng 42 cấu hình chung một bản dựng, mỗi cấu hình 6 cặp hướng. Số vật thay đổi theo trục ở 40/42 → 0/42 cấu hình. Không có vật mất hoặc thêm giữa các hướng của nhánh cân lưới. IoU hợp kệ nhỏ nhất 0,97929 → 1 trên 252 cặp. Lệch tâm kệ tối đa 14,53 → 0 mm danh định. Chiều cao và nguồn hỗ trợ của cặp khớp giữa các hướng mới đều trùng. Ở riêng hướng gốc so hai quy tắc có 555 vật khớp, 29 mất, 47 thêm trong đó cả 128/128 kệ khớp. Giữ nhánh ngoại tuyến và tiếp tục kiểm phản ví dụ. Đây là độ ổn định số học của trích hộp từ đám mây chung.

## T32 · 07:00 · Bảo vệ chủ cũ khi kiểm hai tia

Mốc 5241d60. T31 có nhóm đơn góc mang mã đã có 472 điểm, và mốc đồng nhóm cách lần sửa tới 9 khung. Dựa trên nguyên tắc không cắt đoạn của T24, LMGP và T21, thử giữ ID phụ nếu nó từng được hơn một camera hỗ trợ. Thử riêng điều kiện hai biên ngay sát đoạn, kết hợp với điều kiện bảo vệ ID phụ và thử sự chiếm hữu liên tục của nhóm nhiều góc. Bắt đầu từ chính hai phía của T31, không chọn theo tên camera hoặc ID. Giữ khung, nguồn, tọa độ và ngưỡng của T31. Không nhận ứng viên còn gộp khớp, mất khớp, tăng đổi mới hay xung đột. Kiểm riêng số khung trùng, chất lượng bám và thay đổi mốc thiếu. Dự kiến 2 phút.

### T32 · 07:02 · Biên sát đoạn

6/6 kiểm thử. Mã 0 sau 59,34 giây. Dấu băm 558162ac1af88df6d3f8732e61ea7339f011904cc588b10c65f6b4797e0e13b7. Tái hiện tác hại của two_sides ở Retail 1. Adjacent giảm 3, 1, 1, 1 khung trùng ở bốn đầu vào, không gộp hai điểm khớp, không đổi IDTP, không thêm lần đổi và không tăng thiếu. Mỗi đầu vào còn đúng một lần chuyển thiếu phiếu. Single_owner chỉ giảm ba khung trùng ở Retail 1 và bốn chuyển thiếu phiếu. Guarded và continuous chỉ thay đổi một điểm không làm giảm trùng. Chưa đạt.

## M16 · 07:02 · Phản ví dụ của lưới cân giữa

Mốc 5241d60. Phản biện hình học chỉ ra hai khả năng. Điểm đúng biên lưới có thể đổi ô khi lật trục. Việc truyền khung bao mở rộng vào extractor cũng đổi ngưỡng diện tích tối đa bằng 35% sàn. Kiểm độc lập bằng chính extractor đã ghim, sàn synthetic 1,50 × 2,10 m, lưới 0,07 m. Đối chiếu bốn hướng, thử thêm hai mức lệch ±1 µm. Kiểm hộp 1,12 m² ở giữa hai ngưỡng bằng cụm chữ nhật được quan sát dày. Nếu có bất kỳ thay đổi nào, giữ M13 ở phạm vi chẩn đoán, không dùng như bản sửa tổng quát. Chi phí dưới 30 giây.

### M16 · 07:02 · Hai phản ví dụ tái lập

Mã 0, xác nhận bằng extractor ShopMap đã ghim. Tại đúng biên, M13 cho 0, 0, 1, 1 hộp theo bốn hướng. Dịch −1 µm cho 1, 1, 1, 1. Dịch +1 µm cho 0, 0, 0, 0. Trường hợp diện tích 1,12 m², lưới cũ loại đúng cả bốn, M13 nhận cả bốn. Bác bỏ triển khai M13 để sửa tổng quát dù đạt 252 cặp Site03. Lưu bằng chứng và mã tái lập riêng.

## M17 · 07:03 · Chọn hệ trục bằng camera trước khi trích

Mốc 5241d60. Áp dụng phép hoán vị và đổi dấu của hai trục để trích ở một hướng duy nhất, chiều ngắn đứng trước, chọn thứ tự nhỏ nhất của dãy tọa độ camera theo mã nguồn camera ổn định. Nếu không duy nhất thì từ chối. Làm tròn XY tới micromét danh định trước khi chia ô, không suy ra độ chính xác thật. Đảo chiều hộp bằng số nguyên milimét. Không thay kích thước sàn, diện tích lọc hoặc thêm điểm. So tám cách đặt trục trên bốn ca M16, kiểm hình học và hướng đảo bằng unit test, sau đó 42 cấu hình Site03. Yêu cầu mọi kết quả quy ngược trùng khớp theo loại, ID, nguồn, chiều cao, tọa độ và số điểm, loại vật quá diện tích, không làm mất kệ ở hướng cũ. Tách ổn định toán học và thay đổi so với đề xuất cũ. Dự kiến dưới 3 phút CPU.

## T33 · 07:05 · Kết hợp T29 và T32 theo chữ ký nguồn

Mốc 5241d60. Giả thuyết T32 adjacent có thể giảm khung trùng trong khi T29 xử lý các nguồn bị xếp sai nhóm. Hai lượt của Retail 0 A có cùng chữ ký nên không được đếm hai lần. Dựa trên T25, LMGP và ReST, giữ một sự kiện với hợp bằng chứng nếu chữ ký trùng. Không ghép một phần đoạn. Nếu có cạnh tranh giữ nguyên phương án T29. So các nhánh riêng và kết hợp với context hoặc all_windows. Kiểm lại từng dấu băm của nhánh cũ. Đòi không mất khớp, không thêm đổi mới, không tăng thiếu hoặc xung đột và giảm khung trùng trên cả bốn đầu vào. Chưa đủ điều kiện vận hành khi còn thiếu phiếu. Dự kiến hai phút CPU.

### M17 · 07:05 · Kiểm đủ tám cách đặt trục

4/4 kiểm thử. Mã 0 trong 77,17 giây. 4/4 trường hợp mô phỏng có cùng kết quả ở cả tám cách đặt trục, hộp vượt ngưỡng diện tích bị loại. Từ 42 cấu hình cùng một Site03, 1.008/1.176 cặp cách đặt trục trước đây có khác biệt trong danh sách trích, còn 0/1.176 sau chuẩn hóa. Tất cả 128 lượt kệ ở hướng gốc khớp. Nhưng vật khác có 19 lượt không khớp và 64 lượt mới. Đủ sáu góc, từ 21 còn 20 khớp, ba xuất hiện thêm, tổng 23. Riêng kệ đủ năm cặp, IoU hợp diện tích giữa cũ và mới 0,98722. Dịch tâm kệ tối đa 10,12 mm danh định. Chấp nhận công cụ ngoại tuyến để kiểm tính ổn định khi đổi trục, không thay cảnh cũ. Nguồn tham khảo và giới hạn đối xứng trong sổ nghiên cứu.

### T33 · 07:06 · Giảm được khung trùng ở cả bốn đầu vào

10/10 kiểm thử, T33 mã 0 trong 67,50 giây, SHA dự đoán b6b4645d6e3dabd5941a1ed1610e62dec29a4c611919d71413a05ba1c18fd0d4. Kiểm 16/16 cặp dự đoán và chỉ số trên các nhánh chung. Context_union giảm 3, 1, 1, 1 khung trùng theo thứ tự A, C, legacy và Retail 1, đồng thời giữ mức 501 lần đổi, tăng 24 mốc đúng so với ID5 gap trên Retail 1. Không phát sinh đổi mới, giảm khớp, tăng thiếu hay xung đột nguồn. Còn 51 chuyển thiếu bằng chứng ở Retail 1, 25 điểm từng khớp đã bị tách, mỗi đầu vào còn lại một chuyển thiếu phiếu. Cần kiểm độ bền khi nhiễu.

## S09 · 07:07 · Kiểm giao tác kết hợp trên cùng 96 lô

Mốc 5241d60. Giữ nguyên các nhánh S07 và kiểm bổ sung context_union trên cùng nguồn ID5 gap của S03. Kiểm lại T33 tại mức không nhiễu. Giả thuyết giảm khung trùng vẫn có lợi khi thay đổi vị trí đầu vào, không tạo đổi mới, mất khớp, thêm thiếu hay giảm IDTP so với cùng đối chứng. Nếu lỗi tái hiện sẽ giữ ưu tiên nghiên cứu T29 riêng. Dùng CPU một luồng, chạy đến 08:38, dự kiến 55–80 phút. Không sửa bộ chấm.

## D03-T33 và D11 · 07:09 · Kiểm các cửa sổ bám sau khi hợp bằng chứng

Mốc e138c59. T33 giảm mâu thuẫn và giảm khung trùng ở pha bám đầu. Kiểm mọi cách chọn mốc bám 10 giây như D03, đối chiếu từng ô chuyển như D07 và từng cặp phiếu hộp D09 cho các nhánh T33. Không chọn pha theo kết quả. Nếu có mốc đúng chuyển sang nhầm hoặc thiếu, nêu số lượng và không nhận làm bản thay thế. Mốc chồng lấn chỉ dùng chẩn đoán. Dự kiến hai phút CPU.

### D03-T33 và D11 · 07:10 · Rủi ro khó thấy ở pha bám 0

Hai lệnh mã 0. Trên 150 pha bắt đầu bám, T33 context_union thêm 4.726 mốc đúng và bớt 2.066 mốc thiếu so với ID5 gap trên Retail 1, không thay đổi số bám trọn. Nhưng 76 pha tăng thiếu, 24 pha giảm, 50 pha giữ nguyên. 440 lượt đúng → thiếu, 351 đúng → chưa khớp, một thiếu → nhầm. Strict_union có 239 đúng → thiếu và 253 đúng → chưa khớp. Các pha chồng lấn, không diễn giải như mẫu độc lập. Retail 0 không thay đổi ở bốn trạng thái bám trên cả ba đầu vào. T33 context_union có 1.097 thay đổi / 49.487 cặp hộp liên tiếp ở Retail 1 so với 1.174 của ID5 gap. C1 giảm 38, C2 giảm 35, C6 giảm 4. Cặp cùng tham chiếu bị tách 4.146 → 4.090, khác tham chiếu bị gộp 1.535 → 1.512. Không có bất đồng mới trên cặp đủ phiếu so với ID5. Đây vẫn là nhãn hộp được dựng từ nguồn liên quan đến nhãn sàn.

## T34 · 07:11 · Ngăn mất mốc do tách trong lúc bám

Mốc e138c59. 24/27 sự kiện context_union có cùng ID phụ xuất hiện trong 10 giây trước. Theo nguyên tắc đồ thị quỹ đạo dài của Lifted Disjoint Paths và phản ví dụ D11, thử ba cách bảo vệ mã phụ. Giữ nguyên đoạn nếu mã đã hiện trong 10 giây trước, nếu từng có nhiều góc đồng quan sát trong 10 giây, hoặc nếu từng có nhiều góc trong một giây. Cố định chu kỳ 10 giây theo phép bám hiện hành, không đổi TTL. Đo tác động khi kiểm mọi pha. Bác bỏ nếu thêm đổi mới, tăng thiếu, mất khớp hoặc mất hết lợi ích về số đổi. Một mã có thể lặp trong các đoạn ứng viên khác nhau nên không để chỉnh sửa trước ảnh hưởng kiểm tra sau. Dự kiến 2 phút CPU.

## M18 · 07:12 · Mất cả tâm camera, đổi thứ tự và nhiễu

Mốc e138c59. Phản biện độc lập xác nhận M17 chỉ thử loại điểm khi giữ nguyên mọi tâm. Dùng lại đám mây và sàn đã ghim để kiểm tác động của việc loại cả siêu dữ liệu của nguồn đã rút. Chỉ đánh lại chỉ số nguồn còn lại trong dữ liệu đưa vào extractor, không bỏ phiếu từ cảm biến mới. Đếm trên đủ 42 cấu hình các trường hợp M17 đổi trục, đổi hộp hoặc mất kệ so với cùng số điểm và đủ tâm. Kiểm thêm 6! cách đặt tên góc, không chọn tên cho kết quả thuận lợi. Thử độc lập hai quy tắc đối xứng không dùng mã camera, một dùng trọng tâm, một dùng sắp xếp vị trí. Kiểm độ bền với 32 hạt giống và nhiễu 1, 10 và 100 mm ở các tâm. Giữ nguyên sàn, cloud và nhãn chung. Có thể dùng lại kết quả nếu cùng phép đổi trục vì extractor không đọc tâm camera. Mục tiêu giảm lệ thuộc tên mà không mất kệ và không tăng số lần đổi hướng khi góc vắng hoặc có nhiễu. Dự kiến dưới hai phút CPU.

### T34 và D03-T34 · 07:13 · Bảo vệ hành trình

5/5 kiểm thử, cả hai lệnh mã 0. Đối chứng T33 ở Retail 1 tái lập 501 lần đổi, 76 pha tăng thiếu. Nhánh seen và multi giảm từ 541 xuống 537 lần đổi, không pha nào tăng thiếu, bớt tổng cộng 145 mốc thiếu và tăng 256 mốc đúng trên 150 pha. Chưa giảm trùng ở Retail 1, năm lượt chuyển thiếu phiếu và IDTP không tăng. Nhánh recent còn 527 lần đổi nhưng 37 pha tăng thiếu. Không nâng cấp.

### M18–M18b · 07:13 · Tính ổn định với tâm nguồn bị mất

M18 mã 1 do extractor luôn cấp C1..Cn theo vị trí raster sau khi bỏ camera. Bản M18b ánh xạ ngược về đúng nguồn gốc và từ chối tên trùng hoặc ngoài tập. 3/3 kiểm thử, mã 0 trong 16,88 giây. Thử bỏ cả điểm và tâm từ cùng một bản dựng, giữ cố định sàn. Theo tên, theo tọa độ đã xếp và theo trọng tâm, số lần thay hướng chọn trong 720 hoán vị tên là 600, 0, 0. Khi bỏ tâm so với giữ nguyên danh sách tâm, tương ứng 16, 5, 5 cấu hình đổi trong 42 cấu hình gồm cả một đối chứng đủ điểm. Không mất kệ so với cùng điểm. Ở 1 và 10 mm nhiễu tâm, không có lần nào đổi. Ở 100 mm, từng quy tắc có 0, 307, 2 lần đổi / 1.344 ca. Giữ trọng tâm làm ứng viên thử tiếp, chưa chấp nhận thay M17 do chưa đạt tiêu chí nhiễu lớn. Chưa tái dựng lại từ ảnh khi mất camera.

## M19 · 07:14 · Độ bất định của tâm và quyền từ chối chọn hướng

Mốc e138c59. Dựa trên M16–18, thử tách việc xin hướng khỏi trích hộp. Dùng trung bình các tâm theo trục chỉ khi khoảng cách đến trục giữa đủ lớn so với sai số đầu vào do người đo cung cấp. Kiểm cả hai trục, gần vuông, trùng vị trí và đối xứng. Không tự suy sai số hiệu chuẩn. Khi không có biên hoặc không đủ căn cứ thì từ chối chọn mới. Chạy thử biên 1, 10, 100 mm danh định trên các bộ camera M18b với nhiễu đều bị chặn theo từng trục, 64 hạt giống mới, và thử sàn, kệ synthetic có kích thước biết trước. Báo riêng tỷ lệ từ chối, thay hướng và IoU hộp trích so với hộp tạo điểm. Dùng sai số có chặn, không so trực tiếp với nhiễu chuẩn không chặn ở M18b. Cần không đổi hướng giữa hai lần được nhận, không nhận trường hợp mơ hồ, không phụ thuộc mã camera và mọi biến đổi trục cho cùng kết quả trên mỗi sàn. Dự kiến dưới hai phút CPU.

### M19 · 07:15 · Biên sai số phải do nguồn đo cung cấp

3/3 kiểm thử và thí nghiệm mã 0 trong 3,54 giây. Với 42 tập tâm và 64 hạt giống cho từng biên 1, 10 và 100 mm, so được 8.019/8.064 cặp, không lật hướng trong các cặp đã nhận. Từ chối 45 lượt tại 100 mm. Đủ 18 cấu hình kệ synthetic không gần vuông cho cùng kết quả trên tám cách đặt trục, IoU dấu chân 0,86944–0,93894. Từ chối 18 cấu hình vuông hoặc gần vuông. Không có số đo sai số của tâm tại Site03 nên chỉ dùng làm phép thử độ nhạy. Các cặp có chung sàn và cùng ảnh gốc.

## M20 · 07:19 · Cảnh báo nguồn khi nhập bản đồ

Mốc 7f04516. Theo phép loại từng nguồn M08, dự đoán khóa trước M11b và quy ước importScene hiện có, thử tính đúng cùng danh sách vật cần rà soát ở phía JavaScript khi người dùng biết các nguồn điểm vắng. Phân biệt mã băm thông số cảm biến chuẩn hóa với mã băm hiệu chuẩn gốc. Đòi trùng danh sách trong 20/20 tổ hợp ba nguồn và từ chối bằng chứng bị đổi, khác bản, khác loại, khác nguồn hoặc sai hình học. Cờ mặc định tắt. Không dự đoán hàng hóa có tồn tại, không dùng để thay hình học hoặc loại quan sát. Đo trên cùng cảnh cũ bằng CPU, dưới một phút.

### M20 · 07:20 · Tích hợp cảnh báo nguồn

4/4 kiểm thử Node. Bản dựng Site03 nhập bằng importScene, so 20/20 tổ hợp với M11b và Python source_warnings.review cho đúng cả 227 lượt cảnh báo, không chênh lệch. Cờ tắt trả null, CLI chỉ ghi JSON ra stdout. Tệp M20-pins.json lưu riêng trong thư mục lô, không cấu hình cứng cảnh lên adapter. Chấp nhận công cụ quan sát tách biệt. Kiểm tra chéo có cùng bằng chứng nên không phải kiểm định trên cửa hàng độc lập.

### P01 · 07:21 · Chi phí hậu xử lý

Mã 0 sau 1.480,16 giây, đủ 257 dấu băm trước khi ghi verified.json. Đo 20 lượt cho từng nhánh T25 joint, T29 all_windows, context và 3 lượt cho T28 unanimous trên mỗi đầu vào. Tỷ số trung vị thời gian thực T28 / T29 all_windows lần lượt 166,8, 155,3, 155,8 và 170,1 trên A, C, legacy và Retail 1. Trên Retail 1, T29 all_windows P50 1,361 s, P95 1,571 s cho 4.089 khung so với T28 P50 231,412 s. T29 context 1,526 và 1,715 s. T25 joint 1,580 và 1,706 s. Bộ nhớ thường trú đỉnh toàn tiến trình 655,22 MiB. Không ước tính P95 từ ba lần. Kết quả chạy đồng thời các lô CPU khác, tính sau khi đã có nguồn, loại detector và đọc video. Không diễn giải như FPS hoặc độ trễ toàn tuyến.

## T35 · 07:23 · Khi hai đường nhập nhóm rồi tách lại

Mốc f209d25. T30 thấy khung 1.351–1.356 trên Retail 1 chỉ còn một nhóm, nhánh flow đã chuyển toàn bộ các điểm đó sang mã phụ trước lần đầu mã phụ xuất hiện. Khi hai nhóm tách ra có hai khóa khác nhau cùng camera. Một khóa lại đi qua nhóm duy nhất trong khoảng trống của đường phụ. Kiểm giả thuyết rằng có thể giữ đường chính khi chỉ có một điểm trong vùng tranh chấp, và cho đường phụ đi qua các khung chỉ có đúng một nhóm mang bằng chứng của cả hai. Giữ ngưỡng khoảng cách T15, giới hạn một giây, không cho mượn nguồn từ nhóm thứ ba. Thử độc lập biên ngắn và cạnh xa có hai nguồn đã vắng ở giữa, kiểm tác động nếu thêm bằng chứng đồng quan sát. So với cùng đối chứng T30, yêu cầu tăng IDTP, không tạo đổi mới hoặc thêm phân mảnh, không làm tăng thiếu hoặc thêm nhầm, kiểm cạnh chưa đủ thông tin. Từ chối nếu không có đường hợp lệ hoặc hai phương án hòa. Thí nghiệm CPU 2–4 phút, dữ liệu phát triển đã dùng để phân tích, không phải tập tổng quát hóa.

## M21 · 07:24 · Xử lý thay đổi tập camera trong bản dựng đã khóa

Mốc f209d25. Phản biện độc lập nêu phản ví dụ sàn 2 × 3, ba tâm có X bằng 0,70, 0,80 và 1,95, Y bằng 0,5. Bỏ tâm cuối thì trọng tâm qua trục giữa dù cả hai tập đều đạt M19 ở biên 0,1. M19 chỉ bảo toàn trên cùng tập. Thử cố định tham chiếu đầy đủ của đúng bản dựng, ánh xạ ngược chỉ số raster hiện có, từ chối khi thay cửa hàng, phiên bản, cảm biến hoặc tâm. Không điền điểm của góc vắng. Đề xuất chỉ áp dụng khi trích lại trên cùng sàn. So M19 chọn lại theo tập còn thấy với M19 dựa trên mọi tâm ban đầu, biên danh định 10 mm và 42 cấu hình. Kiểm với chuẩn độc lập về cách lập chỉ số của M18b. Phải trùng tất cả hộp với phương án giữ chỉ số gốc, không gán nhầm nguồn, báo số kệ còn lại và số lần khác trục. Là phép can thiệp synthetic, không chứng minh ổn định sau hiệu chỉnh lại. Dự kiến 1 phút CPU.

### M21 · 07:26 · Giữ nguyên hướng khi rút nguồn trên một bản dựng

3/3 kiểm thử, bao gồm phản ví dụ của người rà soát. Lệnh mã 0 sau 19,16 giây. Nếu chọn lại trục từ các góc còn lại, 5/42 cấu hình đổi hướng và khác kết quả trích. Khi ghim bộ tâm ban đầu, 42/42 lượt trích trên tập chỉ số đảo khớp đối chứng giữ thứ tự gốc. Trong đó chỉ 4 lượt còn đủ năm kệ, 38 lượt có từ một đến bốn kệ. Chấp nhận công cụ kiểm định cùng bản dựng, không dùng để lấp dữ liệu thiếu.

### T35 · 07:26 · Thu hẹp được nguyên nhân, chưa khắc phục ở cấp ID

15/15 kiểm thử, mã 0 trong 125,46 giây. Dấu dự đoán 75c5627a08bb5301e6dc86256692281e6bba60b3392c90361a4e1287bb7e1d59. Tái lập 24/24 bộ chỉ số chung T30. Retail 1 ID5 giữ nguyên 544 lần đổi và 16.050 IDTP. Nhánh Duel còn 544 thay vì 553 và tăng 234 IDTP nhưng tăng phân mảnh 90 → 91 và tăng số mã lẫn người. Bác bỏ. Dò đường trên dữ liệu không nhãn thấy mất mọi trạng thái ở 1.364. Hai khóa của nhóm phụ đã có ở 1.350 và trở lại ở 1.357 nhưng bước dịch giữa hai tâm nhóm 1.356 → 1.357 vượt chuẩn một khung.

## T36 · 07:27 · Khoảng thời gian của nguồn quay lại

Mốc 7cedfb7, giữ bộ dự đoán gốc T35 trong T35-code.zip. Dựa trên các cạnh xa và phép xử lý che khuất của T35, kiểm khả năng dùng đúng khoảng thời gian kể từ khi ít nhất hai khóa hiện diện cùng nhau thay vì tính vận tốc từ hai nhóm không còn chung khóa. Đường chính phải gồm các nhóm đơn độc suốt khoảng mất dấu của hai khóa, không có đứt khóa, không cắt sang nhóm thứ ba, tốc độ vẫn theo T15 trên đoạn dài tương ứng. Phần đường phụ chỉ nối khi khóa hiện diện trong nhóm chung và có neo độc lập. Lọc thử không dùng nhãn trên các đoạn được chọn sẵn ở T35. Nếu không có thêm đường hợp lệ thì dừng trước chấm. Nếu có, khóa dự đoán và kiểm T30, T35 như cũ với cùng cổng. Chạy CPU dưới ba phút.

## M22 · 07:30 · Độ sâu có kiểm tra chiếu ngược trên miền chung

Mốc 7cedfb7. M03–04 cho thấy thay K, E và tỷ lệ làm hỏng liên thông. Giữ các thông số đó, dùng cùng nguồn VGGT và mask cũ, không loại điểm. Mỗi lần giữ một góc làm đích chấm. Các góc còn lại chiếu ngược điểm cùng lớp trong một pixel, độ sâu tương đối dưới 1%. Lấy trung bình gồm chính điểm nguồn khi có tối thiểu một hoặc hai phiếu. Dùng lại raster bước 4 và ngưỡng 5% của view_consistency trên đúng bộ ba chung. Đối chứng phải trùng M04 trên miền đầy đủ. Cần tăng số khớp, giảm sai số trung vị, không tăng mâu thuẫn với khoảng trống và không làm bất kỳ góc đích nào mất khớp. Yêu cầu này nhằm hạn chế đánh giá sai lối đi, chưa chứng minh sai số thực. Khoảng một phút CPU, không dựng lại mạng.

### T36 · 07:30 · Đường được nối nhưng tăng phân mảnh

16/16 kiểm thử, sàng lọc T36-screen có ba nhánh Retail 1 thay đổi, cả ba đầu vào Retail 0 giữ nguyên. Dự đoán 31c2a3737e6c6471f8afbc6c3c960818c3a25bd31a64e7685df2090ba78bfb99. Chấm mã 0 sau 137,34 giây, trùng đủ 60 bộ số chung với T35. So với ID5 trên Retail 1, elapsed tăng Spatial IDF1 từ 56,8071% lên 61,5818%, IDTP 16.050 → 17.399, đổi liền 544 → 541, nhầm 223 → 123, thiếu 2.250 → 2.247. Nhưng phát sinh hai lần đổi trong lúc loại năm lần, tăng phân mảnh 89 → 90 và tăng chưa khớp 964 → 967. Năm trong mười cạnh thiếu tham chiếu. Với Duel còn 541 lần đổi nhưng cũng phát sinh hai lần đổi và tăng hai phân mảnh. Bác bỏ cả hai. Không cộng chênh lệch của T33 và T36 vì thay đổi khác vị trí trong pipeline.

### M22 · 07:31 · Hiệu quả thay đổi theo góc

4/4 kiểm thử, lô mã 0 sau 1,57 giây. Khớp toàn bộ chỉ số gốc M04 trước khi tính giao. Trên 106.553 bộ ba chung, khớp 78.476 → 78.478 ở cả hai cách. Nhánh một phiếu giảm số điểm mâu thuẫn với khoảng trống 5.197 → 5.193, sai lệch tương đối trung vị 1,20755% → 1,20405%. Tuy nhiên C5 mất ba khớp và C6 mất bảy. Hai phiếu không làm giảm trung vị và mất hai cặp khớp nhãn. Bác bỏ cả hai. Phạm vi vẫn là độ nhất quán nội bộ của cùng bản dựng.

## S10 · 07:33 · Độ nhạy theo cả pha bám lẫn vị trí

Mốc 07f20de. Trên chính các lô của S09, kiểm liệu quy tắc seen của T34 có giữ được tác dụng bảo vệ trước 96 can thiệp vào tọa độ. Cố định ba phương án ID5 gap, T33 context_union, T34 seen và 150 pha bám D03. Sử dụng đầu ra T33 đã niêm phong, phát dự đoán T34 chỉ từ ID và sự kiện, kiểm băm trước khi đọc nhãn. Không cầu viện điểm S09 để chọn lô. Sử dụng đủ sáu tổ hợp nhiễu cho từng hạt giống và một đối chứng không nhiễu. Chấm tất cả bốn đầu vào. Đối chứng không nhiễu phải tái lập D03-T34. Đếm riêng pha và lô tăng thiếu, nhầm, chưa khớp, giảm bám trọn và số mốc đúng. Muốn không tăng thiếu, không thêm nhầm hay giảm bám trọn, vẫn có thêm mốc đúng khi nhiễu. Thử tính song song theo các phần đã xong của S09, không sửa S09, không nhận lô dang dở. Đây là độ nhạy nội bộ, không có thêm nhãn. Dự toán 10–45 phút CPU.

### 07:35 · Phản biện T36

Kiểm độc lập [critTransfer](../../../.cache/overnight-20261222-1797880874870/critTransfer.md) xác nhận 140/140 tệp dự đoán và 60 bộ điểm chung. Lợi ích riêng trên ID5 khi so T36 elapsed với T35 flow chỉ là 11 IDTP và hai lần đổi. Một lần nối đổi 2.690 dòng, 2.636 ở đuôi sau mốc 1.393 tính cả mốc đó. Nhảy liền khung 0,363 m ở 1.357 trong khi giới hạn T35 là 0,283 m. Cạnh xa qua được khi áp dụng thời gian kể từ nguồn cũ. Đây là rủi ro chuyển động có thật, không dùng cho phân ca hay thời gian dừng. Nhánh T35 combined đã kiểm với giới hạn liền khung và không nhận nối.

## T37 · 07:38 · Đối chứng theo chuyển động quan sát được trên video

Mốc e189a0c. T36 phơi bày điểm yếu của bước nhảy tọa độ khi nguồn mất. Đổi câu hỏi sang khâu trước Duel. Liệu dịch hộp theo trung vị luồng quang học hai chiều có cải thiện ghép cặp cục bộ lúc bỏ qua tên khóa, đặc biệt khi giảm tần suất hay gián đoạn ngắn. Giữ nguyên điều kiện IoU ≥ 0,5 và cách đối thủ ≥ 0,1 của namespace_handoff. So cặp cùng khóa, IoU thô, IoU sau dịch với dự phòng giữ nguyên hộp khi không có bốn điểm đủ vững và giao hai bộ ghép. Giới hạn sai số quay ngược dưới 1 px. Đo liên tiếp và bước 3, 6 khung, lấy các mốc bội của từng bước từ đầu đoạn. Dùng các góc thật của Retail 0 và Retail 1 đã xác minh. Tách ba luồng của Retail 0 vì chung đoạn ảnh. Chỉ chấm sau khóa dự đoán, dùng phiếu IoU duy nhất ở cả hai khung. Đếm đúng, sai, chưa rõ, bỏ nối và khả năng nối qua thay khóa cục bộ. Yêu cầu tăng cặp đúng, không tăng sai hay thiếu bằng chứng ở từng đoạn. Không coi trùng phiếu là nhãn độc lập. Dự kiến 5–25 phút CPU. Lưu chỉ số hộp trong khung và số lượng điểm hỗ trợ trong cache, không xuất video hay đặc trưng.

### 07:41 · Cách ly mã thử nghiệm bị loại

Kiểm đủ tệp trong T36-code.zip và M22-code.zip cùng băm, kiểm không có trong Git hay danh sách đầu phiên, chuyển sáu tệp mới của riêng hai thử nghiệm sang rejected/T36 và rejected/M22 cùng thư mục bằng chứng. Bản T35 còn trong T35-code.zip. Không thay luồng chạy mặc định hoặc chỉnh mã sẵn có.

## V03 · 07:41 · Đối chiếu trực quan bằng số đo đã chốt

Mốc e189a0c. So hình chữ nhật cùng điểm Site03 M17 bằng bộ ghép M08. Vẽ riêng mức đổi mã, Spatial IDF1, bám trong 10 giây và biến động theo pha trên Retail 1. Không dùng pixel hoặc mã tham chiếu. Xác nhận đúng dấu băm, số hộp, lượng pha, giá trị và xem lại ảnh.

### V03 · 07:42 · Hình tổng hợp

Mã 0. Đã xem ba hình, kiểm tra liên kết số liệu với các tệp nguồn bằng SHA-256. Không phủ quỹ đạo giữa hai cửa hàng. Các cột số chỉ là kết quả trên tập phát triển. Xem [hình đối chiếu](Visualizations/README.md).

### T37 · 07:46 · Khác biệt giữa liên tiếp và cách quãng

4/4 kiểm thử, mã 0 sau 342,23 giây. Niêm phong a854db97c9773b2759c8bb44cec2f51ee716abe5886738247494ff7057fd4b77. Đã giải mã tại máy đủ sáu góc trên bốn luồng, A/C/legacy chung Retail 0. 46.458 lượt khung camera, 31.842 khung camera khác nhau. Với Retail 1 ở bước 1, Local ID cũ giữ đúng theo phiếu 52.826/52.854, sai 70 và chưa đủ bằng chứng 40.295 cặp. IoU thô 52.725 đúng, 43 sai và 39.896 chưa rõ. Sau dịch 52.724, 43, 39.915. Cả hai tìm được 6/28 cặp đúng khi Local ID thay đổi. Ở bước 6, IoU thô → dịch có 8.241 → 8.290 đúng, 19 → 17 sai, 6.330 → 6.375 chưa rõ và 179 → 130 bỏ nối. Với C và legacy, bước 6 tăng một cặp sai. Bác bỏ việc tự động đổi bộ ghép. Chỉ dùng bằng chứng chuyển động phục vụ phân tích nguồn. Không phải nhãn thực địa hay đánh giá Global ID.

## D12 · 07:46 · Khi Global ID đổi trong lúc nguồn vẫn liên tục

Mốc a99b38a. T37 thấy ít cặp có phiếu thay Local ID. Kiểm mỗi lần đổi Global ID trên sàn bằng phiếu hộp duy nhất và cặp quang học T37 ở cùng hai đầu. Phân biệt khóa chung đúng phiếu, khóa mới cùng góc đúng phiếu, chỉ có khóa chưa xác nhận, không có khóa chung và xung đột. Đếm hai mã đồng hiện, chu kỳ A → B → A trong một giây, mức tập trung vào các cặp lặp lại. Không suy hai điểm đồng hiện là hai khách thật. So Duel, ID5, ID5 gap, T33 và T34. Đòi tái lập chính xác tổng đổi từng nhánh trước khi kết luận. Không xuất mã tham chiếu. Dự kiến một phút CPU.

### D12 · 07:48 · Local ID và Global ID

7/7 kiểm thử. Mã 0 trong 24,22 giây, niêm phong e80a902369bfc43dee36cdab647efb115644e094780a495a8c1fed1e7b25b7aa. Khớp cả 20 tổng đổi đã khóa. Retail 1 Duel, trong 553 lần đổi liền, 436 có khóa chung, 382 có khóa giữ nguyên được phiếu của cùng tham chiếu xác nhận ở hai đầu và được cả hai phép ghép hộp T37 ủng hộ. Chỉ 32 lần hai nhóm không có góc trùng nhau. 274 lần có phiếu mâu thuẫn ở ít nhất một đầu, 236 chưa đủ phiếu và 43 đủ đồng thuận. 467 có hai mã cùng tồn tại tại một trong hai khung, 422 quay về mã trước trong một giây không qua mã thứ ba hoặc mất khớp, giao hai tập 366. Năm cặp mã đóng góp 274 lần đổi. Ở T33 còn 335/501 lần có khóa liên tục được hai phép ghép ủng hộ, 374 lần quay về mã cũ. Các nhóm chẩn đoán có thể giao nhau. Trên Retail 0, cùng khóa và đủ hai phép ghép là 62/111, 24/33, 13/23. Độ liên tục trên một nguồn không xác nhận đúng mọi nguồn trong nhóm.

## T38 · 07:49 · Kiểm tra dao động trên một đoạn nguyên vẹn

Mốc a99b38a. Từ D12, ReST và T37, thử đảo vai trò hai mã chỉ trong khoảng A → B → A tối đa một giây trên cùng khóa liên tục. Không bỏ hay thêm điểm, không thay nhóm, hộp, XY hoặc phần đuôi. Dùng bỏ phiếu đối ứng ở cả hai biên để kiểm cơ chế bật lại, kiểm thêm khi yêu cầu cả IoU và luồng quang học ủng hộ. Từ chối đoạn tranh chấp hoặc tăng lỗi bước dịch. Chấm trên ID5 gap theo bộ đo nguồn, đối chiếu chuẩn ghép cố định, yêu cầu tăng IDTP, giảm đổi, không tăng đổi theo khóa liên tục, không thêm đổi mới, không làm xấu mốc bám hoặc phân mảnh. Dự kiến 1–3 phút CPU. Khóa mọi dự đoán trước khi nạp nhãn.

### T38 · 07:51 · Khoảng qua lại có ích nhưng còn sai sau khoảng trống

4/4 kiểm thử, dự đoán d8606b595879ea9c937951b951ed99b35f7f5ce6a6343b526aa88afefbe5fd63, mã 0. Nhánh motion đổi 541 → 515 lần so ID5 gap trên Retail 1 nhưng tăng phân mảnh, nhầm và có hai đổi mới. Nhánh pure chặn mọi phiếu tiếp tục ở chủ cũ. Chín đoạn ngắn làm giảm 541 → 523, IDTP 16.051 → 16.059, thiếu 2.250 → 2.119, nhầm 223 → 219 và chưa khớp 964 → 960. Giữ nguyên tọa độ, tập nguồn và 89 phân mảnh. Đổi theo cùng khóa sau khoảng trống lại tăng 313 → 324. Retail 0 A bớt bảy đổi liền nhưng thêm một đổi sau trống. C và legacy không có tác động ở pure. Giữ đối chứng, chưa chấp nhận.

### S07 · 07:52 · Kiểm đủ 96 can thiệp

97/97 lô kể cả đối chứng, mã 0 sau 4.163,52 giây. So với cùng ID5 gap nhiễu, Retail 1 all_windows giảm 28–32 đổi, context giảm 36–40. Không thêm đổi mới, mất khớp hoặc tăng thiếu, IDTP không đổi. MAE tăng trong khoảng 0,035–0,238 và 0,039–0,288 mm. Cả hai còn thiếu phiếu ở 96/96 lô Retail 1 và 8/96 lô A. Ở A giảm một đến hai khung trùng, không giảm ở các đầu vào khác. Không nâng cấp.

## T39 · 07:52 · Bảo vệ cả hai đầu khóa sau khoảng vắng

Mốc c8facb2. Kiểm ảnh hưởng qua biên với cùng mô hình T38. Một mã cục bộ có thể rời vùng quan sát rồi trở lại và phiếu đầu tiên bị bẻ bởi can thiệp dù các cạnh liền kề nhất quán. Kiểm từng đoạn pure, chặn khi làm đứt dù chỉ một liên kết cũ qua khoảng vắng ở bất kỳ phía nào. Ba mức gồm chặn thay đổi bất lợi, thêm điều kiện hai mã không cùng xuất hiện ở biên và thêm yêu cầu nhiều nguồn liên tục. So lại T38 và ID5 gap. Điều kiện tăng IDTP, không thêm đổi sau khoảng trống, không thêm sai nguồn hay suy giảm hành trình. Dùng cùng bộ chấm và ảnh T37 đã khóa. Dự kiến dưới hai phút CPU.

### T39 và D03-T39 · 07:54 · Bảo vệ khoảng vắng làm mất lợi ích chính

6/6 kiểm thử và hai lệnh mã 0. Bản gap_guard chặn hết tăng đổi theo khóa sau trống. Retail 0 A còn 107 lần đổi nhưng IDTP 6.351 → 6.350. Retail 1 còn 535 lần đổi, 2.254 mốc thiếu, IDTP giữ nguyên. So ID5 gap trên 150 pha, pure của T38 thêm 2.443 mốc đúng và 18 lượt bám trọn, giảm 505 nhầm nhưng tăng thiếu ở 17 pha và tăng nhầm ở một pha. T39 gap_guard giảm 60 mốc đúng, tăng thiếu ở 76 pha. Loại cả hai, giữ mã kiểm chứng trong T38-code.zip và T39-code.zip, không thay đường chạy.

## T40 · 07:54 · Đổi lại từng nguồn trong khi hai nhóm vẫn tồn tại

Mốc c8facb2. Theo LMGP, ReST và kết quả D12, ưu tiên sửa lẫn nguồn thay vì hoán đổi cả nhãn. Khi khóa camera tách khỏi nhóm chính rồi quay lại trong một giây, có hai phía ủng hộ và có chuỗi khóa cục bộ liên tục, kiểm việc trả lại nguồn đó cho một nhóm vẫn tồn tại. Giữ nguồn neo trong cả nhóm gửi và nhận, không sửa XY, Global ID hoặc số điểm. Không trùng camera, không xóa điểm. Thử một hoặc hai neo nhận, thêm kiểm chứng luồng ảnh T37 và trường hợp hai khóa cùng camera đổi chỗ. Chấm bằng bộ ghép gốc, kiểm riêng số nhóm mâu thuẫn, cấp đúng người và khác người trên cặp camera, các lần đổi dọc nguồn và các cạnh giảm chất lượng. Phải bảo toàn hoàn toàn số đo vị trí và nhận dạng sàn, giảm mâu thuẫn và tách/gộp theo phiếu hộp, không tăng trường hợp trái phiếu hay bỏ qua. Đo trước khi xem xét phát lại Duel. Dự toán hai phút CPU.

## D13 · 07:59 · Phân biệt bằng chứng ảnh và hộp dự phòng

Mốc c8facb2. Theo phản biện reviewD12 và tài liệu OpenCV trong T37, chỉ tính phép dịch KLT được dùng khi chính hộp bên trái có ít nhất bốn điểm qua kiểm thuận nghịch. Đối chiếu từng ô D12, các nhóm đồng hiện có điểm còn lại khớp người khác, điểm chưa khớp hoặc không đồng hiện, và thống kê sau khi loại năm cặp nhiều lần nhất của từng nhánh. Báo riêng số trường hợp đủ phiếu tất cả nguồn và cùng quay lại, tách khỏi clearReturn của D12 có thể thiếu phiếu. Không thay dự đoán hay bộ chấm. Dự toán dưới một phút CPU. Bác bỏ thống kê nếu sai mẫu số, thiếu bằng chứng nguồn hoặc sai dấu băm.

### T40 · 08:00 · Bác bỏ hiệu chỉnh nguồn liên tục đơn thuần

6/6 kiểm thử, dự đoán cb3506bd20fa1d943593a4570d30cc0854c3eff64396ba64a4fabd364931a1a0 và chấm mã 0 sau 69,49 giây. Đối chứng là ID5 gap dù nhật ký bộ chấm dùng bí danh duel. Trên Retail 1, flow_double giảm 1.174 → 1.115 lần đổi trên cặp hộp, 4.146 → 4.114 cặp tách và 1.535 → 1.525 cặp gộp. Tuy nhiên có 32 cặp tách mới và 23 cặp gộp mới. Trong 82 nguồn chuyển, 25 có phiếu cùng tham chiếu với điểm đích, 18 trái và 39 chưa rõ. Nhóm mâu thuẫn giảm 1.088 → 1.086. Đổi hai chiều riêng chỉ chuyển 4 nguồn với 3 chưa rõ. Không thay ID hoặc tọa độ nên vẫn 541 lần đổi trên sàn. Cờ switches của bộ chấm luôn bật khi không giảm, giữ nguyên để tách kết quả chẩn đoán và điều kiện triển khai. Phản biện cảnh báo phiếu both có thể dùng hộp dự phòng. Không dùng T40 làm đầu vào ghép ID. Kiểm mã sao lưu trước khi tách riêng T40-code.zip.

### D13 · 08:00 · Nguồn chưa khớp trong cặp mã chiếm phần lớn

3/3 kiểm thử, mã 0, SHA-256 940f581879df57fefe8630b407186095f39c5d472d47922ae3eaf6bae2267903. Đối chiếu toàn bộ D12 trên 20 tổ hợp. Trên 553 lần đổi Duel Retail 1, vẫn có 382 lần ít nhất một khóa có từ bốn điểm KLT và cùng kết quả ghép IoU. Cả hai phép dùng chung ảnh và hộp. Chỉ 19 lần vừa có bằng chứng này, vừa quay lại trong một giây, vừa đồng thuận đủ nguồn. Có 55 lần mã cạnh tranh khớp người khác ở ít nhất một đầu, 412 lần chỉ có mã cạnh tranh chưa khớp, 86 lần không có mã cạnh tranh. Trong 412 lần, 330 quay lại sớm. Sau loại năm cặp lặp nhiều nhất còn 279 lần, phân bố ba nhóm là 50, 166 và 63. Khi hòa tần suất, lấy theo thứ tự cặp mã trong phiên. Nhánh T33 giảm riêng nhóm chưa khớp từ 411 xuống 371 so ID5 gap. Chưa có căn cứ coi mọi điểm dư là cùng người.

## T41 · 08:01 · Giảm nhiễu vị trí khi tách hoặc nhập nhóm

Mốc caf0331, nguồn StrongSORT, OC-SORT và kết quả D13. Giả thuyết khi điểm có nhiều nguồn đổi thành hai điểm rồi lại nhập, vị trí ước lượng của đường liên tục có thể trôi do thay đổi bộ góc. Dùng ID5 gap, giữ toàn bộ Global ID, điểm và danh sách nguồn, chỉ thử hiệu chỉnh XY của đường tồn tại hai phía. Không tạo điểm qua khoảng trống. So bộ lọc ba khung sẵn có với dây cung ngắn qua đoạn nguồn bị tách, làm trơn cục bộ quanh biên theo độ liên tục của khóa và trung bình hai phía. Giới hạn điều chỉnh 0,25 m theo bộ lọc G04 cũ. So MAE, P95, IDTP, các khớp mất và mới, sự kiện đổi theo cặp cố định và cặp sàn chấm lại. Loại nếu tăng mất khớp, thêm lần đổi mới, giảm độ bám hay IDTP. Không coi giảm đổi do tính lại phép ghép là cải thiện nhãn ID. Dự toán hai phút CPU.

### T41 · 08:04 · Tách mức cải thiện vị trí khỏi ID

4/4 kiểm thử, hai lệnh mã 0. Trên Retail 1, local giữ nguyên ID và nguồn, chỉ đổi XY của 6.731 điểm. Đổi theo ghép sàn từ 541 xuống 463, mất 103 khớp và thêm 133. Phát sinh 28 lần đổi mới, bỏ 106. Đổi ở cặp cố định vẫn là 541. MAE giảm 178,386 → 176,560 mm. Bộ lọc ngắn sẵn có còn 469 lần đổi, MAE 175,833 mm và mất 154 cặp. Chord còn 469, có 13 đổi mới. Local giảm số đổi ở A, C và legacy, nhưng mỗi đầu vào có 2–4 đổi mới. Không đủ điều kiện, giữ nguyên hệ thống.

## T42 · 08:04 · Bộ lọc vị trí có điều kiện từ quan sát ổn định

Mốc caf0331. T41 cho thấy XY thay đổi có thể khiến điểm được chấm sang người khác. Thử riêng mục tiêu hình học theo nguyên lý làm mượt cục bộ trong T41 và nguyên tắc tách xa ở T17. Chỉ xét đoạn có đủ quan sát hai phía trong 0,2 giây, ít nhất hai khóa liên tục trong toàn đoạn và bước di chuyển trong cổng 0,15 + 2/fps. Bỏ qua điểm gần nhóm khác trong hai bán kính ghép ở cả đầu vào và đầu ra. Phân biệt hai khóa bền, ba khóa bền, cùng tập nguồn tuyệt đối và ràng buộc quan sát điểm chân đồng thuận như T22. Không dùng nhãn khi dự đoán. Mục tiêu kỹ thuật riêng là MAE giảm, P95 không tăng trên tất cả đầu vào, mọi cặp khớp, mọi ID và chỉ số theo dõi không đổi. Nếu đạt chỉ xét lớp hiển thị vị trí ngoại tuyến, không sửa đầu vào Duel. Dự toán 2 phút CPU.

### T42 · 08:06 · Ba neo ổn định giảm sai số nhưng thay đổi một khớp

5 kiểm thử và lệnh chấm mã 0. Ba khóa bền có MAE thấp hơn 1,235/1,296/1,004/0,773 mm và P95 thấp hơn 1,669/3,145/1,895/0,254 mm trên A, C, legacy và Retail 1. Cùng ID và không mất khớp nhưng Retail 1 thêm một khớp. Không đạt yêu cầu giữ nguyên cặp ghép. Hai khóa có 21 cặp mất trên Retail 1. Bắt buộc cả điểm chân của ba nguồn khiến Retail 1 chỉ còn bốn hiệu chỉnh và MAE tăng 0,001 mm. Không đưa các phương án này vào lớp hiển thị.

## T43 · 08:06 · Phân biệt thay bộ góc và nhiễu tâm ngắn

Mốc caf0331. Giữ ba khóa xuyên qua bảy khung tại nhịp 15 Hz của T42. Một giả thiết là khi vừa đổi tập quan sát, trung bình điểm xen lẫn sai số của nhiều góc. Hai đối chứng độc lập dùng bộ nguồn không đổi hoặc bảo toàn mỗi camera có mặt. Giả thiết khác là chỉ phần đột biến tức thời đáng sửa. Dùng trung vị điểm giữa của ba cặp đối xứng thay cho trung bình, kiểm thêm điều kiện hai cặp gần và xa nhất cùng ủng hộ hướng dịch từ tâm. Phép lấy trung vị từng trục có thể nhạy với hướng bản đồ. Kiểm thêm medoid trên ba điểm bằng cách chọn điểm có tổng khoảng cách nhỏ nhất, nếu hòa lấy trung bình các điểm đồng hạng. Cùng giới hạn, phạm vi và điều kiện bác bỏ của T42. Chỉ đăng ký ứng viên nghiên cứu ngoại tuyến nếu có thể tái lập với toàn bộ khớp giữ nguyên. Nguồn T41, kháng ngoại lệ theo Huber trong sổ nghiên cứu. Chỉ đo trên dữ liệu phát triển. Dự toán hai phút.

## D14 · 08:07 · Cảnh báo hành trình dựa trên đổi chủ khóa camera

Mốc caf0331. Theo U2MOT, HOTA, D13 và phản biện reviewRisk. Tách liên kết cục bộ và độ tin cậy hành trình. Khi một khóa đi từ mã A sang B, gắn cảnh báo vào hai đầu có liên quan. Thử bốn mức gồm mọi chuyển, ít nhất hai khóa cùng chuyển, không còn khóa tiếp tục ở ít nhất một đầu, hoặc kèm cảnh báo khi cùng mã không còn khóa chung sau một khung. Không chỉnh sửa ID hoặc điểm. Kiểm đếm cặp có hướng duy nhất mỗi khung, đúng chuyển theo cùng tham chiếu, khác tham chiếu và chưa rõ. Tách cặp chưa chấm được khỏi độ chính xác trên cặp xác định. Tính độ phủ lần đổi liền, kiểm nhầm trong lượt bám 10 giây không chồng lấn pha 0, thời điểm cảnh báo trước, trùng hoặc sau lần đầu bám nhầm và số lượt cảnh báo không bám nhầm. Không giả định các lượt của cùng một phiên độc lập. Cùng bốn đầu vào và năm nhánh D13. Dự toán một phút CPU. Đạt công cụ khi đối chiếu tổng D13, D03 và có thể tái lập tách rời nhãn. Không đặt ngưỡng cảnh báo sản phẩm trên tập phát triển.

### T43 · 08:08 · Đạt điều kiện vị trí trên bản không nhiễu

6/6 kiểm thử, hai lệnh mã 0, trùng mọi số T42 ở nhánh ba khóa chung. Trong năm biến thể bổ sung, các cặp ghép đều không đổi ở bốn đầu vào. Medoid giảm MAE lần lượt 1,026, 1,138, 0,970, 0,667 mm. P95 giảm 1,669, 2,739, 2,206, 0,236 mm. Mọi trường khác ngoài sai số, trung vị, P95 và số điểm đã sửa trùng đối chứng. Chọn thử độ bền medoid vì dùng khoảng cách Euclid, không phụ thuộc cách đặt trục như trung vị từng chiều. Đây là mức cải thiện nhỏ trên điểm tham chiếu tái dựng.

## S11 · 08:08 · Mức ổn định của hiệu chỉnh medoid

Mốc caf0331, T43 và quy trình S03. Giữ 97 lô ID5 gap từ S09, gồm trường hợp không nhiễu. Cùng cặp dữ liệu, cùng phép ghép sàn 0,5 m của market_ai_score.Matches và xác minh mọi trường chung với S09, kiểm lại nhánh không nhiễu với T43. Xác định mất và thêm cặp trên từng khung, mức giảm MAE trên cặp ban đầu và P95 chấm lại. Dừng thăng cấp nếu có bất kỳ mất cặp, thay IDTP, số đổi hoặc sai số tăng. Chia bốn phần như S10, giới hạn 08:44. Mục tiêu đánh giá ngoại tuyến. Dự toán 10–20 phút CPU. Không diễn giải can thiệp synthetic như phiên độc lập.

### S09 · 08:09 · Phát hiện gộp hai khớp khi gây nhiễu

97/97 lô kể cả đối chứng, mã 0 sau 3.710,96 giây. T33 context_union giảm 36–40 lần đổi so ID5 gap cùng nhiễu ở Retail 1. Có 5/96 lô mất một khớp khi gộp hai khớp riêng. Mọi lô có thiếu phiếu ở cả bốn đầu vào. Giảm số khung trùng ở tất cả đầu vào và các lô. Không đủ điều kiện do nguy cơ gộp sai. Nhánh context của T29 trong S07 tránh được mất cặp trong cùng các điều kiện.

### D14 · 08:11 · Cảnh báo nguồn không đủ để tự động sửa ID

5/5 kiểm thử. Niêm phong 88604c8187aa9ecb7886a16e94d183c6d713ff3d8cca9435aa758c54ecab38e6. Kiểm đủ số lần đổi, số lượt bám và mốc pha 0 trên 20 tổ hợp với bộ chấm gốc, mã 0. Duel Retail 1 có 1.689 cặp chuyển khóa, gộp các khung liền cùng chiều còn 1.634 đợt. Tại từng biên có 436 chuyển đúng vị trí đổi mã theo cùng tham chiếu, 613 cặp khác tham chiếu, 640 chưa xác định. Đòi hai khóa cùng chuyển còn 119, 29, 72. Trong 187 lượt đủ điều kiện có 163 lượt bắt đầu, 20 lượt bám nhầm ít nhất một mốc. Nhánh shared cảnh báo 125 lượt, trong 20 lượt bám nhầm có 14 cảnh báo trước, 3 đúng lúc, 1 sau và 2 bỏ sót. Có 107 lượt cảnh báo không có bám nhầm được xác nhận, trong đó 50 lượt bám trọn. Nhánh multiple cảnh báo 57 lượt, chỉ 6 trước và 1 đúng lúc. Dùng công cụ để ưu tiên rà soát lỗi trên tập phát triển, không tự chia lượt khách, suy tồn kho hay nội suy các mốc thiếu.

### S10 · 08:11 · Đủ bốn phần với 97 trường hợp

Mã 0 toàn bộ. Đã xác minh 4.656 dòng tóm tắt, 97 tổ hợp duy nhất gồm đối chứng, 150 pha mỗi phép thử. Trên Retail 1, mỗi lô nhiễu của T33 có pha tăng thiếu, tăng nhầm, tăng chưa khớp và giảm số mốc đúng, nhiều nhất tương ứng 80, 2, 15 và 6 pha. T34 seen không có pha tăng thiếu hoặc nhầm, nhưng cả 96 lô có pha giảm số mốc đúng và tăng chưa khớp, nhiều nhất 1 và 2 pha. Tổng chênh mốc đúng theo mọi pha là +248 đến +297 cho seen và +3.865 đến +4.883 cho context_union. Ba luồng Retail 0 không đổi các chỉ số bám này. Không nâng cấp.

## D15 · 08:12 · Kiểm từng ca gộp hai khớp của S09

Mốc 174a5d6. Năm ca mất khớp dưới nhiễu cực đại có thể là cùng một đoạn hoặc nhiều đoạn độc lập. Đối chiếu nguồn, chuyển động, phiếu hộp và nhãn sàn trên toàn bộ miền thử S09, tách độ nhạy ghép 0,5 m khỏi khả năng gộp sai hai người. Đo khoảng cách gần nhất đến người cạnh tranh ở cặp dễ tổn thương, khoảng cách giữa hai ước lượng và các điểm gần bên. Kiểm tổng số khớp mất và hai đầu gộp lại với bộ chấm cũ. Nếu chỉ xuất hiện trên một sự kiện, không dùng đặt ngưỡng xử lý theo khung hay camera. Dựa vào LMGP và kiểm tra bất định HOTA. Dự toán 2 phút CPU.

### D15 · 08:14 · Năm lô cùng một sự kiện

Một kiểm thử hai trường hợp synthetic đạt. Chấm 97 × 4 lượt mã 0, SHA-256 d8988f925224f79f1a64ad2039a5e0d378399a7c583f479271cd08a432534a4c. Năm lần gộp hai điểm đã ghép và mất một khớp đều tại Retail 1 khung 1702. Gồm chuyển nguồn đơn đến nhóm hai nguồn trong C3, C4, C6. Ba phiếu hộp tại mốc đó đủ và cùng tham chiếu theo quy tắc IoU. Ở bản gốc điểm đơn không ghép, cách tham chiếu cạnh tranh gần nhất 0,560 m. Dưới nhiễu 100 mm, khoảng cách còn 0,476–0,499 m. Số đo gộp theo phép chấm là thật, chưa đủ kết luận hai người bị gộp ở video. Giữ nguyên mọi cờ.

## D16 · 08:14 · Đối chiếu cặp mất ở T33 với nhãn hộp hai chiều

Mốc 174a5d6. Kiểm giả thuyết thay tọa độ làm một điểm dư khớp tham chiếu khác người được nguồn ủng hộ. Tách ba phép đo độc lập về mặt thao tác gồm phép ghép sàn chuẩn, nguồn trong mỗi nhóm có cùng tham chiếu với điểm được ghép, và phiếu IoU duy nhất bình chọn hai chiều ở cùng camera. Tham chiếu hộp và sàn phụ thuộc cùng dữ liệu tái dựng. Chỉ đọc dữ liệu sau khóa dự đoán, mục tiêu đo đầy đủ số đúng, sai, thiếu trên miền chung và tại mọi điểm thay đổi ở T33. Không sửa bộ chấm, không công bố số điều chỉnh thay thế. Đối chiếu số phiếu tại sự kiện D15 và trên cả 97 điều kiện, chỉ xuất số tổng theo camera. Dự toán hai phút CPU.

### D16 · 08:16 · Phiếu hai chiều và sai lệch khớp sàn

2/2 kiểm thử, chấm mã 0, SHA-256 ef86f563f0d08d959cfa27f079e5f3a8e472e9d3ffa2696fb044b720fb71c4b1. Dùng cùng điều kiện của audit.votes ở cả hai chiều trong từng camera. Ở 1702, C3 và C4 vẫn khớp tham chiếu do hộp ủng hộ ở cả 97 điều kiện. C6 chuyển từ chưa khớp sang đồng thuận 92 lần và từ trái phiếu sang đồng thuận 5 lần. Trên bản không nhiễu, 72.822 nguồn gồm 48.522 đồng thuận, 1.193 trái, 2.617 không ghép điểm sàn và 20.490 thiếu phiếu hai chiều. T33 đưa 25 trái và 25 chưa khớp về đồng thuận, không tăng trái, còn 54 nguồn thiếu phiếu trong miền tác động. Các lô nhiễu không thấy cạnh từ đồng thuận chuyển thành trái trên miền chấm được. Số người thực, đồng bộ và nguyên nhân nhận diện chưa được xác định độc lập. Giữ phép ghép gốc và trạng thái chặn.

### S08 · 08:17 · Đặt lại khóa cục bộ có nguồn làm chứng

Mã 0, 48/48 lô, 5.066,69 giây. Có 1.408 ca synthetic, 581 ca làm đổi chuỗi gốc. Kiểm cặp off và subset theo S02b. Witness khôi phục 242 chuỗi thay cho 230, ca có cờ bất lợi 95 so 96, thêm 149 so 151 lần đổi liền. Không có ánh xạ sang khóa cũ khác hoặc chưa kiểm tra trong mô phỏng. Cả hai phương án đều có 83 ca tái lập kèm cờ và trong đó 35 ca giảm IDTP so với đầu vào gặp sự cố. Không đưa vào vận hành. Dữ liệu giả lập biết trước tương ứng khóa.

### S11 · 08:17 · Hiệu chỉnh vị trí chưa đủ an toàn

3/3 kiểm thử và bốn lô đều mã 0. Xác nhận đủ 97 trường hợp, đối chứng khớp T43. Trên cả 384 tổ hợp nhiễu và luồng, medoid giảm MAE, giảm MAE trên cặp cũ, giảm P95. Trên Retail 1, MAE chấm lại giảm 0,540–2,949 mm, P95 giảm 0,021–0,998 mm. Tuy nhiên A, C, legacy, Retail 1 lần lượt có 4, 30, 23, 9 lô mất ít nhất một cặp. Retail 1 giảm một IDTP ở 8 lô. Không thay đổi số đổi liền ở bất cứ lô nào. Bác bỏ theo tiêu chí cặp gốc, tách mã T43 và S11 sang bộ bằng chứng đã sao lưu. Không đưa XY lọc vào quyết định gán ID.

## T44 · 08:17 · Phục hồi nhóm hai nguồn lẫn bằng các bộ ba đồng quan sát

Mốc 2e718d7. T20 và T33 dựa nhiều vào lịch sử Global ID. Kiểm giả thuyết có thể dùng liên kết giữa các Local ID để nhận ra nguồn lẫn trước khi hình thành lịch sử sai. Mỗi nguồn đơn của nhóm hai góc phải có hai khóa đồng hành của một nhóm nhận độc lập ở cả hai phía. Không dùng mã Global để lựa chọn đích. Yêu cầu cùng một góc chứa hai khóa khác nhau phân biệt hai nhóm, hai đích luôn khác nhau. Từ chối khi có cạnh tranh. Thử phép ghép trên cửa sổ 1 giây, 2 giây, với ưu thế cặp nguồn hoặc đồng thuận toàn bộ hai phía. Giữ các giới hạn hình học của T20. So ID5 gap và đối chứng T20 đã khóa, giữ phép chấm gốc. Không chấp nhận thêm đổi mới, mất khớp, tăng nhầm hoặc thiếu bám, mâu thuẫn hay bằng chứng thiếu. Thời lượng dự kiến dưới 2 phút CPU.

### T44 · 08:19 · Bác bỏ quyết định theo từng mốc

4/4 kiểm thử, chấm mã 0. Cả 75 mốc trên Retail 1 đều thuộc bốn mã nguồn, không tác động các đầu vào còn lại. Nhánh short giảm 541 → 457 đổi liền, 1.088 → 1.015 nhóm mâu thuẫn và 2.250 → 2.192 mốc thiếu. Mất 94 lần đổi cũ, phát sinh 10 lần đổi mới. Sáu chuyển trái và 144 chưa đủ phiếu. Nhánh immediate không sinh đổi mới, nhưng vẫn còn hai chuyển mâu thuẫn và thêm 5 mốc thiếu.

## T45 · 08:20 · Xử lý cả đoạn có cùng bộ nguồn

Mốc 534dc83. Theo Dong, ReST, LMGP. T44 hoạt động rời rạc và bỏ sót vùng giữa hai mốc khiến đường tiếp tục nhảy. Tạo đoạn cực đại trong đó mọi nguồn của hai nhóm neo và nhóm thứ ba giữ nguyên các quan hệ theo camera, không phụ thuộc Global ID. Cả hai đầu phải khớp tam giác có đủ khóa của từng nhóm nhận, không có nguồn lẫn trong cùng góc và đủ bằng chứng liền hoặc rải trong một giây. Khi bỏ điều kiện đủ hai phía, tách thử nghiệm kiểm nhiều nguồn liên tục cùng đổi và quay về. Chỉ nhận giao dịch trọn đoạn, kiểm xung đột trước mọi điều chỉnh. Không mở rộng 0,82 m. Đo như T44, không gộp hai điểm riêng, không giảm IDTP, không thêm đổi hoặc thiếu bám. Tối đa ba phút CPU.

## V04 · 08:21 · Đồ thị kiểm tra camera, độ phủ và ca khớp nhạy

Mốc 534dc83. Từ số tổng T37 và D13–16 có dấu băm, vẽ so sánh theo camera, biên đổi và tình huống gộp hai khớp. Không dùng ảnh của khách hay tên tham chiếu. Kiểm mẫu số và nhãn nguồn trước khi xuất ảnh. Không điều chỉnh mô hình.

### T45 · 08:21 · Cải thiện số tổng nhưng sai ở biên

6/6 kiểm thử, mã 0, số liệu Retail 1. Nhánh one_side còn 415 đổi liền, 978 nhóm mâu thuẫn, 2.201 mốc thiếu, 921 chưa ghép. Bỏ 142 lần đổi cũ nhưng phát sinh 16 lần mới, 113 điểm đã ghép bị tách và còn 228 chuyển thiếu phiếu. Nhánh once còn 431 lần đổi, thêm 9 đổi mới. Nhánh majority hết đổi mới nhưng tăng thiếu 29 và còn 110 chuyển thiếu phiếu. Không chọn bất kỳ biến thể nào chỉ theo số tổng. Lưu T45-code.zip.

### V04 · 08:21 · Kiểm hình

Mã 0. Đã mở và kiểm hai hình tổng hợp ở figures-v04. Số bỏ nối giảm ở sáu góc khi bước sáu khung nhưng số cặp chưa xác định tăng. Đồ thị còn lại tách mẫu số 553 của Duel khỏi năm lô của một sự kiện T33.

## T46 · 08:22 · Bảo vệ hai biên của mọi đoạn đổi nguồn

Mốc 534dc83, dùng cơ sở T45 và nguyên tắc ràng buộc dài trong LMGP. Thay vì dựa vào từng mốc riêng của T45, tạo thành phần liên thông theo mã gốc và thời gian, xác nhận không còn khung có cùng mã ở ngay sát cả hai đầu. Thử thêm điều kiện đường nhận tồn tại suốt hai biên, hoặc bằng chứng hai phía sau khi gộp các đoạn con. Không được dùng nhóm khác vừa sửa làm bằng chứng. Mục tiêu giữ mức giảm số đổi trên cùng phép chấm, không tạo đổi mới và không làm thiếu bám tăng. Kiểm phụ trên đủ 150 pha nếu có tiến bộ. Cùng tiêu chí T45. Hai phút CPU.

### T46 · 08:23 · 407 đổi liền nhưng còn thiếu bám

8/8 kiểm thử, lệnh mã 0. Trên Retail 1, island và covered cùng giảm 541 → 407 lần đổi so với ID5 gap, 0 đổi mới và 0 mất khớp sàn. So Duel gốc giảm 146/553. Tách 95 nhóm đã khớp sang hai đích, giữ nguyên 16.051 IDTP. Nhóm mâu thuẫn giảm 1.088 → 995. Mốc thiếu tăng 2.250 → 2.294, chưa ghép giảm 964 → 914, MAE tăng 0,659 mm. Có 190 chuyển chưa đủ bằng chứng. Không thể suy là 134 lần sửa tên trên cùng nhóm. Retail 0 A giảm hai đổi và một phân mảnh, tăng một IDTP và một lượt bám trọn nhưng thiếu ba phiếu. C và legacy giữ nguyên. Bác bỏ vận hành, cần kiểm độ nhạy trước khi xem là cải thiện ghép nguồn.

## S12 · 08:23 · Kiểm biên và ứng dụng ngoài khung khởi động

Mốc 534dc83. Cố định nhánh covered của T46, đã kiểm thêm đường nhận ở hai phía so island. Chạy trên chính 97 bộ dữ liệu của S09. Mục tiêu xác minh độc lập mức giảm đổi, kiểm số lần đổi mới, IDTP ghép sàn, ghép nhầm với nguồn và chênh lệch bám ở đủ pha. Kiểm sự thay đổi khoảng cách làm hai nhóm nhận vượt điều kiện 0,5 m hay 0,82 m. Tách riêng các lần thêm hoặc mất cặp người và số nguồn đồng thuận hai chiều D16. Loại nếu mất người, phát sinh lỗi mới hoặc có pha tăng thiếu. Không thay giao thức. Xác nhận mọi lần chạy bằng dự đoán đã lưu và mã băm trước chấm. Dự toán 15 phút CPU, giới hạn 08:48.

## M23 · 08:25 · Khi dữ liệu từ cùng camera bị thưa

Mốc 534dc83. M21 ổn định hệ trục khi bỏ camera nhưng chưa chứng minh ổn định các hộp. So trích xuất ShopMap gốc và định hướng từ M21 trên cùng lần bỏ điểm của bản dựng Site03. Hai kiểu mất mẫu gồm các điểm riêng và khối mặt sàn rộng bốn ô raster theo từng nguồn. Giữ 90, 75, 50% theo xác suất, 32 hạt giống PCG64 từ 0 đến 31. Trong mỗi họ, ba mức dùng cùng dãy số và mặt nạ lồng nhau. Lần đối chứng không bỏ phải trùng trích xuất gốc và kết quả chuẩn hóa M17. Tách số kệ giữ được, kệ mới, IoU hợp kệ so với chính đối chứng mỗi phương pháp và so với cùng gốc. Hộp cùng loại ghép một đối một ở IoU 0,5 theo M08. Thử độ bền nội tại, không suy độ chính xác hay hết hàng. Chỉ ưu tiên chuẩn hóa trục cho độ bền khi không làm mất thêm kệ hoặc giảm IoU so với gốc ở mọi họ. Dự toán dưới 8 phút CPU.

### M23 và M23b · 08:26 · Tách hai cách chọn hướng

M23 dừng mã 1 trước can thiệp vì M17 dùng thứ tự tên trong khi M21 dùng trọng tâm và biên 1 cm. Bản không nhiễu có 23 so 21 vật. Đã xác minh mã và bản chụp. M23b bổ sung riêng nhánh tên camera để so nguyên bản 23 vật với M17. Chạy nhánh trọng tâm với đối chứng 21 vật, 5 kệ của M21 và so mọi hộp qua đường trích riêng của M18b. Không bỏ phép kiểm cũ hoặc thay số đối chứng. Còn lại cùng giao thức M23.

### D03-T46 · 08:24 · Cải thiện tổng, chưa đồng đều

SHA-256 9f72343f226671046372ad689a95bf298e312da8cec9c94c4f025ab4ad304ae9. Nhánh covered trên Retail 1 ở 150 pha có thêm 13.953 mốc đúng, giảm 203 nhầm, 8.187 chưa ghép và 5.563 thiếu tính cộng. 13 pha giảm đúng, 1 pha tăng nhầm, 5 pha tăng chưa ghép, 81 pha tăng thiếu. Retail 0 A tăng 300 đúng và 151 lượt bám trọn. C và legacy giữ nguyên. Không coi các pha là mẫu độc lập.

## T47 · 08:28 · Bảo toàn chủ của bộ đôi nhiều góc qua lần thay vai trò

Mốc 534dc83. Phân tích không dùng nhãn cho thấy một trong bốn nhóm bị tách ở T46 từng là nhóm nhận ở đoạn trước. Hai khóa quan sát của một người có thể đi cùng nhau qua nhiều giây nhưng nhận hai Global ID khác nhau, trong khi tên cũ dần chuyển sang nhóm lẫn. Thử theo ý tưởng liên kết đoạn dài của LMGP và cạnh xa của Lifted Disjoint Paths. Dùng hai nguồn khác camera cho cạnh nối, bắt buộc khớp ở hai đầu liên tiếp, tốc độ trong cổng 0,15 + 2/fps, không nhập điểm. Chỉ thử thời điểm có quan hệ đổi vai từ nhận sang cho, hoặc nguồn đôi đổi chủ rồi giữ bên mới, kiểm thời lượng hai phía. Giữ một đối một qua phép đổi tên toàn đuôi chỉ ở giao dịch duy nhất, kiểm các cạnh tại biên và độ lan truyền. So T46 covered và ID5 gap, tách tác động của sửa tên với cùng nhóm đã khóa. Loại nếu mất IDTP, có bất kỳ đổi mới, thêm phân mảnh, giảm bám, thêm cạnh chưa đủ bằng chứng. Chi phí 2 phút CPU.

### M23b · 08:32 · Thiếu theo khối ảnh hưởng lớn hơn thiếu rải rác

3/3 kiểm thử, lệnh mã 0. SHA-256 17ea61ca9f0120cbff6202be22eaf8f5d65aba4adf6db1a87b4f217d2de3645f. Đủ 192 điều kiện. Ở mức giữ kỳ vọng 50% theo điểm, bản gốc và hướng trọng tâm giữ 141/160 lượt kệ, thêm 27, IoU hợp trung bình 0,7966. Theo khối còn 82/160, thêm 48, IoU 0,6404. Hướng theo tên giữ 159 và 87 nhưng thêm 36 và 57, IoU theo đối chứng riêng giảm còn 0,7430 và 0,6384. So cùng gốc còn 0,7379 và 0,6358. Không chọn hướng theo tên để khắc phục mất mẫu. Nên ưu tiên thu lại góc che khuất theo vùng.

### T47 · 08:33 · Khóa kiểm tra

Đọc duy nhất cấu trúc nhóm dự đoán để kiểm thời lượng nguồn trước khi chấm. Thử 0,25 s, 0,5 s và 1 s theo hai phía, tối thiểu hai lần nhận trước và hai lần cho sau, không có mã đối diện ngay sát biên. Chỉ can thiệp khi cùng phiên có đúng một biên đủ điều kiện. Thử trên tập phát triển đã xem. Không dùng các điểm này làm bằng chứng tổng quát hóa.

### B02 và T47 · 08:35

B02 mã 0 trong 105,86 giây. Cùng dấu SHA-256 trên B00, B01 và B02. T47 đạt 4/4 kiểm thử synthetic, lệnh mã 0, ZIP 089cad497936affc80ac3cfac45a99be9dc0da045f2e213b908bf53a773a3074. Đối chứng covered từ T46, bản 0,25 và 0,5 giây đều có đúng một cạnh chuyển vai trên Retail 1. Đổi liền 407 → 406, sau trống giữ 64, IDTP giữ 16.051, thiếu 2.294 → 2.183, đúng 21.019 → 21.126. Phải đổi tên 584 quan sát, chưa ghép 914 → 918, đổi nguồn sau trống 313 → 314. Một giây không tác động. Retail 0 không đổi. Loại T47. Không thay bộ chấm.

## T48 · 08:35 · Giữ trọn đoạn khi lọc bảo vệ

Rà soát độc lập critic46. Trên ca synthetic đổi tên nhóm cho ở khung thứ hai, khung sau đó còn chủ mới nên bộ lọc T46 nhận khung thứ nhất và bỏ khung thứ hai. Đã tái hiện đúng [4] thay vì []. Sửa tính toàn vẹn một quyết định đã được lập theo đoạn. Loại cả kế hoạch thiếu một mốc, lặp kiểm lại bảo vệ chủ đến khi không còn thay đổi. Cùng nguyên lý nhất quán theo đoạn T46. Mục tiêu loại hoàn toàn ca cắt dở, không thay dự đoán nếu dữ liệu không gặp lỗi. Giữ đối chứng T46 và toàn bộ S12. Dự toán 3 phút CPU. Không kết luận về chất lượng nhận dạng từ sửa lỗi này.

### D03-T47 và S12 · 08:35

D03-T47 mã 0. So covered, nhánh nửa giây giảm thiếu ở 146 pha và thêm 10.338 mốc đúng, nhưng 69 pha tăng chưa ghép, tổng thêm 318. Không có thêm pha bám trọn. Bản thử tách riêng trong rejected/T47, đã kiểm ZIP.

S12 hoàn tất 25 + 24 + 24 + 24 điều kiện mã 0. Đối chứng khớp T46. So ID5 gap ở từng lô, trên 96 điều kiện thay đổi 25, 50 hoặc 100 mm, Retail 1 giảm 118–134 đổi liền, không phát sinh đổi mới, không mất người được ghép sàn và IDTP giữ nguyên. Cả 96 lô tăng thiếu ở pha đầu từ 28 đến 44 mốc. 81–94 pha tăng thiếu, 8–16 pha giảm đúng và 90 lô có một pha tăng nhầm. Retail 0 A giảm 0–4 đổi, 88 lô tăng IDTP, C và legacy không đổi. Không gộp các ca nhiễu thành phiên độc lập. Giữ mã ngoại tuyến để chẩn đoán và tái lập, mặc định tắt, không đưa vào Champion.

## M24 · 08:39 · Chọn hộp đại diện giữa các hướng lưới

Mốc b480940. Dùng đám mây Site03 và 192 mặt nạ M23b. Mỗi hộp kệ gốc được ghép một đối một với kệ cùng loại sau ba phép quay theo M12. Khi có ít nhất ba kết quả tính cả gốc, chọn hình chữ nhật quan sát được có tổng khoảng cách L1 đến các hình còn lại thấp nhất, ưu tiên gốc nếu hòa. Không thêm hoặc loại kệ. Kiểm tác dụng riêng so với kệ đủ điểm ban đầu, không dùng đối chứng để chọn hộp. Yêu cầu giữ số khớp và không tăng kệ dư, IoU hợp tăng ở cả sáu nhóm, giữ mọi khớp ở ca gốc và không đổi tập vật ngoài kệ. Loại nếu một nhóm suy giảm. Dự toán 3 phút CPU. Nguồn WBF và M12, M23b. Không thay bản dựng.

### T48 và D17 · 08:39

11/11 kiểm thử đoạn và S12, 2/2 kiểm tái lập. Mã thoát 0. Ca lỗi hai khung bị cắt dở đã bị từ chối toàn đoạn. Trên 4 đầu vào không nhiễu, cả 36 dự đoán và 4 log cùng nội dung T46, toàn bộ metrics giống nhau. D17 dùng đúng dự đoán S09 và các dấu S12 để phát lại, 0/388 tệp có khung khác. Sửa lỗi triển khai có bằng chứng, chưa tăng chất lượng trên mẫu thật. Phiên bản trước ở b480940, phiên bản mới chỉ phục vụ nghiên cứu.

### M24 · 08:41 · Bác bỏ chọn hộp đại diện

3/3 kiểm thử, 192 điều kiện, mã 0. Dấu d06cceb4caff07609370101449129ed9fe27bc55f66a106f6d9ef78ab7114f44. Đối chứng đủ điểm giữ cả 5 kệ. Năm nhóm giảm IoU từ 0,00065 tới 0,00436. Riêng mất theo khối 50% tăng số giữ từ 82 lên 83 trên 160 và IoU 0,64036 → 0,64155. Không đạt điều kiện. Tách mã thử nghiệm sau khi kiểm sao lưu.

## T49 · 08:41 · Tối ưu các biên đồng thời và giữ liên kết xa

Mốc b480940 và dự đoán T48 đã khóa. T47 có một cạnh tăng đổi theo cùng nguồn sau trống. Dùng lại nguyên lý Lifted Disjoint Paths và LMGP, giải chính xác trên từng cặp cạnh tranh từ T48 bằng cách xét đồng thời các lựa chọn đổi tên hoặc giữ nguyên tại mọi biên có ít nhất hai khóa chung, không đồng hiện, cự ly trong 0,15 + 2/fps. Không ghép hay tách điểm. Chỉ chọn bộ biên tăng liên tục theo nguồn, giữ mọi liên kết qua trống đang có cùng chủ khi bật bảo vệ. Giới hạn tối đa 16 biên mỗi cặp để chặn bùng nổ tổ hợp. Không dùng hai cặp trùng mã. Đối chứng ID5 gap, không áp dụng tách nhóm. Đo thêm phương án yêu cầu số lần đổi chẵn để đóng đoạn. Loại nếu mất IDTP, tăng phân mảnh, thêm đổi mới, tăng thiếu, nhầm hoặc chưa ghép. Dự toán hai phút CPU.

### T49 · 08:43 · Không thể giữ cùng lúc hai loại liên kết

Mã nguồn sau commit 5fd5655. 4/4 kiểm thử, mã 0. Thử trực tiếp trên nhóm ID5 gap làm giảm đổi liền 541 → 530 và thiếu 2.250 → 2.224 ở Retail 1. Nhưng phân mảnh tăng 89 → 90, chưa ghép 964 → 966, đổi theo cùng nguồn sau trống 313 → 320, phải đổi tên 582 quan sát. Hai nhánh bảo vệ liên kết qua trống không can thiệp. Loại, tách bản chụp T49 khỏi cây đang chạy. Không có bằng chứng đổi tên đơn thuần xử lý được nguyên nhân trước Fusion.

## D18 · 08:44 · Độ tập trung của lợi ích T48

Mốc 5fd5655, dùng đúng cặp ghép và phép chấm D03. Kiểm trường hợp tổng số lần đổi giảm nhưng chỉ xảy ra trên một vài quỹ đạo tham chiếu. Đếm số quỹ đạo tham chiếu được lợi, thiệt và giữ nguyên, tỷ trọng lớn nhất, khối 10 giây có tiến bộ. Đo riêng chênh lệch thời gian bám ở từng lượt bắt đầu được trên cùng mốc và cùng tham chiếu. Báo cáo đồng thời các mốc giảm đúng, tăng nhầm, tăng thiếu. Giữ riêng từng đầu vào, không ghi khóa cá nhân. Chỉ chấp nhận tích hợp bộ chẩn đoán nếu tái lập tổng D03-T46 và T48, kiểm mất cặp tại mọi mốc. Không dùng kết quả để điều chỉnh ngưỡng. Dự toán hai phút CPU.

### D18 · 08:45 · Tác động tập trung

4/4 kiểm thử, lệnh mã 0. Dấu 63b8269a405de78a02ecf88d4bfd08769db676f0ae412d069b37a680da8d5c0f. Cả 134 lần giảm so với ID5 gap ở Retail 1 thuộc một trong bảy quỹ đạo tham chiếu có khớp, trong 9/28 đoạn 10 giây tính cả đoạn cuối. Sáu quỹ đạo còn lại không đổi số lần đổi liền. Chênh lệch bám trong 23.651 cửa sổ chung, 948 tăng đúng, 338 giảm đúng, 341 tăng thiếu, 95 giảm thiếu, một tăng nhầm và 13 giảm nhầm. Các cửa sổ chồng thời gian. Retail 0 A chỉ một quỹ đạo giảm hai lần đổi. Thiếu lợi ích rộng để công bố tổng quát.

## D19 · 08:45 · Kiểm độ tập trung bằng tất cả dự đoán S12

Mốc 5fd5655. Câu hỏi còn lại là các ca nhiễu S12 có làm hiệu quả giảm đổi xuất hiện ở các quỹ đạo khác hay không. Dùng 97 bộ dự đoán đã khóa, ghép lại theo đúng bộ chấm, đối chiếu mỗi mẫu với S12 và báo cáo tập hợp tham chiếu được lợi trong từng phiên. Đếm đúng các lần đổi bị loại và thêm mới, không lưu mã định danh hoặc đối chiếu giữa hai phiên. Kỳ vọng độ tập trung cao nếu cải thiện gắn với một kiểu dao động. Dừng khi lệch bộ chấm hoặc tới 08:54, dự toán 4 phút CPU.

### D19 · 08:48 · Cùng quỹ đạo giữa các điều kiện

2/2 kiểm thử, lệnh mã 0. Retail 1 chỉ một quỹ đạo tham chiếu có lần đổi được giảm trong hợp của tất cả 97 điều kiện, gồm cả dữ liệu gốc. Cả 96 lô nhiễu có 12.750 lần giảm cộng lặp. Retail 0 A có hai quỹ đạo được lợi trong hợp 97 lô, 12 lô giảm trên nhiều quỹ đạo. C và legacy không đổi. Không xuất khóa cá nhân. Bằng chứng chỉ cho độ ổn định theo nhiễu trên hai đoạn.

### Bảo toàn ID6 và T48b · 08:49

Ba tệp ID6 chưa vào Git có chỉnh sửa T03. Xác minh toàn bộ byte trùng bản chụp T03-final trước khi tách phần nghiên cứu sang segment_boundary, g04_segment_boundary và g04_segment_boundary_score. Các tệp gốc đã trở về đúng byte đầu phiên, 19/19 mục so với checkpoint. Các kiểm thử ID6 chỉ đổi đường nhập sang mã nghiên cứu. 37/37 đạt. T48b kiểm lại đầu ra sau khi đổi tệp chứa hàm _ledger, thân hàm giống nhau.

## T50 và D20 · 08:49 · Tách bằng chứng khỏi điểm vừa sửa

Mốc 5fd5655. Rà soát qaClose chỉ ra T48 kiểm nhóm cho bị xóa nhưng có thể dùng nhóm nhận cũng vừa sửa tại mốc hỗ trợ. Đã tái hiện đúng cặp khung 4 và 5 synthetic, trong đó 4 dùng 5 làm bằng chứng. Chặn dùng lại bất kỳ điểm đã tham gia kế hoạch chỉnh nào ở các mốc hỗ trợ, bảo toàn nguyên đoạn. Mục tiêu loại khung 4, giữ 5, xác minh tác động trước khi chấp nhận. Đối chiếu T48 rồi so toàn bộ 388 tệp S12. Bộ chấm giữ nguyên, dự toán 4 phút CPU. Rà soát đồng thời yêu cầu kiểm số khung thay đổi là số nguyên không âm và tách thời điểm HEAD với dấu mã nguồn chạy.

### T48b, T50, D20 · 08:53 · Xác nhận sửa lỗi và giới hạn kết quả

T48b trùng toàn bộ dự đoán, log và kết quả chấm T48 sau khi tách ID6. T50 đã tái hiện lỗi trong QA-t50-before với mã 1, cặp [4,5] trong khi chỉ khung 5 được dùng bằng chứng độc lập. Sau sửa đạt 12/12 kiểm thử, mã 0. Mã dự đoán và phát lại trong ZIP 859ebd86a668b73e39f908c3928800faed58343e429c3c9915302036a47681aa. Niêm phong T50 b6567c995901f5edabc093de3e7b65ebbe4969960b527b6fe5fdb4d3b512d16d, bộ chấm 479df8764897480a93fc19180d55edfe8278cc44e04d5896c6162a1ed2f9c2b0. T50 giống T48 và T46 ở toàn bộ dự đoán, log, số đo bốn đầu vào gốc. D20 mã 0, SHA-256 86feaf22f25adb183913e8a7944140cb3ddf226916c60591f65147279414f3b1. Cả 388 dự đoán có 0 khung thay đổi. Chỉ nhận sửa lỗi trong mã nghiên cứu. Không thay Champion.

### Hồi quy trước bàn giao

QA-regression-final đạt 803 kiểm thử, QA-node-close 38, QA-shopmap-close 80, QA-evidence-final 20. Mã thoát 0 cho cả bốn. Các bộ chạy trên CPU và các môi trường ghi trong báo cáo gốc. Bộ xuất từ chối số đếm âm, phân số, boolean và giá trị rỗng của D17, D20. Thêm dấu SHA-256 tệp chạy riêng cho D17–D20 và bản chụp ZIP khi có. HEAD theo thời điểm vẫn chỉ là mốc lịch sử. Các kết quả đã được lưu ở thư mục đêm, không dùng dữ liệu khách cho báo cáo.

### Kiểm tra sau khi khóa chỉ mục · 08:56

Chỉ mục CSV chốt tại 953 ID, 34.920 dòng chi tiết. Mã 5b203f0, lặp lại T50 sau khi tách tệp ID6 và chốt mã. Cùng dữ liệu, cùng chính sách, nhịp 15 Hz và CPU một luồng. Lệnh Repeat-T50 ghi riêng vào audit/repeat-T50, mã 0. Dấu niêm phong mới 793ccaf3682c4af729a7999e456bdd367e297738f7dbbab13ba82150850d6f55. Khác thời gian tạo dấu. Check-repeat kiểm toàn bộ dự đoán, log, tham số và kết quả chấm sau khi xác minh dấu ở từng lượt. Trùng 36/36 dự đoán, 4/4 nhật ký và mọi chỉ số. Check-repeat-tests đạt 3/3 trên thay đổi thời gian, sửa số liệu và sửa tệp dự đoán. Lưu riêng ba lần kiểm xác minh này, không đếm thêm phương pháp.

### Kiểm hồ sơ · 08:58

Lần kiểm Check-handoff đầu trả 1 vì hai liên kết hợp lệ tới đúng thư mục bằng chứng. Bổ sung kiểm tra đường dẫn thư mục chính xác và dấu gạch cuối, Check-handoff-2 trả 0. Đủ 11 hình. Không thay bộ chấm thuật toán. Xuất lại Check-report-repeat và Check-index-repeat đều trả 0. Nội dung trùng từng byte bản chốt. Các tệp bằng chứng sau thời điểm chốt chỉ mục được ghi riêng tại đây.

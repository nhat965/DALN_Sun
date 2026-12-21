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

# Phase 2 · Nhật ký 22/12/2026

Nhánh research/smartstore-20261222, nhận từ 012d90c. Cấu hình CPU một luồng, dữ liệu thật và tham chiếu tái dựng của Retail. Mọi kết quả mới ở `.cache/phase2-20261222-1797905055088`. Không dùng final test. Giai đoạn sản phẩm giữ nguyên.

## A00 · Tiếp quản

Kiểm kê 230 tệp thay đổi, đọc chỉ mục và 34.920 dòng chi tiết, kiểm 11 ảnh. Kiểm lại 19 tệp checkpoint, 2.888 dòng Git, 108 liên kết, 953 mục. Chạy replay_research_control lần mới trước khi sửa, SHA-256 689f5bfc84c2baf073e94e2b0f87464f67897fefccbc628d8e23c64d9195f670 trùng B00–02. Core giữ nguyên.

## A01 · Ghi bằng chứng trước Fusion

Giả thuyết cần kiểm là tại một số lần đổi ID đã có nhiều phiếu hộp trái nhau ở bước gom nhóm theo khoảng cách, trước quyết định của Duel. Kiểm tra qua ranh giới detection, ByteTrack, phép chiếu, nhóm, bộ lọc hỗ trợ và ID. Không đồng nhất nhãn sàn với phiếu hộp. Dựa trên ByteTrack, LMGP và ReST đã đọc lại trong refs1.json. Chỉ nhận bộ ghi nếu tái lập từng hàng local, mọi nhóm và kết quả Duel khớp dấu đã có khi có đối chứng. Tách predict không nhãn và score sau khóa. Phát hiện nếu lệch nguồn, trùng camera, lệch thứ tự, sai phiên. Dùng Retail 0 C và 1 đã phát triển. Retail 3 chỉ kiểm lại trên phiên từng được dùng, không dùng để chọn tham số. Chỉ tiếp tục nếu cùng hiệu chuẩn đã khóa theo manifest từng phiên.

## A02 · Đối chiếu tác động và tính tổng quát

Kiểm trên cùng giao thức ghép sàn 0,5 m. Đếm số lần đổi ngay, sau trống, phân mảnh, IDTP, bám đúng, bám nhầm, thiếu và chưa ghép riêng từng quỹ đạo. Với từng camera đo mức hỗ trợ của hộp hai chiều theo D16 và sai khác điểm chiếu theo tham chiếu sàn. Truy vết đủ các trạng thái kể cả khi không xác định được người. Lặp lại số liệu T50 và ID5 gap trước mọi kết luận. Không xuất mã tham chiếu ra báo cáo. Chỉ số theo nguồn phụ thuộc khả năng ghép hộp, không coi là lỗi danh tính đã xác nhận.

### A01–02 · 09:12

Mã 0, đủ 9.847 khung mỗi camera trong ba phiên. Niêm phong 6b70d2210b33c45aa84a2623cbb0f9395860341fe11caf8bcb563410ad3e22ef. Chấm A02 e496b80a1c264e8df1b4eabc36d1f95096359ccc68e4e5c0489188e7dade4faa. Có 1.140 nhóm lẫn ở Retail 1 trước lọc, 1.079 nhóm qua lọc. 104 mốc bám nhầm của Duel chuyển thành thiếu ở ID5 gap. T50 chuyển thêm 44 mốc từ đúng sang thiếu và 50 từ chưa ghép sang đúng. Không mất khớp tham chiếu tại từng khung. Đây là thay đổi người đang bám khi giữ nguyên mã khởi đầu.

## C01 · 09:12 · Ràng buộc cạnh trước support

Theo LMGP và ReST, giả thuyết gom gần nhất có thể nhập hai nguồn cùng lúc được hai track khác nhau trong camera thứ ba ủng hộ. Xét cửa sổ 1 giây theo mỗi phía, chỉ mốc có đủ cả hai nguồn mới có quyền bỏ phiếu. Tối thiểu hai mốc và đa số 2/3, tương ứng tiêu chí đồng thuận G04. So nhánh gốc, chỉ quá khứ, hai phía và hai phía kèm chặn nếu thiếu một cặp neo thay thế gần. Giữ nguyên khoảng cách gốc 0,72 m, khôi phục đầy đủ nhóm trước MLP, tính lại logit, chấm nguyên Duel. Cấm nhãn trong dự đoán. Chấp nhận xét tiếp nếu giảm lẫn, giảm đổi ở nhiều quỹ đạo và không làm giảm IDTP, mất khớp, tăng phân mảnh, nhầm, thiếu hoặc thêm đổi mới. Chặn vận hành nếu chưa có phiên độc lập. Đo riêng thời gian hậu xử lý từ hộp chiếu, RSS tiến trình, không suy FPS camera. Thử CPU trên dữ liệu phát triển cố định, hồi cứu Retail 3 khóa cùng chính sách.

### C01b · Sửa đường phát lại trước khi chấm

Lượt C01 dừng với KeyError id trước dự đoán Duel. Bổ sung phát lại temporal từ các nhóm sau lọc, ghép tâm gốc và so với prior C từng khung khi tắt. Chỉ chấm nếu khớp toàn bộ SHA Duel và prior. Giữ nguyên giả thuyết, thuật toán và điều kiện C01.

## D01 và E01 · 09:17 · Kiểm kích thước và đường đi

D00 mở đầu bằng 10 kiểm thử Node đạt. E01 tái lập hai cảnh giả lập, buộc 236 quan sát, 59/60 khung có điểm, 4 dự đoán, lỗi cực đại dưới 0,1 m trên mô phỏng, theo qa_shopmap_mot.mjs. Đạt cả hai. D01 dựa trên căn chỉnh tỷ lệ COLMAP, OpenCV và bình phương tối thiểu Ceres. Giả thuyết hệ số đồng nhất có thể khôi phục tỷ lệ đã cài trong mô phỏng nhưng phải bộc lộ biến dạng hướng trên chiều kiểm tra riêng. Yêu cầu ít nhất hai đoạn độc lập mỗi tập, có hai hướng cách tối thiểu 30 độ, các mốc rời nhau. Khôi phục đúng hệ số mô phỏng trong 1e-9, chặn sai phiên bản và mốc dùng lại, chỉ cho rà soát khi sai số và biên bất định nằm trong dung sai đã khai trước. Site03 thật thiếu số đo phải trả trạng thái thiếu, cấm cấp quyền MTMC. Giữ nguyên bản đồ.

### C01b · Kết quả 09:18

Khớp cả ba đối chứng. Hai chiều giảm 42 đổi và 54 nhóm lẫn tại Retail 1 nhưng tạo 25 đổi liền mới, mất sáu khớp. Nhánh quá khứ mất 1.458 IDTP và tăng 22 nhầm. Bác bỏ cả ba. Trong 123 khung bị sửa hai chiều, chỉ 25 giữ nguyên số nhóm qua lọc và tập nguồn. Tại khung 54 hai nhóm thành một, khung 122 mất một nguồn qua lọc dù nhóm thô vẫn giữ nó. Điều này giải thích vì sao cấm một cạnh có thể tác động cả người khác.

## C02 · 09:19 · Kiểm tra thay đổi phân hoạch

Giả thuyết từ C01b và ReST là duy trì số nhóm và tất cả nguồn đã qua lọc có thể hạn chế đổi mới. Tái dùng cùng nhóm, logit C01b đã khóa. Ablation chỉ giữ số nhóm, giữ cả tập nguồn, rồi thêm điều kiện mọi cặp mới phải từng được thấy cùng nhau ở cả hai phía trong 1 giây. Chạy lại toàn bộ prior và Duel cho từng nhánh. So với off, cùng gate C01, bắt buộc không mất khớp hoặc phát sinh đổi mới. Không điều chỉnh ngưỡng bằng kết quả hồi cứu.

### C02 · Kết quả 09:21

Cùng số nhóm và tập nguồn, cải thiện trên ba đường Retail 1, xấu trên một. Loại do ba đổi liền mới, một đổi sau trống mới và một khớp mất. Tại Retail 0 C không giảm đổi. Phiếu hai phía chưa đủ ngăn hồi quy.

## C03 · Tách tác động chuyển nguồn và dịch tâm

Khi đổi phân hoạch, độ dời tới tâm mới gần nhất có thể tới 0,41 m. Giả thuyết làm sạch nguồn chỉ hữu ích nếu vẫn xác định được một đối một giữa các cụm và tâm mới phù hợp với quỹ đạo. Dùng cặp cực đại duy nhất theo số khóa chung ở cả hai chiều, từ chối nếu bất kỳ cặp nào mơ hồ. Trên các ứng viên confirmed, tách chuyển nguồn với tâm cố định (chỉ chứng minh cơ chế), chuyển tâm với nguồn cố định (đối chứng âm), cả hai và cả hai kèm kiểm tra chuyển động. Kiểm tra này yêu cầu một nguồn chung có mặt ngay hai phía trong nhóm được nối, tâm mới gần trung điểm của hai quan sát hơn hoặc bằng tâm cũ cho mọi nhóm thay đổi. Tái tính prior và Duel như C02. Tham khảo OC-SORT, ReST. Áp cùng gate C01, loại riêng các đối chứng không đồng nhất tâm và nguồn khỏi ứng cử vận hành.

## A03 · 09:22 · Kiểm từng bước chiếu và lỗi hành trình

Kiểm độc lập báo cáo của người rà soát về các mốc rơi khỏi miền. Đối chiếu thứ tự từ Camera.observe tới OcclusionCamera và View bằng các hàm gốc trên mỗi quan sát mất phép chiếu. Không ép biên, không dịch giờ. Phân lớp phải khớp hết A02. Tạo đoạn minh họa từ cửa sổ bám có đổi liền với nguồn lẫn, mất mã và có đủ mốc tham chiếu. Tạo mã quỹ đạo theo thứ tự trong phiên, không xuất nhãn người.

## C04 · 09:23 · Phục hồi ID giữa hai mốc chắc chắn

Mục tiêu kiểm trực tiếp trên T50 và Duel là sửa gán chéo đoạn ngắn nhưng giữ nguyên mọi điểm và số nhóm. Không đủ cặp đầu cuối rời nhau có hai khóa chung liên tiếp trong một giây trên hai đầu vào T50. Thử gán lại hai đường đang cùng hiện diện, theo ReST, LMGP và OC-SORT. Chỉ đảo đoạn dài tối đa một giây khi cả hai biên đều ủng hộ đảo cho cả hai người. Chi phí từng cặp theo độ dài bước, thêm lần lượt điều kiện số nguồn chung tăng rồi có ít nhất một nguồn liên tục trên cả đoạn theo mỗi hướng. Chặn các ca có nhiều cách chọn cùng khoảng, không đổi ID vĩnh viễn, cấm xuyên khoảng trống. So riêng với từng đầu vào, đòi giảm đổi trên nhiều quỹ đạo, không thêm đổi mới, không giảm IDTP hoặc bám đúng, không tăng thiếu, nhầm, phân mảnh. Việc hoán đổi giữ nguyên tập ID từng mốc nên không kỳ vọng điền thêm mã bị thiếu. Khi điểm neo thay đổi vẫn phải chấm đủ lượt theo dõi. So tốc độ bằng thời gian xử lý từ các hàng đã nạp. Không thay Champion.

### A03 và C03 · Kết quả 09:24

Đếm trực tiếp 3.923 lần miền thứ nhất loại và 62 lần miền Retail loại. Tất cả 4 mốc có phiếu nghiêm ngặt đều có góc khác giữ. Nhánh C03 motion giảm lần lượt 1, 4, 3 nhóm có phiếu lẫn nhưng không giảm đổi ở phiên nào. Chỉ nhận tác dụng chẩn đoán. Nhánh joint mất khớp. Không dùng nhánh đổi tâm hoặc nguồn riêng trong chạy thật.

### R02 · Xác minh lại sau phản biện

Bộ ghi gzip cũ chèn giờ tạo. Chuyển sang định dạng xác định và ghim thêm phụ thuộc. Tạo lô v2 mới, so nội dung giải nén từng dòng và SHA dự đoán với v1, chạy A01 hai lần. Chỉ nhận kết quả nếu trùng tuyệt đối. Giữ bộ chấm gốc, thêm thống kê cửa sổ khi còn nhãn, tính riêng thiếu nhãn. Chạy lại toàn bộ các nhánh, không lấy kết quả tốt hơn giữa hai lần. Cùng Quality Gate. D01b thử phản ví dụ sai số đo không đều từ review2, chỉ loại là bất nhất khi không có tỷ lệ khả thi.

### C04 · Observations

Không có hoán đổi trên cả năm cặp phiên và đầu vào, dù kiểm thử mô phỏng có kích hoạt. Bác bỏ giả thuyết hai đường cùng hiện diện thường xuyên đổi chỗ theo điều kiện này. Không nới ngưỡng.

## C05 · 09:26 · Nối đoạn ngắn có khoảng trống thật trong mã

T50 Retail 1 có 884 khoảng vắng 1–15 mốc giữa hai lần xuất hiện, 871 còn ít nhất một khóa camera chung. 37 đoạn có một mã tạm liên tục, mang nguồn chung, vắng cả hai mốc neo. Khác C04, đây là gán vào vị trí còn trống. Theo quan sát hai phía của OC-SORT và liên kết tracklet của LMGP, kiểm một khóa liên tục, hai khóa, rồi hai khóa kèm điều kiện mọi nguồn của mã tạm phải có ở một trong hai neo và không có nhiều quỹ đạo tranh chấp. Không thay vị trí, không thêm hộp, không cắt giữa một chuỗi mã, không dùng đoạn sửa làm neo. So với Duel và T50 đã khóa. Điều kiện là giảm đổi trên nhiều quỹ đạo, giảm thiếu, không phát sinh đổi, nhầm hoặc phân mảnh, không giảm IDTP, số mốc đúng hoặc tăng số ID gắn nhiều người. Chặn vận hành nếu không có phiên độc lập.

### C05 · Quan sát 09:29

Hai nguồn giảm 20 đổi liền T50 Retail 1 trên 5/7, bỏ đường lớn nhất còn 12. Không phát sinh đổi mới ở phiên này. Tuy nhiên Retail 0 tại hai neo 879–883, mã nhận có hai quan sát trước neo, còn mã tạm được dùng tới 932 lần trong phiên. Ba mốc đúng bị chuyển thành thiếu. Retail 3 hồi cứu còn hai đổi sau trống mới. Loại C05.

## C06 · Tính bền của chủ nguồn trước và sau đoạn

Giả thuyết neo mới hình thành chưa đủ để thu lại mã đã có lịch sử dài. Nối từ các đề xuất hai khóa đã khóa C05, thêm bằng chứng lịch sử cho từng khóa. Theo đồng thuận gốc G04 (ít nhất 0,4 giây và tỷ lệ 2/3), cửa sổ một giây như lịch sử ngắn G04. Ba mức gồm quá khứ, cả hai phía, cả hai phía và cấm xuất hiện mã tạm trong vùng đệm của hai neo. Ứng viên ưu tiên trước chấm là cả hai phía vì không ưu tiên hướng thời gian. Không thay T50. Giữ nguyên các tiêu chí C05, yêu cầu không làm xấu các phiên đối chiếu, so từng quỹ đạo và số đổi mới. Dựa theo ReST và OC-SORT, chỉ thực nghiệm ngoại tuyến.

### C06 · 09:31

Both còn 393 lần đổi trên T50 Retail 1, 3 đường cải thiện, 0 đường xấu hơn về đổi liền, giữ nguyên 2.294 thiếu. Bốn mốc đúng thành thiếu và bốn chiều ngược. Buffer giảm 1 thiếu, 6 đổi trên 2 đường, trong đó một mốc đúng thành thiếu. Không hạ tiêu chuẩn hoặc chọn lại ứng viên ưu tiên theo điểm. C06 không còn sửa sai đoạn của Retail 0 trong C05.

### D01b

Mô phỏng khôi phục đúng tỷ lệ 1,5, thay chiều giữ lại 0,2 m làm kiểm tra không đạt. Giao khoảng còn tồn tại khi hai phép đo có độ chính xác lệch nhau. Site03 trả MISSING_REFERENCE. Không đổi khung hoặc gán ID.

## S01 · 09:31 · Tái lập và kiểm lệch pha

Giả thuyết một đoạn sửa rất ngắn có thể đổi người được bám khi dịch mốc đầu của cửa sổ. Dùng tất cả 150 pha bắt đầu cửa sổ 10 giây có cùng dữ liệu, lấy phần còn tham chiếu, kiểm pha 0 với bộ chấm gốc. Chỉ nhận ứng viên bền nếu không có pha nào tăng nhầm, tăng thiếu hoặc giảm đúng, không thêm đổi sau trống và kết quả không tập trung một người. So T50, C05 hai khóa, C06 both và buffer trên hai nguồn phát triển. Không chọn thêm tham số. Xác nhận SHA đầu ra bằng phát lại trực tiếp từ hàng đã khóa, đo P50/P95 theo cả phiên trên CPU, RSS tiến trình. Kiểm tác động bỏ từng camera khỏi bằng chứng ở bước nối, giữ nguyên quan sát trước nối.

### S01 · Kết quả

Mọi hàng dự đoán đều tái lập trực tiếp. Trên Retail 1, both tăng thiếu 8 pha, tăng nhầm 2 pha. C05 tăng thiếu 145 pha Retail 0 C. Không nhận thay đổi vào Champion. Mẫu số pha chồng lấn, không coi là các phép đo độc lập.

## E02 · Kiểm từng đề xuất trước kết luận

Đối chiếu các đề xuất C05, C06 đã khóa với liên kết sàn từng khung. Đúng nếu hai đầu và toàn bộ bên trong có cùng một người ghép. Trái nếu có hai người khác nhau, chưa biết nếu thiếu khớp. Tách phiếu hộp nghiêm ngặt. Kiểm sự kiện phát sinh lại khi dùng đầu vào gốc. Chỉ báo độ chính xác có điều kiện khi có đối chiếu. Không suy tỷ lệ phục hồi trên mọi lần khuất.

### E02 · 09:34

7/7 đoạn both trên T50 Retail 1 nhất quán với ghép sàn. Khi xét thêm phiếu hộp thì 6 đoạn mâu thuẫn. Không suy ra đúng ID từ số lần đổi đã giảm.

## E03 · Định vị mâu thuẫn về trước Fusion

So từng khóa nằm trong các đoạn đã cố định với nhóm của cùng khung ở A01. Nếu hai phiếu trái nhau trong cùng nhóm trước lọc, xếp vào có bằng chứng lẫn trước khi gán. Nếu phiếu chuyển trên một token giữa hai mốc, báo riêng. Trường hợp chỉ lệch hộp với tham chiếu sàn vẫn cần giữ riêng. Không đổi đầu ra. So thêm các nhóm của C03 motion trong chính ba phiên để biết có sửa trúng vị trí mâu thuẫn hay không.

## E03 và kiểm tra cuối

Retail 1 T50 có sáu đoạn với nhóm lẫn trước lọc, chỉ một đoạn đổi phiếu theo cùng khóa ở các mốc đang so. C03 motion không sửa trúng sáu đoạn đó. E03 sha256 3e6352acd2996157e4a1419ef158a90cfc40fc2f2abd062d6cf39aec1d8b6939. Xem [phân tích gốc](ROOT_CAUSE_ANALYSIS.md). Đối chiếu các sửa đổi theo [QA](END_TO_END_VALIDATION.md). Chỉ nhận công cụ chẩn đoán và kiểm tra. Không thay Champion.

Mỗi lô mang mã giai đoạn, phiên, đầu vào và mode trong [bảng điểm](EXPERIMENT_RESULTS.csv). base_commit là HEAD khi chạy với các thay đổi nghiên cứu chưa commit. Phiên bản mã đã kiểm nằm ở `319e2eb`. Mốc thời gian trong CSV là giờ bắt đầu lô v2 tương ứng. Cấu hình nguồn và dấu băm từng tệp có trong seal của lô tại [thư mục chạy](../../../.cache/phase2-20261222-1797905055088/v2/). Đối chiếu giả thuyết ở trên với [nguồn](RESEARCH_LOG.md). C01 lỗi kỹ thuật được giữ log riêng. V1 vẫn ở thư mục cha, v2 là bản báo cáo. Có thể bỏ qua mọi script phase2 để quay về đường chạy cũ.

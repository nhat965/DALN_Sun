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

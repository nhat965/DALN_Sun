# Thử tách từng thành phần

A00 trùng SHA phiên trước, A01 phát lại đầy đủ rồi khóa trước chấm. Tất cả nhánh tắt C01–C06 trùng dự đoán đầu vào. C01–03 lấy Duel làm gốc. C04–06 so riêng trên Duel và T50. [Bảng đủ 83 dòng](EXPERIMENT_RESULTS.csv) và [từng quỹ đạo](PER_TRAJECTORY_RESULTS.csv). Hàng có cùng đầu vào giữ nguyên nhịp 15 Hz và phép ghép sàn 0,5 m. Không có học lại hoặc lấy mẫu ngẫu nhiên.

| Retail 1 | Đổi liền | IDTP | Nhóm lẫn | Nhầm | Thiếu | Đổi mới liền / sau trống |
|---|---:|---:|---:|---:|---:|---:|
| Duel | 553 | 14.858 | 1.079 | 327 | 2.145 | — |
| C01b quá khứ | 487 | 13.400 | 979 | 349 | 2.093 | 100 / 3 |
| C01b hai phía | 511 | 14.855 | 1.025 | 327 | 2.156 | 25 / 1 |
| C01b thêm neo | 511 | 14.855 | 1.025 | 327 | 2.156 | 25 / 1 |
| C02 cùng số nhóm | 546 | 14.859 | 1.060 | 324 | 2.145 | 5 / 1 |
| C02 cùng tập nguồn hoặc xác nhận hai phía | 544 | 14.859 | 1.070 | 323 | 2.145 | 3 / 1 |
| C03 chỉ nguồn | 551 | 14.859 | 1.071 | 327 | 2.143 | 1 / 0 |
| C03 chỉ tâm | 550 | 14.858 | 1.079 | 327 | 2.144 | 0 / 1 |
| C03 cả hai | 552 | 14.857 | 1.071 | 327 | 2.145 | 2 / 1 |
| C03 kiểm chuyển động | 553 | 14.858 | 1.075 | 327 | 2.145 | 0 / 0 |
| T50 | 407 | 16.051 | 986 | 223 | 2.294 | — |
| C04 ba biến thể | 407 | 16.051 | 986 | 223 | 2.294 | 0 / 0 |
| C05 một nguồn | 391 | 16.054 | 986 | 226 | 2.295 | 0 / 2 |
| C05 hai nguồn | 387 | 16.055 | 986 | 223 | 2.291 | 0 / 0 |
| C05 nguồn nằm trong hợp neo | 399 | 16.052 | 986 | 223 | 2.292 | 0 / 0 |
| C06 lịch sử trước hoặc hai phía | 393 | 16.054 | 986 | 223 | 2.294 | 0 / 0 |
| C06 thêm vùng đệm | 401 | 16.053 | 986 | 223 | 2.293 | 0 / 0 |

**C01–03.** Trong 123 khung sửa hai phía, chỉ 25 giữ tập nguồn và số nhóm sau lọc. Cấm cạnh có thể đẩy nguồn sang nhóm thứ ba. Khi giữ số nhóm và tập nguồn, mốc đổi mới giảm còn 3+1, vẫn mất một khớp. C03 gom theo cặp có cực đại nguồn chung duy nhất hai chiều. Nhánh chỉ tâm và chỉ nguồn là đối chứng cơ chế. Nhánh chuyển động giảm nhóm lẫn 200→199, 1.079→1.075, 1.439→1.436 ở ba phiên mà không giảm đổi. Không chữa sáu đoạn xung đột E03.

**C04–06.** C04 buộc hai ID cùng hiện diện và lợi ích tương hỗ ở hai biên, không kích hoạt trên năm đầu vào. C05 cần mã nhận đang vắng và mã tạm trọn đoạn, từ chối dùng chung neo. Hai khóa có ích ở Retail 1 nhưng làm mất 3 IDTP và thêm 3 thiếu tại Retail 0. Retail 3 tăng hai đổi sau trống. C06 yêu cầu chủ của từng khóa đạt 2/3 và ít nhất 6 mốc trên cửa sổ 15 mốc mỗi phía. C06 both giữ nguyên Retail 0. So với Duel ở Retail 3 còn 451 thay vì 453 lần đổi, thiếu đủ nhãn 3.425→3.424, nhầm đủ nhãn giữ 1.082. Chỉ một đường được lợi ở phiên hồi cứu.

**Không đạt tiêu chí.** C06 both trên T50 cải thiện P01, P06, P07 lần lượt 8, 4, 2 đổi. P01 lấy lại 4 mốc đúng, P06 mất 3, P07 mất 1. E02 chỉ có một đoạn nhất quán cả sàn và hộp. Bảng số liệu không thể hiện tỷ lệ phục hồi trên tất cả che khuất. [Độ nhạy và chi phí](PARETO_ANALYSIS.md).

# ADR IGA-001 • Phân hoạch quan sát và quyền từ chối

**Quyết định nghiên cứu** ngày 18/12/2026. Phạm vi là packages/iga, scripts/iga_*, tests/test_iga*, configs/research/iga-v1.json, báo cáo và output cục bộ. Không có đường gọi từ Core 1.0. Rollback bằng cách ngừng chạy script IGA. Không đổi cấu hình đang hoạt động hay đồng bộ output tạm sang BI. [Kết quả và cách chạy](IGA_V1.md).

## Thiết kế đã chạy

1. [Contracts](../../packages/iga/contracts.py) tạo khóa từ phiên, camera, epoch, frame, detection. Dùng phiên có namespace cửa hàng khi tích hợp. Observation bất biến, hộp XYXY pixel, t giây, XY mét và covariance m² đi đôi. Kiểm tra hữu hạn, session, UID và covariance. R = J Rpx Jᵀ + Rcal + Rtime. Chưa có ước lượng thực địa cho ba hạng nhiễu.
2. [Fragments](../../packages/iga/fragments.py) nhận hộp, không đọc Local ID. Trong khối, kiểm tra IoU hai chiều, chênh lệch đối thủ và chất lượng. Khi cạnh yếu sẽ cắt, giữ khả năng nối ở graph. Tính dịch chuyển chuẩn hóa theo chiều cao, log tỉ lệ kích thước, IoU và residual dùng vận tốc trung vị hai phía. Bỏ trọng số cue thiếu, phạt gap và chất lượng yếu. Có dùng điểm tương lai trong khối, đây là xử lý có độ trễ. Các ngưỡng là cấu hình phát triển. Chưa liệt kê mọi cách phân đoạn bên trong một cạnh đã giữ.
3. [Engine](../../packages/iga/engine.py) tạo DAG theo thời gian, chia thành phần theo cạnh và anchor cạnh tranh, kiểm tra cannot-link cả trong đoạn và với lịch sử. V1 giữ sáu điểm đáng tin gần nhất và tập UID của prefix. Cạnh ảnh tối đa 10 s chỉ để đánh giá, chưa chấp nhận nối trên 2 s. Sau cắt vẫn giữ đủ hàng bằng token tạm. Chỉ một camera, một epoch mỗi lần gọi. Token p1 chỉ có nghĩa bên trong lần chạy. Không ghép các lần chạy bằng tên token.
4. [Solver](../../packages/iga/solver.py) tối thiểu Σ C_h y_h + Σ λ_o u_o với Σ y_h chứa o + u_o = 1. Mỗi anchor tối đa một đường. Bỏ đường lặp UID hoặc chứa cặp cấm, áp dụng loại trừ từng cặp. Quy hoạch động trên bitmask, đổi số thực nhị phân sang số nguyên có cùng mẫu số. So vét cạn trên 60 bài nhỏ. Tối ưu trong tập ứng viên. Chi phí tăng theo hàm mũ, đặt cap 96 giả thuyết mỗi component ảnh. Khi hết giờ hoặc quá cap thì giữ unresolved. Với mỗi cạnh được chọn, cấm mọi giả thuyết chứa cạnh rồi giải lại. ΔC là mức chênh chi phí, chưa hiệu chỉnh thành xác suất. Đường đơn không chứng minh một lượt khách.
5. [Spatial](../../packages/iga/spatial.py) và [floor](../../packages/iga/floor.py) là nhánh kiểm thử riêng. Thiếu đồng bộ hoặc XY thì không chốt trên sàn. Nhóm gồm tối đa một nguồn mỗi camera, kiểm mọi cặp và tâm, giữ singleton và các phân hoạch beam. Dùng covariance intersection trọng số đều cho nguồn có thể tương quan. CV 4 chiều, Q = GGᵀ từ dt, Mahalanobis² seed 9,21, Cholesky/solve, cập nhật Joseph. Cạnh tranh giữa nhóm, birth và tiếp tục prefix trong cùng solver. Chỉ trả tọa độ quan sát. Chưa gắn dữ liệu thực đã xác minh overlap hay đường đi, ngưỡng tốc độ cứng chỉ phù hợp fixture. Chưa benchmark IGA MTMC thực.
6. [Ledger](../../packages/iga/ledger.py) lưu sự kiện và supersedes trong RAM, hỗ trợ trạng thái, watermark, khóa prefix, sửa phiên bản, rollback, thống kê dwell quan sát và khoảng chưa biết. Bỏ estimated, provisional, unresolved, zone xung đột. Chưa có entry/exit thì visit_count để trống. Engine ảnh ghi provisional rồi final hoặc unresolved trực tiếp trong khối. API cửa sổ trượt của ledger được thử riêng, chưa có lịch chạy tối ưu chồng lấn toàn luồng hay lưu trữ bền. Bản đồ nhiệt và POS chưa tích hợp.

## Đối chiếu nghiên cứu

[Phân tích graph](IC_NEXT_GRAPH.md) · [tracking](IC_NEXT_TRACK.md) · [memory](IC_NEXT_MEMORY.md) · [LMGP, Hybrid-SORT và MotionTrack](G04_LMGP_LOCAL_HYBRIDSORT_IC_MOTIONTRACK.md) · [khảo sát](MOT_9408_SMARTSTORE_REVIEW.md). Băm 14 toàn văn trích xuất và XML khảo sát trong inventory P0. Đã đối chiếu phương pháp và các tệp nguồn liên quan, chưa tái huấn luyện hoặc xác nhận benchmark gốc. Các SHA rút gọn là revision kiểm tra, không cấp quyền với trọng số.

| Nguồn trong §15 | Áp dụng hoặc lý do hoãn |
|---|---|
| [LMGP](https://arxiv.org/abs/2111.11892), nhmduy/LMGP ce70b80 | Dùng kiểm tra hình học để đề xuất cắt trước khi nối. Repo xem được README và minh họa, chưa có implementation để chạy. V1 không phải lifted multicut |
| [ReST](https://github.com/chengche6230/ReST/tree/b166d4d3f2e73390b7c8df634ccca39a6de62417) MIT | Không gian trước thời gian, giữ nhóm cạnh tranh. Graph học và kết quả dùng hộp GT không chuyển trực tiếp sang cache detector |
| [Hybrid-SORT](https://arxiv.org/abs/2308.00783), ymzis69/HybridSORT 396f8d3 MIT | Kích thước, hướng, confidence là tín hiệu yếu cùng view. V1 chưa port tracker |
| [OC-SORT](https://arxiv.org/abs/2203.14360), noahcao/OC_SORT 8462e7e MIT | Re-update khi xuất hiện lại để giảm drift. Điểm ảo chỉ là state. Để B3 |
| [MotionTrack](https://arxiv.org/abs/2303.10404) | Interaction và Refind cần trọng số và kiểm chứng miền mới. Chưa xác nhận repo thực thi chính thức |
| [StrongSORT](https://github.com/dyhBUPT/StrongSORT/tree/ee995076da5083e28d0da1f885297df62705ebd7) GPL-3.0 | AFLink có thể làm scorer không ngoại hình sau kiểm tra license. GSI không được tăng dwell |
| [Kim MHT](https://openaccess.thecvf.com/content_iccv_2015/papers/Kim_Multiple_Hypothesis_Tracking_ICCV_2015_paper.pdf) | Giữ nhiều đường cạnh tranh. Phân hoạch và phép cấm cạnh giải lại là thiết kế riêng |
| [Lifted Disjoint Paths](https://proceedings.mlr.press/v119/hornakova20a.html) | Quan hệ xa không thể được bảo đảm bằng gán một bước. Dùng cặp cấm xuyên đường. Chưa giải formulation lifted |
| [TrackletNet](https://arxiv.org/abs/1811.07258) | Cần huấn luyện lại khi bỏ appearance, không nạp trọng số khác feature |
| [Deep OC-SORT](https://github.com/GerardMaggiolino/Deep-OC-SORT/tree/6bb51d027b137233f5c520b6fcc4f2ae387a6ba9) MIT | Memory thích nghi theo chất lượng. Cache embedding và trọng số cần duyệt riêng. Tắt |
| [SUSHI](https://github.com/dvl-tum/SUSHI/tree/ff1952b408835007f07d1fc78760872625fa6ae4) MIT | Phân cấp graph khi cap có bằng chứng là nút thắt. Chưa đưa GNN vào V1 |
| [MOTIP](https://github.com/MCG-NJU/MOTIP/tree/ffc0e905ac196a603027eca8d18fb0dff48c8bcc) Apache-2.0 | Dự đoán ID trong ngữ cảnh là comparator riêng, không thay detector khi ablate liên kết |
| [ByteTrack](https://github.com/FoundationVision/ByteTrack/tree/d1bf0191adff59bc8fcfeaa0b33d3d1642552a99) MIT | Hộp điểm thấp cứu track đang có, không sinh track vô điều kiện. Direct minh họa chi phí khi tính mọi ứng viên là output |
| [HOTA](https://arxiv.org/abs/2009.07736), [TrackEval](https://github.com/JonathonLuiten/TrackEval/tree/12c8791b303e0a0b50f753af204249e622d0281a) MIT | Đã chạy metric HOTA qua adapter có kiểm hash trong repo. AssPr và AssRe cho thấy hai chiều khác nhau |
| [Applied Sciences 9408](https://www.mdpi.com/2076-3417/12/19/9408) | Nguồn tổng quan. IDF1 theo IDTP, IDFP, IDFN của evaluator, không sao chép lỗi công thức trong XML |

## Dữ liệu, môi trường, điều kiện mở rộng

- MMPTRACK Retail 4 phiên nguồn thật, nhãn sàn tái dựng. 15.810 mốc × 6 camera, danh nghĩa 15 Hz. Retail 3 fit, 1 validation, 6 và 5 chỉ đối chiếu baseline. Cùng calibration 9af1e609…8f9b. Grid 144 tia/camera, 855 giao phía trước ở W=100 mm, sai số chiếu ngược lớn nhất 2,55×10⁻¹³ px làm tròn lên. Chỉ kiểm đại số, chưa chứng nhận mặt sàn thật hoặc đồng bộ vật lý. IEEE trả HTTP 420, tham khảo [WACV](https://openaccess.thecvf.com/content/WACV2023/html/Han_MMPTRACK_Large-Scale_Densely_Annotated_Multi-Camera_Multiple_People_Tracking_Benchmark_WACV_2023_paper.html). Dùng quyền nghiên cứu cục bộ, không xuất video hoặc appearance.
- [CAVIAR](https://homepages.inf.ed.ac.uk/rbf/CAVIARDATA1/) thật, EC IST 2001 37540, CC BY-SA chưa rõ phiên bản, giữ nội bộ. 384×288, 25 Hz danh nghĩa, 6 luồng Lisbon mỗi luồng thiếu một PTS và một bất thường, Meet_Crowd có 286 bất thường. Không suy ra đồng bộ chéo camera. Không huấn luyện trên clip này.
- [WILDTRACK](https://www.epfl.ch/labs/cvlab/data/data-wildtrack/) chỉ dùng aggregate lịch sử, 2 Hz, chưa rõ quyền giữ derivative, thiếu cache để phát lại tương đương. [MOT20](https://motchallenge.net/data/MOT20/) giới hạn phạm vi hiện có MOT20-03 500 khung. [DanceTrack](https://dancetrack.github.io/) chưa có manifest đủ điều kiện. Video cửa hàng thiếu GT. Không gộp site.
- Ryzen 5 6600H 12 luồng, RAM 15,19 GiB, RTX 3050 Laptop 4 GiB driver 537.70. Lúc kiểm tra D còn khoảng 19 GiB. Python nhúng 3.12.10, numpy 2.5.5, scipy 1.18.1, torch 2.5.1+cu121 thấy CUDA. Không thấy OR-Tools trong runtime kiểm tra. Bộ giải nhỏ chạy CPU, không cần thêm dependency. Không suy ra FPS toàn hệ thống.

## Kế hoạch PR và gate

| P | Mốc kỹ thuật, bài kiểm tra và điều kiện chuyển tiếp |
|---|---|
| P0 | Đã tái lập đối chứng theo từng protocol, khóa cache, truy sự kiện từng token. Bổ sung phân loại nhân quả bằng cách can thiệp từng tầng, tách GT ambiguity |
| P1 | Đã có hợp đồng, fixture và I0. Tiếp theo đo jitter, Jacobian quanh điểm chân, camera rớt và sai ngoại chuẩn, lớp dedup riêng. Bất định lớn buộc hạ cấp |
| P2 | Có fragment, component, hypothesis partition và counterfactual. Tiếp theo giữ phương án tách cạnh tranh ở giao cắt, so với local proposal ByteTrack trên cùng detector. Kiểm tra chuỗi A–B–C, trùng observation, epoch reset, timeout, che khuất đáy hộp |
| P3 | Solver sàn chạy synthetic. Chỉ mở MMPTRACK khi có căn cứ cho tolerance, vùng nhìn, đơn vị và sai số. Đo recall nhóm đúng trước/sau top-K. WILDTRACK chờ quyền và cache |
| P4 | Ledger thử độc lập, replay hiện dùng khối rời. Cần cửa sổ chồng lấn theo watermark, delay hữu hạn, audit prefix, so độ trễ online/delayed. Báo precision, recall, abstain các khoảng 0–0,6/0,6–2/2–5/5–10 s. Test người đứng, quay đầu, giao cắt và mất cả hai. Không công bố recovery 10 s khi không đủ nhãn |
| P5 | Chưa mở. Sau khi P0–P4 ổn định, B3 OC-SORT và Hybrid-SORT riêng. I1–I5 tách motion, spatial, split, window, topology. I6 AFLink hoặc Refind. I7 logistic trước MLP, Brier theo gap và mật độ. Không dùng output G04 làm nhãn |
| P6 | Chưa mở. Cần phiên SmartStore chưa xem có GT, count entry, sai số dwell, zone transition và coverage theo mật độ. Thống nhất mức chấp nhận nghiệp vụ và SLA trước test. Đo p50/p95/p99, RAM/VRAM, fault injection, shadow và rollback trước đề xuất triển khai |

Gate 1 chỉ có bằng chứng trên các fixture đã chạy. Gate 2 yêu cầu dưới 184 quan sát lẫn, tối đa 6 IDSW, giữ 4.691 khớp, báo thêm phần bị từ chối và false merge. Không cấu hình nào đạt. Gate 3–5 còn thiếu held-out độc lập, xác nhận nghiệp vụ, quyền và SLA. Không dùng kết quả holdout để đổi ngưỡng.

# Sổ nghiên cứu SmartStore và ShopMap

## Đối chiếu ngày 22/12/2026

Đã đọc trang tóm tắt, tài liệu và metadata kho công bố qua HTTPS. [Bản ghi](../../../.cache/overnight-20261222-1797880874870/references.json), [giấy phép và phiên bản](../../../.cache/overnight-20261222-1797880874870/licenses.json), [Crossref](../../../.cache/overnight-20261222-1797880874870/more_refs.json). Không sao chép mã, cài gói, tải checkpoint hay gửi dữ liệu cửa hàng. Revision trong bảng là bản tra cứu, không phải xác nhận dependency đã dùng. Giấy phép mã không thay giấy phép dữ liệu hay trọng số. Bài báo chỉ được dẫn nguồn, chưa xác lập quyền phân phối. Khi trang ACM hoặc OpenCV trả 403, dùng metadata Crossref hay tài liệu chính chủ có thể truy cập. Không suy kết quả từ trang bị chặn.

### Nguồn gốc

[COLMAP](https://colmap.github.io/tutorial.html) · [Open3D](https://www.open3d.org/docs/release/tutorial/geometry/pointcloud.html) · [VGGT v1](https://arxiv.org/abs/2503.11651v1) · [DUSt3R v3](https://arxiv.org/abs/2312.14132v3) · [MASt3R v1](https://arxiv.org/abs/2406.09756v1) · [Depth Anything V2 v2](https://arxiv.org/abs/2406.09414v2) · [SegFormer v3](https://arxiv.org/abs/2105.15203v3) · [ByteTrack v3](https://arxiv.org/abs/2110.06864v3) · [BoT-SORT v2](https://arxiv.org/abs/2206.14651v2) · [Deep OC-SORT v1](https://arxiv.org/abs/2302.11813v1) · [HOTA v2](https://arxiv.org/abs/2009.07736v2) · [OSNet v6](https://arxiv.org/abs/1905.00953v6) · [TransReID v2](https://arxiv.org/abs/2102.04378v2) · [SAM 2 v2](https://arxiv.org/abs/2408.00714v2) · [NeRF v2](https://arxiv.org/abs/2003.08934v2) · [3D Gaussian Splatting v1](https://arxiv.org/abs/2308.04079v1) · [Deep SORT v1](https://arxiv.org/abs/1703.07402v1) · [MMPTRACK v1](https://arxiv.org/abs/2111.15157v1) · [OC-SORT · CVPR 2023](https://openaccess.thecvf.com/content/CVPR2023/html/Cao_Observation-Centric_SORT_Rethinking_SORT_for_Robust_Multi-Object_Tracking_CVPR_2023_paper.html) · [StrongSORT v2](https://arxiv.org/abs/2202.13514v2) · [Mạng luồng · CVPR 2022](https://openaccess.thecvf.com/content/CVPR2022/html/Li_Learning_of_Global_Objective_for_Network_Flow_in_Multi-Object_Tracking_CVPR_2022_paper.html) · [LMGP · CVPR 2022](https://openaccess.thecvf.com/content/CVPR2022/html/Nguyen_LMGP_Lifted_Multicut_Meets_Geometry_Projections_for_Multi-Camera_Multi-Object_Tracking_CVPR_2022_paper.html) · [ReST · ICCV 2023](https://openaccess.thecvf.com/content/ICCV2023/html/Cheng_ReST_A_Reconfigurable_Spatial-Temporal_Graph_Model_for_Multi-Camera_Multi-Object_Tracking_ICCV_2023_paper.html) · [U2MOT · ICCV 2023](https://openaccess.thecvf.com/content/ICCV2023/html/Liu_Uncertainty-aware_Unsupervised_Multi-Object_Tracking_ICCV_2023_paper.html) · [Hybrid-SORT v2](https://arxiv.org/abs/2308.00783v2)

### Từ phương pháp đến phép thử

- **G04 Duel**. StrongSORT mô tả AFLink ghép tracklet không dùng ngoại hình. LMGP xem lại từng đoạn trước khi tạo đồ thị dài. ReST tách gom không gian khỏi gán theo thời gian. OC-SORT sử dụng quan sát để giảm sai số tích lũy. T01 là quy tắc hai phía độc lập xây trên G04. Kiểm mọi điểm trước và sau lần nối, kiểm cạnh cạnh tranh, đối chứng không sửa tọa độ và cho phép từ chối. Chưa tái hiện mô hình huấn luyện của các bài báo. Chi phí lưu theo phiên và cần khung tương lai.
- **Chiếu sàn**. [RANSAC 1981](https://doi.org/10.1145/358669.358692), [Huber 1964](https://doi.org/10.1214/aoms/1177703732), [tài liệu Open3D 0.19 về hàm mất mát bền vững](https://www.open3d.org/docs/release/tutorial/pipelines/robust_kernels.html) và [SciPy](https://docs.scipy.org/doc/scipy/reference/generated/scipy.optimize.least_squares.html) gợi ý giảm ảnh hưởng điểm xa. Kiểm theo từng góc, loại từng góc khi khớp, giữ đánh giá trên cùng điểm. [Umeyama 1991](https://doi.org/10.1109/34.88573) làm cơ sở so sánh hệ tọa độ theo biến đổi đồng dạng. Tỷ lệ lấy từ hiệu chuẩn có liên hệ với thước đo.
- **Khả năng đi lại**. [MRPT 3.8.1](https://www.mrpt.org/tutorials/programming/maps-for-localization-slam-map-building/occupancy_grids/) cung cấp ngữ cảnh lưới chiếm chỗ. Đếm bằng chứng mà không gán xác suất khi thiếu mô hình cảm biến. [DuLa-Net](https://arxiv.org/abs/1811.11977) cần ảnh toàn cảnh và có giả định cấu trúc phòng. Giữ Manhattan World như giả thuyết. Không dựng thêm tường ở vùng khuất. [PyCOLMAP](https://colmap.github.io/pycolmap/index.html) phù hợp kiểm pose nếu có đặc trưng tĩnh phân bố tốt. Hiện có sáu góc và ảnh lặp thời gian, chưa có mốc vật lý độc lập.
- **Máy cục bộ**. GPU laptop 4 GiB, RAM khả dụng ban đầu khoảng 3,34 GiB. Ưu tiên CPU, cache và điểm sàn. Khối lượng tính toán đa ảnh và bộ nhớ mô hình mới là rủi ro. Không khởi động huấn luyện, không tạo đặc trưng danh tính. Không diễn giải thời gian xử lý cache thành tốc độ toàn tuyến.

### Kho chính chủ đã tra cứu

| Kho và revision | Giấy phép ghi nhận | Ứng dụng |
|---|---|---|
| [colmap/colmap](https://github.com/colmap/colmap/tree/d8ab7077bc08a7e09a39fb2f5c59bc2b4de21fdc) · `d8ab7077bc08` | BSD mới, kiểm riêng thư viện | SfM, MVS, hiệu chỉnh bó khi có thị sai. Nhiều ảnh tĩnh cùng camera không tăng đường cơ sở. |
| [isl-org/Open3D](https://github.com/isl-org/Open3D/tree/d40a92d1f0631093bb624a79da2f56242b1be72b) · `d40a92d1f063` | MIT | Mặt phẳng RANSAC, đăng ký đám mây điểm. Thử bằng NumPy hiện có. |
| [facebookresearch/vggt](https://github.com/facebookresearch/vggt/tree/a288dd0f14786c93483e45524328726ab7b1b4ce) · `a288dd0f1478` | VGGT License v1 | Dùng lại dự đoán độ sâu và tư thế có sẵn. Kiểm quyền trọng số riêng. |
| [naver/dust3r](https://github.com/naver/dust3r/tree/4c24a6ebf04809f2cfe59915e51779c8984aaa40) · `4c24a6ebf048` | CC BY-NC-SA 4.0 | Chi phí ghép cặp tăng theo số góc. Chưa chạy. |
| [naver/mast3r](https://github.com/naver/mast3r/tree/f5209afc300cec36239a7ac992263f36847bbba0) · `f5209afc300c` | CC BY-NC-SA 4.0 | Đối chiếu đặc trưng tại vùng chồng lấn khi có nhãn mốc. |
| [DepthAnything/Depth-Anything-V2](https://github.com/DepthAnything/Depth-Anything-V2/tree/a561b849ebae10a6f5ef49e26c83cbbcd36c71bf) · `a561b849ebae` | Apache-2.0 | Độ sâu tương đối không tự cung cấp tỷ lệ mét. |
| [facebookresearch/sam2](https://github.com/facebookresearch/sam2/tree/2b90b9f5ceec907a1c18123530e92e794ad901a4) · `2b90b9f5ceec` | Apache-2.0 | Dùng lại nhãn cache. Kiểm raster và vùng ngoài ảnh. |
| [NVlabs/SegFormer](https://github.com/NVlabs/SegFormer/tree/65fa8cfa9b52b6ee7e8897a98705abf8570f9e32) · `65fa8cfa9b52` | NVIDIA Source Code License | Mặt nạ bền theo video cần kiểm trôi. |
| [graphdeco-inria/gaussian-splatting](https://github.com/graphdeco-inria/gaussian-splatting/tree/54c035f7834b564019656c3e3fcc3646292f727d) · `54c035f7834b` | Gaussian-Splatting License | Phục vụ kết xuất. Không chứng minh vị trí kệ. |
| [bmild/nerf](https://github.com/bmild/nerf/tree/14c55567a6d0fbd75d3fd12b0411f98160ba3237) · `14c55567a6d0` | MIT | Ảnh góc mới, không ưu tiên cho hiệu chuẩn. |
| [NirAharon/BoT-SORT](https://github.com/NirAharon/BoT-SORT/tree/251985436d6712aaf682aaaf5f71edb4987224bd) · `251985436d67` | MIT | Ưu tiên khảo sát bù chuyển động nếu camera rung. |
| [ifzhang/ByteTrack](https://github.com/ifzhang/ByteTrack/tree/d1bf0191adff59bc8fcfeaa0b33d3d1642552a99) · `d1bf0191adff` | MIT | Giữ mốc tracker cục bộ. |
| [noahcao/OC_SORT](https://github.com/noahcao/OC_SORT/tree/8462e7e729a93ccd3bd995c0a79a890336cb3a0b) · `8462e7e729a9` | MIT | Kiểm chuyển động từ quan sát hai phía. |
| [dyhBUPT/StrongSORT](https://github.com/dyhBUPT/StrongSORT/tree/ee995076da5083e28d0da1f885297df62705ebd7) · `ee995076da50` | GPL-3.0 | Ý tưởng nối không dùng ngoại hình. Không nạp AFLink. |
| [JonathonLuiten/TrackEval](https://github.com/JonathonLuiten/TrackEval/tree/12c8791b303e0a0b50f753af204249e622d0281a) · `12c8791b303e` | MIT | Chưa chạy HOTA trên sàn. Cần giao thức nhãn riêng. |
| [chengche6230/ReST](https://github.com/chengche6230/ReST/tree/b166d4d3f2e73390b7c8df634ccca39a6de62417) · `b166d4d3f2e7` | MIT | Tách cạnh không gian và thời gian. Không nạp GNN. |
| [KaiyangZhou/deep-person-reid](https://github.com/KaiyangZhou/deep-person-reid/tree/f8cd150fdf77e8d9e1ed143b7f308c2c609ded50) · `f8cd150fdf77` | MIT | Hoãn đặc trưng ngoại hình. |
| [JDAI-CV/fast-reid](https://github.com/JDAI-CV/fast-reid/tree/c9bc3ceb2f7a6438b62fb515ea3df6d1e999e95d) · `c9bc3ceb2f7a` | Apache-2.0 | Hoãn bộ ReID. |
| [damo-cv/TransReID](https://github.com/damo-cv/TransReID/tree/dec55046fcdfadee14e2c28e2df89305d8f7557a) · `dec55046fcdf` | MIT | Hoãn bộ ReID. |
| [mikel-brostrom/boxmot](https://github.com/mikel-brostrom/boxmot/tree/8351f5c74d5dda49cd1b322664f5cd42230cdb6a) · `8351f5c74d5d` | AGPL-3.0, kiểm phụ thuộc | Chưa dùng bộ tổng hợp tracker. |

Dữ liệu Perceive Site03 revision `6cf0e10` theo manifest CC BY-NC 4.0. Đối với bản sao MMPTRACK cục bộ chỉ làm nghiên cứu theo [phạm vi](../mmptrack/AUTHORIZATION_MATRIX.md). Không gán giấy phép MIT của bộ helper cho video. Mã ShopMap nhúng qua đường dẫn do người chạy truyền. [Hợp đồng](../../../docs/SHOPMAP_INTEGRATION.md) tách dữ liệu mô phỏng và bản dựng lại.

### Bổ sung lúc 02:57

- [MVSNet](https://arxiv.org/abs/1804.02505) và [Cascade Cost Volume](https://arxiv.org/abs/1912.06378) cho biết vai trò của khớp nhiều góc và chi phí bộ nhớ của thể tích chi phí. Xem lại [VGGT](https://arxiv.org/abs/2503.11651) và [COLMAP](https://colmap.github.io/faq.html). Chỉ dùng ý tưởng kiểm độ tin cậy, không nạp mạng. Chưa xác minh giấy phép của mã các phương án MVS mới. Chỉ tra cứu văn bản tóm tắt, không khẳng định đã tái hiện mô hình.
- [Physically Based Rendering, ấn bản 4, Basic Shape Interface](https://www.pbr-book.org/4ed/Shapes/Basic_Shape_Interface) và [COLMAP, mô hình camera](https://colmap.github.io/cameras.html) cho M05. Kiểm đoạn tia qua hộp và phép chiếu phối cảnh trên raster đã hiệu chỉnh. Bài đọc tham khảo, tự triển khai theo toán học, không nhập mã hoặc tài sản. Trang OpenCV trả 403.

### 03:24 · Hình học hộp và phép gán

- [MMPTRACK v1, mục Camera-view projection](https://arxiv.org/html/2111.15157v1) mô tả lấy bao chữ nhật của khối 3D có đáy 100 × 100 cm đặt tâm tại điểm top-down và chiều cao suy từ độ sâu. Bản thảo CC BY-NC-SA 4.0. Đây là mô tả phương pháp, chưa xác nhận kích thước trên bản phát hành cục bộ. Nhãn hộp và điểm sàn phụ thuộc vào cùng quá trình tái dựng.
- [Mousavian và cộng sự, CVPR 2017](https://openaccess.thecvf.com/content_cvpr_2017/html/Mousavian_3D_Bounding_Box_CVPR_2017_paper.html) kết hợp hình học với các cạnh của hộp ảnh để xác định hộp 3D. [MVDet](https://arxiv.org/abs/2007.07247) nghiên cứu cách tổng hợp thông tin bị che trên mặt phẳng chung. Chỉ tham khảo bài báo, chưa xác minh giấy phép mã và không sử dụng mã hoặc trọng số. Phép thử tự triển khai nghiệm tuyến tính từ các mặt phẳng đi qua tia biên. Không giả định kích thước cơ thể hay lưu chiều cao người.
- D01 dùng trực tiếp bộ chấm sàn đang khóa. Thử bỏ một cạnh tại một thời điểm để đo độ chênh của phương án thứ hai, tách ảnh hưởng lỗi định vị khỏi lỗi tên ID. Giá trị này đo độ nhạy của bài toán gán đã quan sát.

### 03:32 · Chuyển tiếp khi đặt lại khóa camera

Đã xem [SORT](https://arxiv.org/abs/1602.00763), [ByteTrack v3](https://arxiv.org/abs/2110.06864v3), [BoT-SORT v2](https://arxiv.org/abs/2206.14651v2) và [tài liệu SciPy 1.18 về phép gán tuyến tính](https://docs.scipy.org/doc/scipy/reference/generated/scipy.optimize.linear_sum_assignment.html). Sử dụng nguyên tắc một đối một và ghép hộp cục bộ hai phía, cho phép từ chối khi bằng chứng yếu hoặc tranh chấp. Không lấy mã SORT, quyền phân phối bài báo chưa kiểm. Không đối chiếu theo ngoại hình. S02 là thử nghiệm trên thay tên khóa giả lập, không tái lập sự cố phần cứng.

### 03:47 · Độ nhạy khi thay đổi đầu vào

[Benchmarking Neural Network Robustness to Common Corruptions and Perturbations](https://arxiv.org/abs/1903.12261) đánh giá biến đổi có kiểm soát trên phân loại ảnh. S03 chỉ dùng nguyên tắc so sánh cùng nhiễu và nhiều mức độ. Không áp dụng chỉ số phân loại ảnh cho MTMC. [HOTA v2](https://arxiv.org/abs/2009.07736v2) nhắc cần tách định vị, phát hiện và ghép ID. Không chạy HOTA trong thử nghiệm này. [NumPy PCG64 2.5](https://numpy.org/doc/stable/reference/random/bit_generators/pcg64.html) dùng tạo mẫu lặp lại theo hạt giống, bản NumPy 2.5.5 có sẵn. Chỉ dùng API và tham khảo bài viết, không nạp mã ngoài.

### 04:01 · Lịch sử quỹ đạo và điều kiện ứng dụng

Đã xem các bản tóm tắt chính chủ tại CVF. [Metadata](../../../.cache/overnight-20261222-1797880874870/papers-t22.json) lưu URL, tiêu đề, thời gian và dấu băm phần tóm tắt. Chưa xác minh giấy phép kho mã, chỉ dùng ý tưởng, không dùng mã hoặc trọng số ngoài.

- [MVTrajecter, ICCV 2025](https://openaccess.thecvf.com/content/ICCV2025/html/Yamane_MVTrajecter_Multi-View_Pedestrian_Tracking_with_Trajectory_Motion_Cost_and_Trajectory_ICCV_2025_paper.html) dùng thông tin chuyển động và ngoại hình ở nhiều mốc. Với tài nguyên hiện có, T22 chỉ kiểm nhất quán hình học trên nhiều mốc, không tái lập mạng attention hay tạo đặc trưng ngoại hình.
- [Self-MVA, CVPR 2025](https://openaccess.thecvf.com/content/CVPR2025/html/Chen_Learning_from_Synchronization_Self-Supervised_Uncalibrated_Multi-View_Person_Association_in_Challenging_CVPR_2025_paper.html) học liên kết nhờ tín hiệu đồng bộ. Chưa có bằng chứng đồng bộ vật lý, không dùng làm cơ sở thay thời gian một góc.
- [All-Day Multi-Camera Multi-Target Tracking, CVPR 2025](https://openaccess.thecvf.com/content/CVPR2025/html/Fan_All-Day_Multi-Camera_Multi-Target_Tracking_CVPR_2025_paper.html) cần kênh hồng ngoại và RGB đồng bộ. Chưa có cặp kênh tương ứng được xác nhận cho các đoạn phát triển, chưa áp dụng.

### 06:39 · Giữ trọn đoạn, đường đi và tương tác dài hạn

Tra cứu lại [LMGP](https://openaccess.thecvf.com/content/CVPR2022/html/Nguyen_LMGP_Lifted_Multicut_Meets_Geometry_Projections_for_Multi-Camera_Multi-Object_Tracking_CVPR_2022_paper.html), [hàm chi phí toàn cục cho mạng luồng](https://openaccess.thecvf.com/content/CVPR2022/html/Li_Learning_of_Global_Objective_for_Network_Flow_in_Multi-Object_Tracking_CVPR_2022_paper.html) và [Lifted Disjoint Paths with Application in Multiple Object Tracking, arXiv 2006.14550](https://arxiv.org/abs/2006.14550). Lưu [metadata và SHA-256 phần tóm tắt](../../../.cache/overnight-20261222-1797880874870/T30-papers.json). Một liên kết dự kiến khác tại CVF 2021 trả 404, không dùng làm nguồn. Chỉ đọc tóm tắt, chưa kiểm giấy phép mã. Không sử dụng mã ngoài hay tái hiện huấn luyện. Các cạnh xa có thể kiểm sự nhất quán sau khi hai quỹ đạo tách ra, nhưng tối ưu tổng quát có chi phí cao. Thử trên các cặp không giao nhau với dấu vết cục bộ sẵn có. T28 kiểm đồng thuận trên nguyên đoạn. T29 dùng tìm kiếm nhị phân trong lịch sử khóa để tránh chạy lại phép ghép ở từng pha.

### 06:46 · Bố cục không gian và hệ trục

[Group Equivariant Convolutional Networks](https://arxiv.org/abs/1602.07576) và [Better Aggregation in Test-Time Augmentation](https://arxiv.org/abs/2011.11156) đặt vấn đề tính tương đương khi biến đổi đầu vào và rủi ro khi tổng hợp không có kiểm định. [Tóm tắt đã đối chiếu](../../../.cache/overnight-20261222-1797880874870/M12-papers.json). Chưa kiểm giấy phép mã nguồn, không nạp mô hình hoặc mã bên ngoài. M12 dùng nguyên lý kiểm cùng đám mây điểm trong bốn cách đặt trục, tự triển khai cho hộp ShopMap. Chỉ số độ ổn định là số đo kỹ thuật. Không suy ra độ đúng của kệ.

### 07:03 · Chuẩn hóa hướng trước phép trích hộp

Đối chiếu tóm tắt [Frame Averaging for Invariant and Equivariant Network Design](https://arxiv.org/abs/2110.03336), [Equivariance with Learned Canonicalization Functions](https://arxiv.org/abs/2211.06489) và [Equivariant Frames and the Impossibility of Continuous Canonicalization](https://arxiv.org/abs/2402.16077). [Metadata](../../../.cache/overnight-20261222-1797880874870/M16-papers.json). Liên kết CVF dự kiến trả 404, dùng bản arXiv đã xác minh. Không lấy mã, trọng số hoặc giả định quyền phân phối. M17 chỉ xử lý nhóm rời rạc tám phép đổi trục vuông góc trên XY. Dùng các tâm camera đã biết để chọn hệ trục duy nhất, từ chối hướng đối xứng không phân biệt được. Không tuyên bố chuẩn hóa liên tục, bất biến với xoay góc tùy ý, hiệu chỉnh camera hoặc độ chính xác thực địa.

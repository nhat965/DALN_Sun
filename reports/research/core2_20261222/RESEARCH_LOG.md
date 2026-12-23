# Nhật ký nghiên cứu Core 2.0

Ngày 22/12/2026, giờ Việt Nam. Phạm vi nghiên cứu tại máy, Stage 00. [Giao thức đặt trước](PROTOCOL.md) gắn từng giả thuyết với tài liệu. [Đánh giá khoa học](SCIENTIFIC_RESEARCH_REVIEW.md) phân tích mức áp dụng. Kế thừa kiểm quyền và phiên bản ở [Phase 1](../overnight_20261222/RESEARCH_LOG.md) và [Phase 2](../phase2_20261222/RESEARCH_LOG.md). Các mã TL trong bảng dưới là tài liệu tham khảo, tách khỏi mã lần chạy.

## Nguồn gốc đã mở

Đã đọc văn bản trích từ PDF tại URL ghi trong từng dòng. SHA-256 là của tệp PDF nhận được, phân biệt các phiên bản arXiv và tài liệu cùng tên. Không nhập mã ngoài, sao chép hình hoặc phát hành bản PDF trong Git. Quyền sử dụng bài, mã, trọng số và dữ liệu được xét riêng. Một bài có kết quả công bố không cấp quyền dùng lại trọng số cho cửa hàng.

| Mã | Công trình | Số trang PDF | Liên quan | SHA-256 |
|---|---|---:|---|---|
| TL01 | [Nguyen và cs., LMGP, CVPR 2022](https://openaccess.thecvf.com/content/CVPR2022/papers/Nguyen_LMGP_Lifted_Multicut_Meets_Geometry_Projections_for_Multi-Camera_Multi-Object_Tracking_CVPR_2022_paper.pdf) | 10 | G01, K03, K04 | `6b0931a18d7105b322d48b123f51dc0354d688bce86826d26766a7afa94e3439` |
| TL02 | [Cheng và cs., ReST, ICCV 2023](https://openaccess.thecvf.com/content/ICCV2023/papers/Cheng_ReST_A_Reconfigurable_Spatial-Temporal_Graph_Model_for_Multi-Camera_Multi-Object_Tracking_ICCV_2023_paper.pdf) | 10 | G01, K01 | `2a4f35b855edc27e19d41402fc7a7147f8bddfdfec7732d78722f53aa149f2b3` |
| TL03 | [Li và cs., Learning of Global Objective for Network Flow in MOT, CVPR 2022](https://openaccess.thecvf.com/content/CVPR2022/papers/Li_Learning_of_Global_Objective_for_Network_Flow_in_Multi-Object_Tracking_CVPR_2022_paper.pdf) | 11 | K02, K05 | `ca7fd6165537f333b775c2c3ef798b2efdb3a3b4de423ca15e7ed42dd4573429` |
| TL04 | [Han và cs., MMPTRACK](https://arxiv.org/pdf/2111.15157) | 10 | I04, D01–D15 | `6f2eb8754d0b595c5adb73deb82f147515599865c97a0845074ae1452323804d` |
| TL05 | [CalibTrack, bản thảo v1](https://arxiv.org/pdf/2611.32500v1) | 19 | D02, K16R | `36151ddce2e75de40fe6abd6aa56e0bffe2b2a389d266db6ad7654abfbffc285` |
| TL06 | [CoWeave, bản thảo v1](https://arxiv.org/pdf/2611.38993v1) | 25 | K07, S04 | `9086b6b52558e11f6dc2ea50b95ffb365da1a471ccfcfca41329d9bb30ae5e0b` |
| TL07 | [On-the-Fly Homographies Calibration for Multi-Camera Tracking, v1](https://arxiv.org/pdf/2609.18582v1) | 7 | D01–D03 | `abe5dda03aa98e7144040b280b933fd78c64ba51b444f5588631f6204d66a0ea` |
| TL08 | [Luiten và cs., HOTA, v2](https://arxiv.org/pdf/2009.07736v2) | 28 | Giao thức chấm | `6a02694d57f02c98cfe69e8b6501e62397b04685972c7a5382bbdee5ca5043ba` |
| TL09 | [Zhang và cs., ByteTrack](https://arxiv.org/pdf/2110.06864) | 14 | E01R và local Retail | `772e647095359c8f0db537b04dd41c48e77c17edf83a6d17f7e22dadac0261ad` |
| TL10 | [Schönberger và Frahm, Structure-from-Motion Revisited, CVPR 2016](https://demuc.de/papers/schoenberger2016sfm.pdf) | 10 | ShopMap, M04 | `30f2b03e75bb53acbb9e8beb8f08fceda53dffd8715537ee5ac107b825257c66` |
| TL11 | [DeepCut](https://arxiv.org/pdf/1511.06645) | 15 | G01 và K04 | `86f2fca10b4554655c77614e81a50521d7725a38fab930401315372756c155d9` |
| TL12 | [Learning a Neural Solver for Multiple Object Tracking](https://arxiv.org/pdf/1912.07515) | 18 | Cạnh có học | `514c0ae53328cdb30b3147ca13cc1b591c054cfc27959a69386494b358b4739c` |
| TL13 | [Open3D](https://arxiv.org/pdf/1801.09847) | 6 | M02 và M04 | `851ed845f94d8d31889a21c1c547c08f9597719b02d4dbce667fb79797562b91` |
| TL14 | [DUSt3R](https://arxiv.org/pdf/2312.14132) | 23 | M02 | `400fea3f874aed6a9570a0651a701c2a3c635dcfbc2159348e04e83013a0099a` |
| TL15 | [VGGT](https://arxiv.org/pdf/2503.11651) | 20 | M02 | `5d7ab44d129172f39ef5918feb0014c4d041fd0e92f995d4dbbd7327a6e91d52` |
| TL16 | [BoT-SORT](https://arxiv.org/pdf/2206.14651) | 13 | Local, đối chiếu | `4d6c8cdf0ee444dc886b5bc67b56cd11694d74d0e5e047718cd0311a5e5ed9b8` |
| TL17 | [ByteTrackV2](https://arxiv.org/pdf/2303.15334) | 16 | Chiếu và local | `beff1dbb4736ccb348eea33c8147d808966ca0e61c66dca609028bf232a667fa` |
| TL18 | [Peralta và cs., Next-Best View Policy for 3D Reconstruction](https://arxiv.org/pdf/2008.12664) | 16 | M03 | `e6aba90308e88768d4eede8347c7ea43926bcbd029317a6404d8b300f761d365` |
| TL19 | [Mendoza và cs., Supervised Learning of the Next-Best-View for 3D Object Reconstruction](https://arxiv.org/pdf/1905.05833) | 15 | M03 | `673e56394998f9defdce6d4b0c795cb15eab7330c82fbe5e472d7b203556df48` |
| TL20 | [SegFormer](https://arxiv.org/pdf/2105.15203) | 18 | M02 | `6f8867c9600277fe39e046ad1ef9050f0c7087a24736284b85710265821c1027` |
| TL21 | [Fan và cs., All-Day Multi-Camera Multi-Target Tracking, CVPR 2025](https://openaccess.thecvf.com/content/CVPR2025/papers/Fan_All-Day_Multi-Camera_Multi-Target_Tracking_CVPR_2025_paper.pdf) | 10 | Học đa camera, giới hạn | `327d41de8fc01e9226e7f7ca11eaf9a92d26cea4068d7d7a9f54406a0da9b917` |
| TL22 | [Yamane và cs., MVTrajecter, ICCV 2025](https://openaccess.thecvf.com/content/ICCV2025/papers/Yamane_MVTrajecter_Multi-View_Pedestrian_Tracking_with_Trajectory_Motion_Cost_and_Trajectory_ICCV_2025_paper.pdf) | 11 | K07–K14 | `2ba1db780f4c2e36539772e63bea6084c26dcc101383b56f140dfafd26859ab7` |
| TL23 | [Zhang và cs., Multi-view Crowd Tracking Transformer, CVPR 2026](https://openaccess.thecvf.com/content/CVPR2026/papers/Zhang_Multi-view_Crowd_Tracking_Transformer_with_View-Ground_Interactions_Under_Large_Real-World_CVPR_2026_paper.pdf) | 10 | So sánh đa góc | `05ab92bec4237050968bf07ffd89b9f76c4abed33ac77e8a6f1c3e92ffd02631` |
| TL24 | [Zhen và cs., GMT, CVPR 2026](https://openaccess.thecvf.com/content/CVPR2026/papers/Zhen_GMT_Effective_Global_Framework_for_Multi-Camera_Multi-Target_Tracking_CVPR_2026_paper.pdf) | 10 | K03–K07 | `9fc6133c268099e9616d29bb39380fe00a036530bd8ab9fd7eca1c859aed56e8` |
| TL25 | [Yang và cs., LAMP, CVPR 2026](https://openaccess.thecvf.com/content/CVPR2026/papers/Yang_LAMP_Localization_Aware_Multi-camera_People_Tracking_in_Metric_3D_World_CVPR_2026_paper.pdf) | 13 | Kiểm giả định chiếu | `897e500041be55eda2c654f209710533f0fde980ebc68926711a404e80433ce8` |
| TL26 | [Cao và cs., OC-SORT, CVPR 2023](https://openaccess.thecvf.com/content/CVPR2023/papers/Cao_Observation-Centric_SORT_Rethinking_SORT_for_Robust_Multi-Object_Tracking_CVPR_2023_paper.pdf) | 11 | K11 | `2b5453384ed60b6e07662340dfdcbb7734261d68b9f05fe7f4839d9055a176c9` |
| TL27 | [Ristani và cs., Performance Measures and a Data Set for MTMC](https://arxiv.org/pdf/1609.01775) | 18 | Giao thức ID | `4a6c8918816d88877b336805836524368b66d3f4249cb62914bd56f353a86c14` |
| TL28 | [StrongSORT](https://arxiv.org/pdf/2202.13514) | 14 | K05, K07 | `70de892392301f90cf01136112dafec8536a9d30af1040f6ca259c91f752adaa` |
| TL29 | [Hornakova và cs., Making Higher Order MOT Scalable, ICCV 2021](https://openaccess.thecvf.com/content/ICCV2021/papers/Hornakova_Making_Higher_Order_MOT_Scalable_An_Efficient_Approximate_Solver_for_ICCV_2021_paper.pdf) | 11 | K07 và oracle | `33b8e75d8334be1521d754b82d609e38ce414d9edd537f85cc58798e6ee97b85` |
| TL30 | [Li và cs., Occlusion-Aware SORT, CVPR 2026](https://openaccess.thecvf.com/content/CVPR2026/papers/Li_Occlusion-Aware_SORT_Observing_Occlusion_for_Robust_Multi-Object_Tracking_CVPR_2026_paper.pdf) | 11 | Mất quan sát | `effd5a58a009454291825c55e84b6ac438e98b9228ce29a05b5bfdb80b0eb1cd` |
| TL31 | [Burges và cs., Learning to Rank using Gradient Descent, ICML 2005](https://www.microsoft.com/en-us/research/wp-content/uploads/2005/08/icml_ranking.pdf) | 8 | K06 | `89e99e88dc91698c90067641eff2f065ac059a88071847dedaba2839e61e867e` |
| TL32 | [Hornakova và cs., Lifted Disjoint Paths, ICML 2020](https://arxiv.org/pdf/2006.14550) | 22 | K07, O05–O08 | `a0d4e367f5780f2df12e1286c50dc4989cbedae7f8e33373b61436ec3760d0e9` |
| TL33 | [Exploit the Connectivity, TrackletNet](https://arxiv.org/pdf/1811.07258) | 10 | K02, K05 | `15d48554d5d02512d7e7281b0409a0037a2e46fabe71dcfe086c8737fdfe329d` |
| TL34 | [Wojke và cs., Deep SORT](https://arxiv.org/pdf/1703.07402) | 5 | Ngoại hình, hoãn | `67ba5d7d68392a5b9a198ff42fdcb2655f9ea9a662b68aba6dc52d6de06802c4` |
| TL35 | [Quach và cs., DyGLIP, CVPR 2021](https://openaccess.thecvf.com/content/CVPR2021/papers/Quach_DyGLIP_A_Dynamic_Graph_Model_With_Link_Prediction_for_Accurate_CVPR_2021_paper.pdf) | 10 | K03, K04 | `191561b4a84496dbf223d81b114fe94703bfd48f3f2ad78b46a2f0c3f68a6b14` |
| TL36 | [Xu và cs., Wide-Baseline Multi-Camera Calibration, CVPR 2021](https://openaccess.thecvf.com/content/CVPR2021/papers/Xu_Wide-Baseline_Multi-Camera_Calibration_Using_Person_Re-Identification_CVPR_2021_paper.pdf) | 10 | D01–D03 | `4fc9d45853b359d407fa6d0391c754dc8c4f1bd8a207cc75a04e07da40ffe2e4` |
| TL37 | [Hou và cs., MVDet](https://arxiv.org/pdf/2007.07247) | 17 | O09, K16R | `868e056aa16ae3e3be5bf402c9bf1d62f4546d8283bbe4e582002b8691b0dd3d` |
| TL38 | [Zhang và cs., ProgTrack, CVPR 2026](https://openaccess.thecvf.com/content/CVPR2026/papers/Zhang_ProgTrack_A_Multi-Object_Tracking_Algorithm_with_Progressive_Matching_Strategy_CVPR_2026_paper.pdf) | 10 | Đối chiếu MOT | `535d7d28991664a2874351aa3b0c407ddecb5ec4b8a06f22adcabe7e8bcaa25c` |
| TL39 | [Wang và cs., LA-MOTR, ICCV 2025](https://openaccess.thecvf.com/content/ICCV2025/papers/Wang_LA-MOTR_End-to-End_Multi-Object_Tracking_by_Learnable_Association_ICCV_2025_paper.pdf) | 11 | Đối chiếu MOT | `58a512326b31df3a8f8825a4979284f675af9e47081793bcca7a32edff050c24` |
| TL40 | [Alturki và cs., Enhanced Multi-View Pedestrian Detection Using Probabilistic Occupancy Volume, CVPRW 2025](https://openaccess.thecvf.com/content/CVPR2025W/WiCV/papers/Alturki_Enhanced_Multi-View_Pedestrian_Detection_Using_Probabilistic_Occupancy_Volume_CVPRW_2025_paper.pdf) | 10 | Chiếu nhiều cao độ | `b3befb7ed440b0ca1b0805f6dc5d865b5f9df207bc7cb37f6ab26c135aa32591` |
| TL41 | [Chavdarova và cs., WILDTRACK, CVPR 2018](https://openaccess.thecvf.com/content_cvpr_2018/papers/Chavdarova_WILDTRACK_A_Multi-Camera_CVPR_2018_paper.pdf) | 10 | Giới hạn chuyển dữ liệu | `85e342c7839d06cc569e1c170845b34b6ce4dc34730d4af2d2de35c644f158db` |
| TL42 | [Maggiolino và cs., Deep OC-SORT](https://arxiv.org/pdf/2302.11813) | 5 | Độ tin cậy đặc trưng, hoãn | `b6fdcbd4f90b7d0ce073344edd0f699da88cd3d30c8172229074362a1009fe11` |

## Tra cứu tài liệu gốc theo DOI

Đối chiếu tiêu đề với Crossref ngày 22/12/2026. Với hàng chỉ có metadata, dùng để xác định tiền lệ và phạm vi. Không gán kết quả benchmark chưa đọc. Các công thức và bộ giải ở đây được viết riêng. Không phân phối lại tài sản của tác giả.

| Nguồn | Mục đích |
|---|---|
| [Multicamera People Tracking with a Probabilistic Occupancy Map](https://doi.org/10.1109/TPAMI.2007.1174) | Bằng chứng occupancy từ nhiều góc |
| [An algorithm for tracking multiple targets](https://doi.org/10.1109/TAC.1979.1102177) | Giữ giả thuyết đối thủ |
| [Sonar tracking of multiple targets using joint probabilistic data association](https://doi.org/10.1109/JOE.1983.1145560) | Đối chiếu gán theo phân phối |
| [Globally optimal solution to multi-object tracking with merged measurements](https://doi.org/10.1109/ICCV.2011.6126532) | Kiểm nhóm nhập |
| [Multitarget Tracking with Split and Merged Measurements](https://doi.org/10.1109/CVPR.2005.245) | Tách đo lường và thực thể |
| [Multi-Target Multi-Camera Tracking by Tracklet-to-Target Assignment](https://doi.org/10.1109/TIP.2020.2980070) | Nối đoạn nhiều camera |
| [Probabilistic Handling of Merged Detections in Multi Target Tracking](https://doi.org/10.1109/avss.2012.56) | Giảm nhiễm khi hai người sát nhau |
| [Estimating the Dimension of a Model](https://doi.org/10.1214/aos/1176344136) | Phạt độ phức tạp, K13 và K14 |
| [Error bounds for convolutional codes and an asymptotically optimum decoding algorithm](https://doi.org/10.1109/TIT.1967.1054010) | Lập trình động đổi chủ |
| [Global data association for multi-object tracking using network flows](https://doi.org/10.1109/CVPR.2008.4587584) | Luồng đường đi |
| [An $n^{5/2} $ Algorithm for Maximum Matchings in Bipartite Graphs](https://doi.org/10.1137/0202019) | Kiểm cận phủ đường |
| [Learning to rank using gradient descent](https://doi.org/10.1145/1102351.1102363) | Thứ hạng K06 |
| [A Linear Programming Approach to the Cutting-Stock Problem](https://doi.org/10.1287/opre.9.6.849) | Sinh cột |
| [Decomposition Principle for Linear Programs](https://doi.org/10.1287/opre.8.1.101) | Phân rã bài toán tối ưu |
| [Conflict-based search for optimal multi-agent pathfinding](https://doi.org/10.1016/j.artint.2014.11.006) | Tách nhánh theo xung đột khi tìm cận |
| [Robust Estimation of a Location Parameter](https://doi.org/10.1214/aoms/1177703732) | Hạn chế ảnh hưởng ngoại lệ |
| [Ridge Regression: Biased Estimation for Nonorthogonal Problems](https://doi.org/10.1080/00401706.1970.10488634) | Điều chuẩn hồi quy K16 |
| [Computing a Trust Region Step](https://doi.org/10.1137/0904038) | Giải bước trust-region K16R |
| [Hartley và Zisserman, Multiple View Geometry in Computer Vision](https://doi.org/10.1017/cbo9780511811685) | Đại số phép chiếu và kiểm tia |

## Mã nguồn và quyền sử dụng

Kiểm nguồn chính chủ theo commit, chỉ đọc thông tin hoặc giấy phép. Phần liên quan đến ShopMap đối chiếu văn bản tại commit, gồm điều khoản riêng cho trọng số trong README. Phiên bản tham khảo có thể khác bản có sẵn trên máy. Không quy quyền của thư viện cho bộ dữ liệu, ảnh huấn luyện hoặc checkpoint.

| Kho và phiên bản | Điều khoản tại nguồn | Quyết định |
|---|---|---|
| [naver/mast3r](https://github.com/naver/mast3r/tree/f5209afc300cec36239a7ac992263f36847bbba0) `f5209afc300cec36239a7ac992263f36847bbba0` | [CC BY-NC-SA 4.0](https://raw.githubusercontent.com/naver/mast3r/f5209afc300cec36239a7ac992263f36847bbba0/LICENSE) | Hạn chế phi thương mại, không đưa vào dịch vụ |
| [naver/dust3r](https://github.com/naver/dust3r/tree/4c24a6ebf04809f2cfe59915e51779c8984aaa40) `4c24a6ebf04809f2cfe59915e51779c8984aaa40` | [CC BY-NC-SA 4.0](https://raw.githubusercontent.com/naver/dust3r/4c24a6ebf04809f2cfe59915e51779c8984aaa40/LICENSE) | Đối chiếu cách ghép cặp ảnh |
| [facebookresearch/vggt](https://github.com/facebookresearch/vggt/tree/a288dd0f14786c93483e45524328726ab7b1b4ce) `a288dd0f14786c93483e45524328726ab7b1b4ce` | [VGGT License v1, xem điều kiện riêng](https://raw.githubusercontent.com/facebookresearch/vggt/a288dd0f14786c93483e45524328726ab7b1b4ce/LICENSE.txt) | Giữ đầu ra sẵn có ở MAP_ONLY, chưa xác minh checkpoint bản thương mại |
| [facebookresearch/sam2](https://github.com/facebookresearch/sam2/tree/2b90b9f5ceec907a1c18123530e92e794ad901a4) `2b90b9f5ceec907a1c18123530e92e794ad901a4` | [Apache 2.0](https://raw.githubusercontent.com/facebookresearch/sam2/2b90b9f5ceec907a1c18123530e92e794ad901a4/LICENSE) | Hoãn, thiếu mặt nạ chuẩn |
| [DepthAnything/Depth-Anything-V2](https://github.com/DepthAnything/Depth-Anything-V2/tree/a561b849ebae10a6f5ef49e26c83cbbcd36c71bf) `a561b849ebae10a6f5ef49e26c83cbbcd36c71bf` | [Small Apache 2.0, Base, Large và Giant CC BY-NC 4.0](https://raw.githubusercontent.com/DepthAnything/Depth-Anything-V2/a561b849ebae10a6f5ef49e26c83cbbcd36c71bf/README.md) | Độ sâu tương đối không khóa được tỷ lệ |
| [isl-org/Open3D](https://github.com/isl-org/Open3D/tree/d40a92d1f0631093bb624a79da2f56242b1be72b) `d40a92d1f0631093bb624a79da2f56242b1be72b` | [MIT](https://raw.githubusercontent.com/isl-org/Open3D/d40a92d1f0631093bb624a79da2f56242b1be72b/LICENSE) | Có thể tách xử lý đám mây điểm |
| [colmap/colmap](https://github.com/colmap/colmap/tree/d8ab7077bc08a7e09a39fb2f5c59bc2b4de21fdc) `d8ab7077bc08a7e09a39fb2f5c59bc2b4de21fdc` | [New BSD cho COLMAP](https://raw.githubusercontent.com/colmap/colmap/d8ab7077bc08a7e09a39fb2f5c59bc2b4de21fdc/LICENSE) | Phương án hình học cổ điển khi đủ ảnh chồng lấn |
| [NVlabs/SegFormer](https://github.com/NVlabs/SegFormer/tree/65fa8cfa9b52b6ee7e8897a98705abf8570f9e32) `65fa8cfa9b52b6ee7e8897a98705abf8570f9e32` | [NVIDIA Source Code License, nghiên cứu phi thương mại](https://raw.githubusercontent.com/NVlabs/SegFormer/65fa8cfa9b52b6ee7e8897a98705abf8570f9e32/LICENSE) | Dùng nhãn dự đoán sẵn có, không đưa vào sản phẩm |
| [graphdeco-inria/gaussian-splatting](https://github.com/graphdeco-inria/gaussian-splatting/tree/54c035f7834b564019656c3e3fcc3646292f727d) `54c035f7834b564019656c3e3fcc3646292f727d` | [Inria và MPII, mục đích phi thương mại theo giấy phép](https://raw.githubusercontent.com/graphdeco-inria/gaussian-splatting/54c035f7834b564019656c3e3fcc3646292f727d/LICENSE.md) | Chưa đủ cơ sở cho mặt bằng có tỷ lệ |

### Tracking và tối ưu

[Phase 2](../phase2_20261222/RESEARCH_LOG.md) ghi SHA đầy đủ của [ByteTrack](https://github.com/FoundationVision/ByteTrack/tree/d1bf0191adff59bc8fcfeaa0b33d3d1642552a99), [BoT-SORT](https://github.com/NirAharon/BoT-SORT/tree/251985436d6712aaf682aaaf5f71edb4987224bd), [OC-SORT](https://github.com/noahcao/OC_SORT/tree/8462e7e729a93ccd3bd995c0a79a890336cb3a0b) và [Deep OC-SORT](https://github.com/GerardMaggiolino/Deep-OC-SORT/tree/6bb51d027b137233f5c520b6fcc4f2ae387a6ba9), MIT. Đối chiếu [OSNet](https://github.com/KaiyangZhou/deep-person-reid/tree/f8cd150fdf77e8d9e1ed143b7f308c2c609ded50), MIT và [FastReID](https://github.com/JDAI-CV/fast-reid/tree/c9bc3ceb2f7a6438b62fb515ea3df6d1e999e95d), Apache 2.0. [StrongSORT](https://github.com/dyhBUPT/StrongSORT/tree/ee995076da5083e28d0da1f885297df62705ebd7) có GPL-3.0 theo ghi nhận Phase 1. Không sao chép mã hay trọng số. [MVDet](https://github.com/hou-yz/MVDet/tree/8b4792f899a3b8522b0cdcf2d8a06797838969ec) chưa xác nhận quyền mã và dữ liệu qua API. Giữ ByteTrack có sẵn, các hệ khác là đối chiếu.

Đọc tài liệu chính thức [gán tuyến tính](https://docs.scipy.org/doc/scipy/reference/generated/scipy.optimize.linear_sum_assignment.html), [ghép thưa](https://docs.scipy.org/doc/scipy/reference/generated/scipy.sparse.csgraph.min_weight_full_bipartite_matching.html), [LP](https://docs.scipy.org/doc/scipy/reference/generated/scipy.optimize.linprog.html), [MILP](https://docs.scipy.org/doc/scipy/reference/generated/scipy.optimize.milp.html), [soft_l1](https://docs.scipy.org/doc/scipy/reference/generated/scipy.optimize.least_squares.html), [HiGHS](https://highs.dev/), [đồ thị nhân tử](https://gtsam.org/tutorials/intro.html), [JPDA](https://stonesoup.readthedocs.io/en/latest/auto_tutorials/08_JPDATutorial.html). Dùng SciPy cục bộ. Phép gán tuyến tính của SciPy là biến thể Jonker–Volgenant. Tên Hungarian trong tài liệu chỉ loại bài toán gán hai phía. Phiên bản đối chiếu [SciPy 1.18.1](https://github.com/scipy/scipy/tree/e4e854eaa8f18d807cd3496028e257e36caa93cc) BSD-3-Clause, [OpenCV](https://github.com/opencv/opencv/tree/d82d949332fa0c0697a44613d79427667db934ac) Apache 2.0. Tài liệu trực tuyến của SciPy khi mở hiển thị 1.18.0. Đã kiểm [ước lượng độ tin cậy](https://proceedings.mlr.press/v70/guo17a.html) và [sơ đồ hiệu chuẩn](https://scikit-learn.org/stable/modules/calibration.html) cho đánh giá K03.

### Giới hạn xác minh

Một số liên kết OpenCV báo 403, Crossref giới hạn tần suất, một số URL hết thời gian chờ. Không suy diễn từ URL trống. PDF của MASt3R và Depth Anything V2 không qua kiểm kích thước hoặc định dạng ở lần truy cập này, chỉ dùng thông tin kho chính chủ. Loại các kết quả tìm sai chủ đề. Không suy diễn rằng mọi bản thảo đã qua phản biện. Ghi riêng nguồn công bố và kết quả SmartStore.

## K18 · Chọn phép thay đổi trên một phân hoạch có sẵn

Tra cứu bổ sung ngày 22/12/2026, tệp chỉ mục cục bộ [thông tin xuất bản](../../../.cache/core2-20261222-0313/refs-k18.json) và [bài toàn văn](../../../.cache/core2-20261222-0313/papers11/sources.json). Chỉ dùng hai bài toàn văn dưới đây từ thư mục 11. Một kết quả tìm kiếm thuộc lĩnh vực khác bị loại khi kiểm tiêu đề. Địa chỉ PDF đầu tiên của Đại học Washington không đạt xác thực chứng chỉ. Đã lấy bản chính chủ ở tên miền sites, giữ nguyên xác thực TLS.

| Mã | Bản đọc | Vai trò | SHA-256 |
|---|---|---|---|
| TL43 | [Guo và cs., ICML 2017, On Calibration of Modern Neural Networks](https://proceedings.mlr.press/v70/guo17a/guo17a.pdf), 10 trang | Bảng 1 dùng ECE 15 khoảng, tách phân loại khỏi độ tin cậy. Dùng đo theo góc ghép trên dữ liệu chéo, không chuyển kết quả thị giác phân lớp thành kết quả tracking | `df7c93f97204f8a3c2b10f6d5bf5265baac25f00c1ae3b473a3e1dbc102dacb2` |
| TL44 | [Gneiting và Raftery, JASA 2007, Strictly Proper Scoring Rules, Prediction, and Estimation](https://doi.org/10.1198/016214506000001437), [PDF](https://sites.stat.washington.edu/raftery/Research/PDF/Gneiting2007jasa.pdf), 20 trang | Đánh giá Brier và log loss với cùng mẫu. Không hiệu chỉnh bằng phiên được chấm | `d31a0c5f0ae8fec1a0a6544db5d056645b2d7296d71b44a2e8efb293c7d87ba2` |

Đã đối chiếu tiêu đề và DOI của [Kernighan và Lin 1970](https://doi.org/10.1002/j.1538-7305.1970.tb01770.x), [Cox 1958](https://doi.org/10.1111/j.2517-6161.1958.tb00292.x), [Kuhn 1955](https://doi.org/10.1002/nav.3800020109). Ý tưởng lân cận phân hoạch, hồi quy nhị phân và gán một đối một. K18 tự xây dựng phép chọn rời nhau có kiểm toàn khung, không tuyên bố tái hiện thuật toán Kernighan–Lin. Đọc [tài liệu SciPy về trust-exact](https://docs.scipy.org/doc/scipy/reference/optimize.minimize-trustexact.html) và [quy ước hồi quy logistic](https://scikit-learn.org/stable/modules/linear_model.html). Cài đặt dựa trên NumPy và SciPy sẵn có. Không nhập mã hay trọng số mới. Bài báo được dẫn nguồn nghiên cứu, không cấp lại bản PDF, chưa xác minh quyền tái phân phối.

## D24 và đường đi dài · Dẫn chứng và quyền tái sử dụng

Ngày 22/12/2026 kiểm thêm [Crossref](../../../.cache/core2-20261222-0313/k19-search.json), [tên bài và hướng dẫn chính thức](../../../.cache/core2-20261222-0313/k19-originals.json), [mã nguồn do tác giả dẫn](../../../.cache/core2-20261222-0313/k19-code.json) và [README, giấy phép đã ghim](../../../.cache/core2-20261222-0313/k19-pins/sources.json). Chỉ đọc tài liệu. Không cài đặt hoặc chạy mã bên ngoài.

- TL29 đã đọc toàn văn. [ApLift](https://github.com/TimoK93/ApLift/tree/38b870ae684633cc83f244bcb492bbcc7018521c) MIT ở mã 38b870a, README cho biết tác giả chia bài toán đông người, chi phí theo số bài toán con và tài nguyên song song. [LPMP](https://github.com/LPMP/LPMP/tree/3bd1f2735be943d874d44e155ccc79e79f55c741) 3bd1f27, kho solver của [AndreaHor](https://github.com/AndreaHor/LPMP) chưa xác minh giấy phép. API trả trống, tệp LICENSE ở gốc LPMP trả 404. Không áp dụng MIT của ApLift thay cho solver.
- TL45 [Multi-Target Tracking by Discrete-Continuous Energy Minimization](https://doi.org/10.1109/TPAMI.2015.2505309), TPAMI 2016 và TL46 [Tracklet Association by Online Target-Specific Metric Learning and Coherent Dynamics Estimation](https://doi.org/10.1109/TPAMI.2016.2551245), TPAMI 2017. Đã xác nhận tiêu đề, DOI và thời điểm xuất bản, chưa kiểm toàn văn hay giấy phép. Không dẫn kết quả định lượng. Hai truy vấn khác bị giới hạn HTTP 429. Một đường dẫn trang tác giả trả tiêu đề công trình khác đã bị loại.
- [HiGHS](https://github.com/ERGO-Code/HiGHS/tree/ae2dc9ee986af5687dc9c0bf2759f3d5e8b558da) ae2dc9e, MIT. Đây là phiên bản đối chiếu trực tuyến. Bản chạy thực tế nếu dùng là bản do [SciPy milp](https://docs.scipy.org/doc/scipy/reference/generated/scipy.optimize.milp.html) trong môi trường đóng gói cung cấp. [linear_sum_assignment](https://docs.scipy.org/doc/scipy/reference/generated/scipy.optimize.linear_sum_assignment.html) giải gán chữ nhật. Tiêu đề hướng dẫn trực tuyến tại lúc tra cứu là SciPy 1.18.0. Phiên bản máy phải kiểm riêng.
- D24 chọn phân tích ma trận gán danh tính và lịch sử đoạn từ TL27, TL29 và TL32. Một khối lớn đóng góp cho một người có thể trùng thời gian với khối lớn khác. Cần kiểm riêng ràng buộc đồng thời, vận tốc, đoạn trống, khoảng cách và nguồn trước khi thử hợp nhất. Mỗi phương án dùng thông tin tương lai phải ở nhánh ngoại tuyến.

## Lựa chọn khi có nhiều phương án và rủi ro sau chọn

Đã kiểm tra vào ngày 22/12/2026 qua [Crossref, CVF và tài liệu SciPy](../../../.cache/core2-20261222-0313/rank-verify.json). Một số truy vấn theo chuỗi trả 429. Truy cập trực tiếp từng DOI đã xác nhận tên. Loại một URL PMLR dẫn tới phân tích ma trận nhị phân không liên quan. [Chỉ mục ba bản đã đọc](../../../.cache/core2-20261222-0313/papers12/sources.json) lưu dấu băm toàn tệp. Trích văn bản bằng PyMuPDF có cảnh báo về không gian màu, đã đọc phần phương pháp và bảng cần dùng. Không lấy ảnh, mã hoặc trọng số.

* TL47 [Murty, 1968, An Algorithm for Ranking all the Assignments in Order of Increasing Cost](https://doi.org/10.1287/opre.16.3.682), TL48 [Reid, 1979, An algorithm for tracking multiple targets](https://doi.org/10.1109/TAC.1979.1102177), TL49 [Sonar tracking of multiple targets using joint probabilistic data association](https://doi.org/10.1109/JOE.1983.1145560). Đã xác nhận tựa và DOI qua Crossref, chưa kiểm toàn văn, benchmark hay quyền tái phân phối. Dùng để định vị bài toán tối ưu khi có nhiều phương án, không tuyên bố cài lại các thuật toán này.
* TL50 [Kim và cs., Multiple Hypothesis Tracking Revisited, ICCV 2015](https://openaccess.thecvf.com/content_iccv_2015/papers/Kim_Multiple_Hypothesis_Tracking_ICCV_2015_paper.pdf), chín trang, SHA-256 5d62be0c…. Mục 3 mô tả chọn giả thuyết không xung đột, cắt nhánh N-scan để kiềm chế tăng theo hàm mũ. Bảng 2 trên 2D MOT 2015 có MHT 29,2 MOTA, 476 IDS, MHT-DAM 32,4 MOTA, 435 IDS. Tốc độ tác giả báo lần lượt 0,8 và 0,7 Hz. Các con số này chỉ mô tả giao thức của bài. Chưa có dữ liệu đủ kiểm thư viện ngoại hình của cửa hàng, giữ nhánh không ngoại hình.
* TL51 [Ovadia và cs., Can You Trust Your Model’s Uncertainty? Evaluating Predictive Uncertainty Under Dataset Shift](https://arxiv.org/pdf/1906.02530), 25 trang, SHA-256 1610d04d…. Mục 2 và các đồ thị ở trang 7 đặt độ đúng cạnh độ phủ khi thay phân phối đầu vào. Áp dụng nguyên tắc báo tỷ lệ có phiếu cùng độ đúng, phân tầng theo ca và theo cơ chế chọn.
* TL52 [Geifman và El-Yaniv, Selective Classification for Deep Neural Networks](https://arxiv.org/pdf/1705.08500), 12 trang, SHA-256 91899dfc…. Định nghĩa rủi ro trên tập được chấp nhận và độ phủ ở trang 3. Các khung sát nhau không độc lập. Không áp dụng trực tiếp bảo đảm xác suất trong bài cho các đoạn camera tiếp giáp.
* [Trình giải hai phía thưa của SciPy](https://docs.scipy.org/doc/scipy/reference/generated/scipy.sparse.csgraph.min_weight_full_bipartite_matching.html) cho một nghiệm tối ưu. Nếu cấm một cạnh đang chọn rồi giải lại, mức mục tiêu mất đi dương cho thấy mọi nghiệm tối ưu phải dùng cạnh đó. Đây là độ nhạy theo hàm điểm hiện tại, không đo xác suất đúng. Dùng SciPy tại máy. Không nhập gói ngoài.

## Đối chiếu triển khai chính chủ

Ngày 22/12/2026, kiểm [API và commit](../../../.cache/core2-20261222-0313/official-tracking-projects.json) cùng [README và giấy phép](../../../.cache/core2-20261222-0313/project-licenses/sources.json) tại đúng commit. Không chạy mã hoặc tải trọng số từ các kho này.

| Dự án và bản tham khảo | Quyền kiểm được | Ý nghĩa |
|---|---|---|
| [LMGP ce70b80](https://github.com/nhmduy/LMGP/tree/ce70b80f539fb63aad7ce4fa1f168b2efedfcbac) | API thiếu giấy phép, đường LICENSE trả 404 | Dùng bài TL01 làm tiền lệ phân hoạch. Không nhập mã. |
| [ReST b166d4d](https://github.com/chengche6230/ReST/tree/b166d4d3f2e73390b7c8df634ccca39a6de62417) | MIT | Tham khảo cạnh không gian và thời gian tách biệt. |
| [GMT 2693799](https://github.com/FoxCanned/GMT/tree/2693799fe71d93da47e2887001c88d105a509fc9) | Apache 2.0 | Đối chiếu quản lý đường toàn cục qua nhiều góc. |
| [TrackEval 12c8791](https://github.com/JonathonLuiten/TrackEval/tree/12c8791b303e0a0b50f753af204249e622d0281a) | MIT, README.md ở gốc trả 404 | Chỉ tích hợp khi khớp định dạng nhãn, ngữ nghĩa ghép chuẩn. |
| [GTSAM 51fd518](https://github.com/borglab/gtsam/tree/51fd518b3572532d5f9fe97895450ab1eee97f24) | Văn bản nêu simplified BSD và nhiều phụ thuộc có điều khoản riêng. API trả NOASSERTION | Đồ thị nhân tử, tham khảo. Cần kiểm phụ thuộc trước khi đóng gói. |
| [Stone Soup b91d00e](https://github.com/dstl/Stone-Soup/tree/b91d00e8518c27ee8daf6fc7607864e2b6d44e3a) | MIT | Tham khảo bài toán nhiều giả thuyết và JPDA. |
| [PyCOLMAP b6627db](https://github.com/colmap/pycolmap/tree/b6627db2266f098c21c3d7e4b7844b4b90d8e02d) | BSD-3-Clause | README xác nhận đã chuyển phát triển sang kho COLMAP. Không cài thêm. |

## Kiểm chứng chéo trên dữ liệu có sẵn · 23/12/2026

Bắt đầu theo [giao thức X01–X03](EXTERNAL_PROTOCOL.md), ghi riêng các phân tích hậu nghiệm trong [nhật ký](EXPERIMENT_LOG.md). Không tải thêm dữ liệu, sao chép mô hình hoặc cập nhật trọng số. Chỉ tái sử dụng nguồn đã kiểm tại máy.

- TL27 quy định tối ưu danh tính toàn chuỗi. D5 kiểm tổng IDTP bằng hai cách gán, D9 xét mọi phân bổ tối ưu trong sảnh chỉ có hai người. Spatial IDF1 trên sàn sử dụng bán kính danh định 0,5 m. Với IDF1 hộp, ghép theo IoU 0,5. Hai thang đo có tập khớp khác nhau.
- TL08 và [TrackEval MIT tại 12c8791](https://github.com/JonathonLuiten/TrackEval/tree/12c8791b303e0a0b50f753af204249e622d0281a) cung cấp HOTA, Identity và CLEAR. [Mã đối soát](../../../scripts/core2/transfer_hota.py) kiểm nguồn ghim, bản tương thích NumPy, bài mẫu và cách tính độc lập của dự án. [D6](EXTERNAL_TRACKEVAL_PROTOCOL.md) báo riêng bảy chuỗi và một phép chấm chung ánh xạ ID. Phép thứ hai dùng đơn vị camera × mốc và chỉ dùng cho Identity, HOTA. Thay thứ tự camera trong cùng mốc không tạo thời gian hợp lệ cho CLEAR.
- TL41, [EPFL WILDTRACK](https://www.epfl.ch/labs/cvlab/data/data-wildtrack/) và [bản kiểm dữ liệu](../G04_DUEL_WILDTRACK.md) xác định phạm vi bảy góc, 400 mốc có nhãn ở 2 Hz. Không dùng điểm công bố của bên khác làm mốc đối chứng. Kiểm D1, D7, D10 và D11 phân biệt cặp hộp, tracklet, mã toàn phiên, nhóm đồng thời và tập góc khớp ở hai thời điểm. Các định nghĩa chẩn đoán này do dự án xây dựng.
- [CITIC capture3](../../../datasets/manifests/citic-mtmc-capture3.json), [CAVIAR](../../../datasets/manifests/caviar-retail-dev.json) và [SS-CAV4](../../../datasets/manifests/ss-cav4.json) là các nguồn tại máy. Không suy rộng giấy phép mã nguồn sang quyền phát hành video. Tên thư mục holdout chưa xác nhận tính độc lập. Tách bản trùng theo SHA và kiểm độ nhạy theo nhóm cảnh ở D12. Bốn MP4 của người dùng chỉ kiểm tại máy, không dùng ngoại hình để nhận diện hoặc nối người giữa các clip.

### Phiên bản dữ liệu đã đối chiếu qua manifest

| Nguồn | Dấu vết phiên bản | Phạm vi đã xác minh |
|---|---|---|
| [CITIC-MTMC trên Zenodo](https://zenodo.org/records/17512043) | revision 7b2f3a6e2564f179ef33947bf2ef890d82817b02, SHA-256 manifest 025bee0d… | Dữ liệu CC BY-NC-SA 4.0 theo manifest đã xác minh, dùng nghiên cứu phi thương mại, ghi công và chia sẻ cùng điều kiện đối với bản chuyển thể được chia sẻ. Mã có điều khoản MIT riêng |
| [CAVIAR, đại học Edinburgh](https://homepages.inf.ed.ac.uk/rbf/CAVIARDATA1/) | manifest phát triển f813dd49…, SS-CAV4 31166a85… | CC BY-SA theo hai hồ sơ, chưa xác nhận phiên bản. Bốn tệp bổ sung ghim riêng video và XML trong [inventory](../../../scripts/core2/transfer_capture.py) |
| [WILDTRACK](https://www.epfl.ch/labs/cvlab/data/data-wildtrack/) | ZIP SHA-256 7f630f3adf305d05362379f2603c67b0c6a0b173dcec508020e98a7bde4e4492 | Chỉ dùng bản có tại máy để đối chiếu nội bộ, chưa xác minh quyền phân phối. D13 phân biệt hộp có trong chú thích với nguồn phát hiện thật. Hộp được chú thích chưa bảo đảm khách nhìn thấy rõ |

Đây là ghi nhận từ hồ sơ và nguồn nghiên cứu của dự án. Không cấp quyền mới cho dữ liệu hay cho việc dùng mô hình với mục đích thương mại.

## Đối chiếu nguồn cho EXT-D14 đến D27 ngày 23/12/2026

Đã mở các trang công khai sau bằng yêu cầu GET văn bản, mã HTTP 200. Không tải ảnh hoặc trọng số mới. Không tải lên dữ liệu hoặc mã dự án. Hạn chế sử dụng dữ liệu và giấy phép mã nguồn là hai vấn đề riêng.

| Nguồn | Phiên bản và phạm vi | Cách dùng |
|---|---|---|
| [MOT17](https://motchallenge.net/data/MOT17/), [MOT20](https://motchallenge.net/data/MOT20/) | Hai trang chỉ tới CC BY-NC-SA 3.0. Băm HTML lần đọc bắt đầu 6bb17d50 và 47146285. Chỉ dùng public train tại máy cho nghiên cứu học thuật nội bộ | Hai cảnh MOT17-04 và MOT17-11, một đoạn MOT20-03. Không gộp các biến thể detector hoặc gọi đây là tập thi chưa mở |
| [Milan và cộng sự, MOT16](https://arxiv.org/abs/1603.00831), [Dendorfer và cộng sự, MOTChallenge](https://arxiv.org/abs/2010.07548) | arXiv 1603.00831v2 và 2010.07548v2, đối chiếu trang tóm tắt và phiên bản | Cảnh một góc có dữ liệu tham chiếu, đánh giá riêng giữ mã và độ phủ. Không ngoại suy thành độ chính xác đa camera |
| [Dendorfer và cộng sự, MOT20](https://arxiv.org/abs/2003.09003) | arXiv 2003.09003v1 | D16 và D19 kiểm rủi ro nối nhầm ở cảnh đông. Dùng [manifest đoạn 500 ảnh](../../../datasets/manifests/ss-mot20-03.json) và cùng mặt nạ trong từng phép |
| [Ristani và cộng sự, Performance Measures and a Data Set for Multi-Target, Multi-Camera Tracking](https://arxiv.org/abs/1609.01775) | arXiv 1609.01775v2 và TL27 | D26 giữ phép gán tối ưu một đối một theo phiên. Việc tách tổn thất và kiểm nghiệm đồng hạng là phân tích riêng của SmartStore |
| [TrackEval](https://github.com/JonathonLuiten/TrackEval/tree/12c8791b303e0a0b50f753af204249e622d0281a) | MIT, nguồn và mẫu kiểm đã ghim tại máy | HOTA, Identity và CLEAR. D22 dùng pedestrian theo quy trình MOT17 gốc. D19 giữ BOX-T rồi so Identity trên đầu vào đã lọc. Không gộp hai giao thức |

D21, D24 kiểm thời hạn ByteTrack từ mã đã có và hộp tĩnh tổng hợp. D23, D25 và D27 tuân theo TL41 về hệ tham chiếu WILDTRACK, chỉ làm đối chứng dùng nhãn. Thay nhóm, tâm hoặc một trục hộp là phép can thiệp do dự án thiết kế. Không viện dẫn kết quả của các tác giả như điểm của SmartStore. Trong D19 chỉ phát lại hộp nguồn A có sẵn, nhánh kiểm lịch sử dùng môi trường CPU sẵn có ở tiến trình con. Không thay cài đặt Python hệ thống.

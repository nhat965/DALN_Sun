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

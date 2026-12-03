# Stage D-1 test specification — APPROVED / IMPLEMENTED

D-0 chưa có implementation. D-1 thực thi các fixtures dưới đây bằng tests/python/test_physicalai_detection.py; adapter/artifact/GT negative tests và Node contract/security tests có trong cùng suite physicalai-detection. Các box dưới đây là synthetic continuous XYXY tự đặt, expected results suy bằng tay. Không dùng NVIDIA predictions để thiết kế expected values. Core fixtures có thể chứa duplicates/competing boxes dù producer NMS thường loại chúng: đây là phép thử evaluator độc lập.

Mặc định: eligible image, person class, score .9, IoU threshold .5, cap300. AP50:95 dùng đủ10 thresholds. P là precision trong cột Expected; box prediction ghi là d.

## Representative fixtures

| ID | Input và suy luận | Expected |
|---|---|---|
| T01 | GT=d=[0,0,10,10] | TP1/FP0/FN0; P=R=F1=1; AP50=AP50:95=1 |
| T02 | GT như trên; d=[20,0,30,10], không giao | TP0/FP1/FN1; P=R=F1=AP=0 |
| T03 | G>0, không prediction | FN=G; P undefined, R=0, F1=0, AP=0 |
| T04 | G1; hai d giống GT, scores .9/.8 | TP1/FP1/FN0; P=1/2,R=1,F1=2/3; AP=1 vì TP đứng trước đã đạt full recall |
| T05 | G1; wrong d .9 trước perfect d .8 | Cùng final counts với T04 nhưng AP=1/2 |
| T06 | G2; thứ tự TP .9, FP .8, TP .7; match IoU1 | P=2/3,R=1,F1=4/5; AP=(51+50×2/3)/101=253/303 tại mọi IoU threshold |
| T07 | GT=[0,0,2,2], d=[0,0,1,2], IoU=2/4=.5 | Match tại .50; AP50=1, AP50:95=1/10; không epsilon/+1 |
| T08 | G1; record a wrong, b perfect; score cùng .9 | a đứng trước b theo byte ID; AP=1/2. Đổi input-line order không đổi kết quả |
| T09 | GT=[0,0,1,1], d=[1,0,2,1], chạm cạnh | IoU0; TP0/FP1/FN1 |
| T10 | GT=d=[1919,1079,1920,1080] | Area1, IoU1; hợp lệ, không clamp max thành1919/1079 |
| T11 | GT rawXYXY=[−10,0,10,10], d=[0,0,10,10] | A IoU1/2, AP50=1/AP50:95=.1; B IoU1, cả hai AP=1 |
| T12 | Synthetic core fixture G0,D1 | P=0,R undefined,F1=0,AP undefined. Không biến NVIDIA absent frame thành negative |
| T13 | Synthetic core fixture G=D=0 | P/R/F1/AP undefined, có reason; không NaN hay silent zero |
| T14 | Source frame0/1, prediction bất kỳ | Không đóng góp TP/FP/FN; ghi excluded image/prediction counts, không TN |
| T15 | G1; perfect d có score .10 | Được giữ và TP1. Artifact có score .099999 vi phạm support của frozen producer, phải được input policy xử lý rõ |

**T16 — greedy khác global assignment.** GTa=[0,0,10,10], GTb=[4,0,14,10], IDs1/2. d1=[2,0,12,10],score.9 có IoU2/3 với cả hai nên chọn GTa theo tie rule. d2=GTa,score.8 không match GTb vì IoU3/7. Tại .5: TP1/FP1/FN1; P=R=F1=.5; AP50=51/101.

Tại .50/.55/.60/.65, d1 TP rồi d2 FP. Tại .70 đến .95, d1 FP rồi d2 TP. AP50:95=(4×51/101+6×51/202)/10=357/1010. Không dùng Hungarian để có hai matches.

**T17 — pooled khác macro.** Camera A có1 GT/1 perfect prediction; B có9 GT/không prediction. Pooled G10,D1,TP1,FN9: P=1,R=1/10,F1=2/11,AP=11/101 vì11 recall levels từ0 đến.1 có precision1. Camera APs1 và0 ⇒ macro AP=.5; macro recall=.5. Precision của B undefined, nên macro precision chỉ dùng A, n_defined=1/2; không zero-fill.

## Negative/property matrix bắt buộc

| Nhóm | Expected assertion |
|---|---|
| Incorrect class/name/id | Person-only source gate fail trước metric, không quietly filter để nâng score |
| NaN/Inf/negative width/zero height | Fail input; không đổi thành IoU0 hoặc bỏ khỏi denominator |
| Invalid GT/unexpected fully-outside GT | Fail pinned coverage/transform reconciliation, không primary score |
| CLIP_RECORDED thiếu raw | Contract/secondary input fail; không invent raw coordinates |
| >300 detections/image; duplicate record ID | Fail policy/integrity; distinct IDs với duplicate boxes vẫn là predictions |
| Cross-source/session/camera/frame | Fail closed, không sửa scope hoặc frame offset |
| Missing accounting/failed decode | Không publish complete primary run; missing khác empty |
| Valid processed-empty frame | Eligible GT trở thành FN; accounting vẫn là processed |
| Input permutation/shard order | Canonical sort/matches/semantic hashes không đổi |
| IoU exact .50/.95 và từng threshold | Reset matches, không carry-over hoặc epsilon threshold |
| Empty/partial recall và envelope | T03/T06/T07/T17, không thêm precision1 tại recall0 |
| Undefined aggregation | Definedness theo từng metric; n_defined/n_total/reasons rõ ràng |
| Area/density/partial diagnostics | Match primary trước; unmatched predictions không nhận GT bin tưởng tượng |
| Model-free source adapter | Stub producer, mono RGB, Record1.2/SYNTHETIC; GT inputs bị từ chối |
| Backward contracts | EvaluationResult1.0 giữ nguyên; new1.1 dispatch MONO đúng |
| Semantic replay | Hai đánh giá từ cùng saved inputs cho cùng semantic SHA |
| Resource/interruption | Bounded streams, atomic completion; partial không có complete score |

Nếu sau này dùng pycocotools oracle, phải đồng bộ eligible images, no-inferred-ignore, cap300, scorefloor, tie và empty rules trước. Test unique-IoU rồi mới threshold/tie cases. Không lấy output library thay cho tính tay; mọi sửa expected phải review/version trước inference.

## Approval delta D-1 và mapping

T11 luôn dùng canonical prediction values; thêm recorded unclipped_values trùng GT raw vẫn phải cho secondary AP50:95=.1. Không dùng preclip prediction để có score1. Không có expected value D-0 nào cần sửa; không dùng NVIDIA predictions.

T01–T10/T12/T13/T15/T16 là parametrized test_hand_calculated; T11/T14/T17 có test riêng. Negative/property/coverage3000/interruption/consumed-byte/GT/adapter tests ở cùng Python file; version dispatch, scalar completeness, semantic consistency và saved replays ở tests/physicalai_detection.test.mjs; gates/path/size/link/worker roles ở tests/physicalai_detection_security.test.mjs. Latest actual totals và command evidence ở P2_01_STAGE_D1_REPORT.md.

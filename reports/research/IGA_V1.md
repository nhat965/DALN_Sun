# SmartStore IGA V1 • 18/12/2026

**Giữ Core 1.0. Chưa đạt điều kiện triển khai.** Thử nghiệm trên 7 clip phát triển CAVIAR cho thấy giảm số quan sát lẫn chưa đủ để giữ đúng người. Cấu hình khối 2 giây có 125 quan sát lẫn, 59 lần đổi ID và 6 ID bị lẫn. Đối chứng Identity Continuity có 184, 6 và 4. Giữ nguyên số hộp khớp ở 4.691/6.974. Chưa có bằng chứng để dùng ID này đếm khách hoặc điều chỉnh nhân sự.

[Manifest](../../configs/research/iga-v1.json) · [ADR và lộ trình](IGA_ADR.md) · [Mã V1](../../packages/iga/) · [Inventory](../generated/iga-p0/inventory-69203ff50da4.json) · [TrackEval](../generated/iga-v1/hota.json)

## P0 • Đối chiếu nguồn

Đọc 630 dòng D:/SmartStore_IGA_Architecture_v1.md và 5 trang [tài liệu nội bộ](G04_IDENTITY_CONTINUITY.pdf). Inventory chụp giữa P0 đã băm 2.150 tệp trong packages, scripts, tests, frontend/src, configs, schemas và phân tích cú pháp 1.476 tệp Python, không lỗi. Đây là kiểm kê theo phần mở rộng, không phải chứng nhận đã duyệt thủ công mọi dòng. Các tệp IGA bổ sung sau đó được ghi riêng theo từng seal. Nhánh research/iga-v1-p0 bắt đầu ở 8cab49f, kế thừa workspace có nhiều tệp cũ chưa commit. Muốn tái chạy cần bản workspace có các phụ thuộc, dữ liệu và cache đúng SHA. Chỉ các tệp mới của IGA được đưa vào commit.

| Điểm đối chiếu | Kết quả đọc mã | Quyết định |
|---|---|---|
| [Cấu hình Core 1.0](../../configs/research/core-ai-active.json), [recheck](../../scripts/core10_recheck.py) | YOLOX-Tiny 640, ByteTrack, hiệu chỉnh vị trí epoch 11, lọc hỗ trợ epoch 20, Kalman/Hungarian và recovery trong phiên. Cấu hình đánh dấu research | Giữ riêng làm baseline, tránh đồng nhất với YOLOv9-C |
| [Tracker](../../scripts/abcd_tracker.py), [ByteTrack](../../packages/local_tracking/bytetrack.py) | Nhánh sv=False dùng implementation trong repo, ghép cao rồi thấp, ngưỡng sinh .45, ghép .85. raw=False dùng hộp trạng thái, raw=True lấy tọa độ detection đã ghép | B0 là bản SmartStore. Thử nghiệm ghép giữ hộp B0, bỏ nhãn cũ. Thử nghiệm direct bỏ cả tracker |
| [Retail4](../../scripts/retail4_route.py), [projection](../../scripts/mmptrack_market_transfer.py), [fusion](../../scripts/simulation/market_fusion.py) | View đổi mm sang m tương đối min_uvw. group gộp complete-link gần trước, mỗi camera một nguồn. Một nhóm được chốt sớm. world.json đã qua lọc | Không thể kiểm chứng lợi ích spatial alternatives từ world.json đã chốt. B1 dùng C để tái lập, V1 không nhận phiếu C |
| [G04](../../scripts/graph52.py), [feature](../../scripts/graph52_train.py), [Duel](../../scripts/g04_main.py) | V + 0,6I − 0,5d − 0,2Δt. Qua 1 giây đòi nguồn camera và local trùng. Duel cần ≥3 nguồn, đối thủ mất >1 bước và ≤Hz/2. Điều kiện rỗng ở 2 Hz | Bảo lưu như đối chứng. Giữ ứng viên 10 giây không bảo đảm truy hồi đúng |
| [Continuity](../../scripts/identity_continuity.py) | Chủ sở hữu local còn hiệu lực khi bộ nhớ chuyển động đã hết, chỉ bàn giao nếu chủ cũ vắng mặt. Cửa sổ đến 0,6 giây | Không tách được nhiễm bên trong cùng local bằng cách nối thêm hai đầu |
| [Path cover](../../scripts/pathcover.py) | Tối ưu lợi ích cạnh trên đoạn đã chốt. Ràng buộc một vào một ra chưa loại xung đột giữa hai đầu xa | IGA kiểm tra cannot-link trên toàn đường và loại giả thuyết dùng trùng quan sát |

## Ba quy trình baseline

[Retail0 chấm lại](../generated/iga-p0/reference.json) dùng dự đoán đã lưu, 1.218 mốc [1600,2818), 15 Hz, 8.526 tham chiếu, Spatial IDF1 tại 0,5 m. Không chạy lại detector. C, E07, E09 cùng nhóm vị trí. Core dùng detector khác.

| Retail0 | IDF1 | Khớp | Liền / sau gap | Quan sát lẫn |
|---|---:|---:|---:|---:|
| Core 1.0 chạy từ 0 |65,326%|8126|94 / 26|290|
| Core 1.0 A reset tại 1600 |65,352%|8119|94 / 26|290|
| C |70,588%|8321|33 / 12|46|
| E07 |73,052%|8321|33 / 12|46|
| E09 |79,558%|8321|33 / 8|288|

[ABCD](CORE10_ABCD.md) giải thích khác biệt về khởi tạo. E09 giảm bốn đổi sau gián đoạn nhưng thêm 242 quan sát lẫn so với E07. Chưa suy ra nguyên nhân từ một chỉ số.

[B1 đa camera](../generated/iga-p0/floor/results.json) chạy lại từ tọa độ C đã khóa, tham chiếu tái dựng. Cả hai phiên dùng chung rig, đã xem kết quả trước đây, không dùng để chọn cấu hình. G04 và Duel trùng SHA dự đoán theo từng phiên.

| Phiên | Nhánh | Spatial IDF1 | Khớp | Liền / sau gap | Lẫn / ID lẫn |
|---|---|---:|---:|---:|---:|
|64am-retail_6|C|27,90%|26769|552 / 71|1175 / 26|
|64am-retail_6|G04 = Duel|56,47%|26769|627 / 71|578 / 15|
|64pm-retail_5|C|34,08%|18622|294 / 24|1058 / 19|
|64pm-retail_5|G04 = Duel|49,57%|18622|356 / 20|768 / 17|

[B0 và B2](../generated/iga-p0/local/results.json) phát lại từ 7 cache CAVIAR. 2.814/2.818 khung có nhãn, IoU ≥0,5 ghép một-một. Clip tính riêng, góc front và cor liên quan nhau. Trong 29 cặp người–clip có 2 không khớp, 27 khớp ít nhất hai lần. Số giữ ID riêng tăng 17→20. Không trường hợp nào trong 27 vừa riêng vừa đủ mọi khung. 0/27 thuộc cả bộ. B2 loại 3 đổi sau gap, giữ nguyên 1 lần đổi liền. [B2 từng lỗi](../generated/iga-p0/local/B2.json) còn 5 ở OneLeaveShop1cor và 1 ở Meet_Crowd. Bốn cặp track từng cùng xuất hiện, chưa đủ kết luận nguyên nhân che khuất. 184 dòng lẫn trùng vị trí với B0, gồm 87 ở Crossing1cor, 93 ở LeaveShop1cor, 4 ở Meet_Crowd. Riêng Crossing1cor còn 87 dù IDSW đã về 0.

## V1 • Kết quả phát triển

Mỗi dòng ghép theo cùng hộp trạng thái B0, trừ direct. IDF1 gộp bằng 2ΣIDTP/(2ΣIDTP+ΣIDFP+ΣIDFN). IDSW so với lần khớp trước, ở đây tách liền/gap. Lẫn = Σ theo token (số lần khớp − tần suất GT lớn nhất). Đếm cả token tạm trong các cột chất lượng thô. Không gọi trạng thái final nội bộ là GT.

| Chạy | IDF1 | Liền / gap | Lẫn / ID lẫn | Giữ ID riêng | HOTA | AssA | AssPr | AssRe |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| B0 |66,78|1 / 8|184 / 4|17/27|55,57|62,77|85,73|67,17|
| B2 |69,98|1 / 5|184 / 4|20/27|58,21|68,98|85,49|73,80|
| [I0 ban đầu](../generated/iga-v1/local/results.json) |62,04|45 / 33|175 / 5|10/27|54,81|61,22|86,21|65,52|
| [Trung vị 0,5 s](../generated/iga-v1/robust/results.json) |59,82|55 / 33|182 / 6|10/27|54,13|59,72|86,17|64,01|
| [1 s](../generated/iga-v1/block-1/results.json) |61,63|38 / 29|149 / 6|10/27|54,39|59,40|86,49|63,34|
| [2 s](../generated/iga-v1/block-2/results.json) |63,19|29 / 30|125 / 6|12/27|55,37|61,37|86,83|64,98|
| [Direct 2 s](../generated/iga-v1/direct/results.json) |47,77|120 / 129|119 / 5|2/28|47,17|55,04|89,91|58,60|

Các cột điểm tính theo %. TrackEval MIT 12c8791, adapter dtype đã khóa, 19 ngưỡng IoU 0,05–0,95, combine_sequences. Dùng XML CAVIAR, không công bố như MOTChallenge. DetA có thể đổi khi cùng hộp vì HOTA căn chỉnh theo toàn chuỗi.

- I0 ban đầu dùng min confidence cả đoạn. Trong 1.005 dòng chưa được xác nhận có 581 thuộc đoạn ≥3 điểm với min dưới 0,25 nhưng trung vị đạt mức này. Bản sau dùng trung vị, loại riêng điểm yếu khỏi bộ nhớ, giữ token tạm để đánh dấu gap, tách liên thông trước cap. Nhiều thay đổi cùng lúc nên không gán toàn bộ hiệu ứng cho trung vị.
- [Lỗi 0,5 s](../generated/iga-v1/robust/failures.json) ghi 39/55 đổi liền đi qua biên khối. [Lỗi 2 s](../generated/iga-v1/block-2/failures.json) còn 11/29. Có 9/59 lần đổi với cả hai đầu được engine xác nhận. Không suy ra chỉ 9 lỗi. Meet_Crowd riêng có 24 lần đổi và 232/1.164 hộp khớp. Cần kiểm tra cửa sổ chồng lấn và trì hoãn chốt cạnh tranh.
- Khối 2 s có 4.282/6.974 khớp được xác nhận (61,40%), thấp hơn 67,26% thô. Trong các cạnh liên tiếp của token, 8/4.603 cạnh đủ nhãn nối hai GT khác nhau, 1.035 chưa biết. Nếu cả hai đầu final thì 3/4.205 sai, 699 chưa biết. B0 có 8/4.645 sai. Đây là chỉ báo cạnh đầu ra, chưa phải tỷ lệ ghép sai riêng của solver. Giảm lẫn 184→125 có thể do chia nhỏ quỹ đạo.
- Direct đưa mọi ứng viên YOLOv9-C vào engine, không dùng ByteTrack. Khớp 5.025/6.974 (72,05%), FP 4.203 thay vì 1.153, chỉ 4.241 khớp final. Không so trực tiếp contamination như cùng tập quan sát.
- [Thời gian](../generated/iga-v1/robust/runtime.json) khoảng 0,197 s trên CPU cho liên kết 7 clip đã có hộp, chưa tính detector, chờ khối hoặc I/O. QA stress 64 điểm tổng hợp với budget 1 ms mất khoảng 27 ms và trả toàn bộ unresolved. Timeout không bảo đảm giới hạn thời gian thực.

## Tái lập và giới hạn

Chạy ở gốc dự án, PowerShell. Lệnh tương ứng đã trả 0. Inventory tạo phiên bản theo hash nên mỗi lần source đổi sẽ có tên mới. I0 đầu tiên nằm ở commit 4ef3796 và thư mục local. Phiên bản hiện tại ghi robust, không ghi đè bản cũ.

~~~powershell
$env:SMARTSTORE_MMPTRACK_ROOT='D:/MMPTRACK'
$env:OMP_NUM_THREADS='1'
$env:OPENBLAS_NUM_THREADS='1'
$python='.tools/python-embed/python.exe'
& $python -B -m scripts.iga_p0_inventory
& $python -B -m scripts.iga_p0_reference
& $python -B -m scripts.iga_p0_local
py -m scripts.iga_p0_floor
& $python -B -m scripts.iga_v1_eval
& $python -B -m scripts.iga_windows
& $python -B -m scripts.iga_direct
& $python -B -m scripts.iga_hota
& $python -B -m scripts.iga_failures
& $python -B -m unittest discover -s tests -p 'test_iga*.py'
~~~

HOTA và failures cần cả artifact local lịch sử và các seal hiện hành. [Manifest](../../configs/research/iga-v1.json) khóa 27 tệp kể cả inventory P0. Các tệp generated lưu cục bộ. Kiểm tra mới nhất với .tools/ss-cu121 và .tools/ss-box-test trên sys.path đạt 41 kiểm thử IGA và 34 kiểm thử hồi quy ICNext, G04, graph52 và Continuity. Đã sửa fixture cap từng component sau lần chạy lỗi do kỳ vọng sai trên prefix hợp lệ. Chưa chạy toàn bộ suite sản phẩm.

Chưa huấn luyện mạng, mở appearance, xuất RGB hay đưa dữ liệu vào dashboard. Bằng chứng hiện tại chưa cho phép đánh giá số lượt mua, dwell thật, chuyển vùng hoặc POS. Dữ liệu tương tác ở kệ cũng không xác nhận giao dịch.
